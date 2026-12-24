require('dotenv').config();
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const bcrypt = require('bcrypt');
const mongoose = require('mongoose');

const app = express();
const server = http.createServer(app);

const allowedOrigins = process.env.ALLOWED_ORIGINS
    ? process.env.ALLOWED_ORIGINS.split(',').map(o => o.trim()).filter(Boolean)
    : false;

const io = new Server(server, {
    cors: {
        origin: allowedOrigins,
        methods: ['GET', 'POST']
    },
    maxHttpBufferSize: 5e6 // 5 MB cap for state recovery snapshots
});

app.use(express.static(path.join(__dirname, 'public')));

app.get('/health', (_req, res) => {
    const dbReady = mongoose.connection.readyState === 1;
    res.status(dbReady ? 200 : 503).json({
        status: dbReady ? 'ok' : 'degraded',
        db: dbReady ? 'connected' : 'disconnected',
        uptime: Math.floor(process.uptime())
    });
});

// ==========================================
// IN-MEMORY ROOM STATE & HELPERS
// ==========================================
const socketUsers = {};
const activeRooms = {};
const roomCloseTimers = {};
const loginAttempts = new Map();

const MIN_PASSWORD_LENGTH = 8;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILURES = 10;
const ROOM_CLOSE_GRACE_MS = 60 * 1000;
const BCRYPT_ROUNDS = 10;

function isNonEmptyString(value) {
    return typeof value === 'string' && value.trim().length > 0;
}

function normalizeRoom(value) {
    if (typeof value !== 'string') return '';
    return value.trim().toLowerCase().slice(0, 64);
}

function getClientKey(socket) {
    const forwarded = socket.handshake.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.length > 0) {
        return forwarded.split(',')[0].trim();
    }
    return socket.handshake.address || socket.id;
}

function isRateLimited(clientKey) {
    const now = Date.now();
    const record = loginAttempts.get(clientKey);
    if (!record) return false;
    if (now - record.firstAttempt > LOGIN_WINDOW_MS) {
        loginAttempts.delete(clientKey);
        return false;
    }
    return record.count >= LOGIN_MAX_FAILURES;
}

function recordLoginFailure(clientKey) {
    const now = Date.now();
    const record = loginAttempts.get(clientKey);
    if (!record || now - record.firstAttempt > LOGIN_WINDOW_MS) {
        loginAttempts.set(clientKey, { count: 1, firstAttempt: now });
    } else {
        record.count += 1;
    }
}

function clearLoginFailures(clientKey) {
    loginAttempts.delete(clientKey);
}

// Periodically prune expired rate-limit entries
const rateLimitCleanupInterval = setInterval(() => {
    const now = Date.now();
    for (const [key, record] of loginAttempts.entries()) {
        if (now - record.firstAttempt > LOGIN_WINDOW_MS) {
            loginAttempts.delete(key);
        }
    }
}, 5 * 60 * 1000);
rateLimitCleanupInterval.unref();

function hasTutorInRoom(room, excludeSocketId) {
    for (const [id, info] of Object.entries(socketUsers)) {
        if (id !== excludeSocketId && info.room === room && info.role === 'tutor') {
            return true;
        }
    }
    return false;
}

function getRoomPerms(room) {
    return activeRooms[room]?.perms || { move: false, draw: false, erase: false };
}

function isValidFiniteNumber(n) {
    return typeof n === 'number' && Number.isFinite(n);
}

// ==========================================
// MONGODB DATABASE SETUP
// ==========================================
const tutorSchema = new mongoose.Schema({
    username: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    hash: { type: String, required: true },
    allowedRooms: { type: [String], default: [] },
    isAdmin: { type: Boolean, default: false },
    customBoardPresets: { type: mongoose.Schema.Types.Mixed, default: {} },
    savedLayouts: { type: mongoose.Schema.Types.Mixed, default: {} },
    c4SavedLists: { type: mongoose.Schema.Types.Mixed, default: {} },
    missedWordHistory: { type: [String], default: [] },
    tabOrder: { type: [String], default: [] }
});

const ALLOWED_TUTOR_DATA_KEYS = new Set([
    'customBoardPresets',
    'savedLayouts',
    'c4SavedLists',
    'missedWordHistory',
    'tabOrder'
]);

const Tutor = mongoose.model('Tutor', tutorSchema);

async function initializeAdmin() {
    try {
        const adminExists = await Tutor.findOne({ username: 'admin' });
        if (!adminExists) {
            const adminPassword = process.env.PASS_ADMIN;
            if (!isNonEmptyString(adminPassword)) {
                console.warn('No Master Admin account found and PASS_ADMIN is not set. Skipping auto-creation.');
                return;
            }
            console.log('Creating Master Admin account in database...');
            const hash = await bcrypt.hash(adminPassword, BCRYPT_ROUNDS);
            await Tutor.create({
                username: 'admin',
                name: 'Master Admin',
                hash,
                allowedRooms: ['*'],
                isAdmin: true
            });
        }
    } catch (err) {
        console.error('Error initializing admin:', err);
    }
}

// ==========================================
// SOCKET.IO EVENTS
// ==========================================
io.on('connection', (socket) => {
    console.log(`User connected: ${socket.id}`);

    socket.on('joinRoom', async (data) => {
        if (!data || typeof data !== 'object') {
            socket.emit('joinError', 'Invalid join request.');
            return;
        }

        const room = normalizeRoom(data.room);
        const username = typeof data.username === 'string' ? data.username.trim() : '';
        const password = typeof data.password === 'string' ? data.password : '';

        if (!room) {
            socket.emit('joinError', 'Please enter a valid room name.');
            return;
        }

        let role = 'student';
        let tutorName = null;
        let isAdmin = false;
        let normalizedUsername = null;

        if (username || password) {
            const clientKey = getClientKey(socket);
            if (isRateLimited(clientKey)) {
                socket.emit('joinError', 'Too many failed login attempts. Please try again later.');
                return;
            }

            if (!username || !password) {
                recordLoginFailure(clientKey);
                socket.emit('joinError', 'Invalid Username or Password.');
                return;
            }

            try {
                normalizedUsername = username.toLowerCase();
                const account = await Tutor.findOne({ username: normalizedUsername });

                if (!account) {
                    recordLoginFailure(clientKey);
                    socket.emit('joinError', 'Invalid Username or Password.');
                    return;
                }

                const isPasswordValid = await bcrypt.compare(password, account.hash);
                if (!isPasswordValid) {
                    recordLoginFailure(clientKey);
                    socket.emit('joinError', 'Invalid Username or Password.');
                    return;
                }

                clearLoginFailures(clientKey);

                if (account.allowedRooms.includes(room) || account.allowedRooms.includes('*')) {
                    role = 'tutor';
                    tutorName = account.name;
                    isAdmin = Boolean(account.isAdmin);
                } else {
                    socket.emit('joinError', `Access Denied. Tutor ${account.name} does not have access to room: "${room}"`);
                    return;
                }
            } catch (err) {
                console.error('Login error:', err);
                socket.emit('joinError', 'Database error during login.');
                return;
            }
        }

        if (!activeRooms[room]) {
            if (role !== 'tutor') {
                socket.emit('joinError', 'Room does not exist. A Tutor must create it first.');
                return;
            }
            activeRooms[room] = { perms: { move: false, draw: false, erase: false } };
        }

        if (role === 'tutor' && roomCloseTimers[room]) {
            clearTimeout(roomCloseTimers[room]);
            delete roomCloseTimers[room];
            console.log(`Tutor reconnected. Room ${room} closure cancelled.`);
        }

        // If socket was previously in another room, leave it cleanly
        const prevUser = socketUsers[socket.id];
        if (prevUser && prevUser.room && prevUser.room !== room) {
            socket.leave(prevUser.room);
        }

        socket.join(room);
        socketUsers[socket.id] = {
            room,
            role,
            name: tutorName,
            isAdmin,
            username: role === 'tutor' ? normalizedUsername : null
        };
        console.log(`Socket ${socket.id} joined ${room} as ${role}`);

        let tutorDataPayload = null;
        if (role === 'tutor' && normalizedUsername) {
            try {
                const tutorDoc = await Tutor.findOne(
                    { username: normalizedUsername },
                    { customBoardPresets: 1, savedLayouts: 1, c4SavedLists: 1, missedWordHistory: 1, tabOrder: 1 }
                ).lean();
                if (tutorDoc) {
                    tutorDataPayload = {
                        customBoardPresets: tutorDoc.customBoardPresets || {},
                        savedLayouts: tutorDoc.savedLayouts || {},
                        c4SavedLists: tutorDoc.c4SavedLists || {},
                        missedWordHistory: Array.isArray(tutorDoc.missedWordHistory) ? tutorDoc.missedWordHistory : [],
                        tabOrder: Array.isArray(tutorDoc.tabOrder) ? tutorDoc.tabOrder : []
                    };
                }
            } catch (err) {
                console.error('Error loading tutor data:', err);
            }
        }

        socket.emit('joinSuccess', {
            role,
            name: tutorName,
            isAdmin,
            perms: getRoomPerms(room),
            tutorData: tutorDataPayload
        });
        socket.to(room).emit('userJoined', { id: socket.id, role });
    });

    socket.on('saveTutorData', async (data) => {
        const user = socketUsers[socket.id];
        if (!user || user.role !== 'tutor' || !user.username) return;
        if (!data || typeof data !== 'object' || !ALLOWED_TUTOR_DATA_KEYS.has(data.key)) return;

        try {
            const update = {};
            if (data.key === 'missedWordHistory' || data.key === 'tabOrder') {
                if (!Array.isArray(data.value)) return;
                update[data.key] = data.value
                    .filter(w => typeof w === 'string' && w.trim().length > 0)
                    .map(w => w.trim().slice(0, 64))
                    .slice(0, 500);
            } else {
                if (!data.value || typeof data.value !== 'object' || Array.isArray(data.value)) return;
                update[data.key] = data.value;
            }
            await Tutor.updateOne({ username: user.username }, { $set: update });
            socket.emit('tutorDataSaved', { key: data.key });
        } catch (err) {
            console.error('Error saving tutor data:', err);
        }
    });

    socket.on('changePassword', async (data) => {
        const user = socketUsers[socket.id];
        if (!user || user.role !== 'tutor' || !user.username) return;
        if (!data || typeof data !== 'object') return;

        const { currentPassword, newPassword } = data;
        if (typeof currentPassword !== 'string' || typeof newPassword !== 'string') {
            socket.emit('accountAlert', 'Error: Invalid password data.');
            return;
        }
        if (newPassword.length < MIN_PASSWORD_LENGTH) {
            socket.emit('accountAlert', `Error: New password must be at least ${MIN_PASSWORD_LENGTH} characters long.`);
            return;
        }

        try {
            const account = await Tutor.findOne({ username: user.username });
            if (!account) return;

            const isPasswordValid = await bcrypt.compare(currentPassword, account.hash);
            if (!isPasswordValid) {
                socket.emit('accountAlert', 'Error: Current password incorrect.');
                return;
            }

            account.hash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
            await account.save();
            socket.emit('accountAlert', 'Success! Your password has been changed.');
        } catch (err) {
            console.error('Change password error:', err);
            socket.emit('accountAlert', 'Database Error.');
        }
    });

    // --- ADMIN DASHBOARD (CRUD via MongoDB) ---
    socket.on('requestAccounts', async () => {
        const user = socketUsers[socket.id];
        if (!user || !user.isAdmin) return;

        try {
            const allAccounts = await Tutor.find({}, { hash: 0 }).lean();
            const safeAccounts = {};
            for (const acc of allAccounts) {
                safeAccounts[acc.username] = {
                    name: acc.name,
                    rooms: (acc.allowedRooms || []).join(', '),
                    isAdmin: Boolean(acc.isAdmin)
                };
            }
            socket.emit('accountList', safeAccounts);
        } catch (err) {
            console.error('Request accounts error:', err);
        }
    });

    socket.on('createAccount', async (newAcc) => {
        const user = socketUsers[socket.id];
        if (!user || !user.isAdmin) return;
        if (!newAcc || typeof newAcc !== 'object') return;

        const { username, name, password, rooms } = newAcc;
        if (!isNonEmptyString(username) || !isNonEmptyString(name) || typeof password !== 'string' || !isNonEmptyString(rooms)) {
            socket.emit('accountAlert', 'Error: All fields are required.');
            return;
        }
        if (password.length < MIN_PASSWORD_LENGTH) {
            socket.emit('accountAlert', `Error: Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`);
            return;
        }

        const lowerUser = username.toLowerCase().trim();
        const parsedRooms = rooms.split(',').map(r => r.trim().toLowerCase()).filter(Boolean);
        if (parsedRooms.length === 0) {
            socket.emit('accountAlert', 'Error: At least one allowed room is required.');
            return;
        }

        try {
            const exists = await Tutor.findOne({ username: lowerUser });
            if (exists) {
                socket.emit('accountAlert', 'Error: Username already exists!');
                return;
            }

            const hash = await bcrypt.hash(password, BCRYPT_ROUNDS);
            await Tutor.create({
                username: lowerUser,
                name: name.trim(),
                hash,
                allowedRooms: parsedRooms,
                isAdmin: false
            });
            socket.emit('accountAlert', `Success! Account for ${name.trim()} created.`);
        } catch (err) {
            console.error('Create account error:', err);
            socket.emit('accountAlert', 'Database Error.');
        }
    });

    socket.on('editAccount', async (data) => {
        const user = socketUsers[socket.id];
        if (!user || !user.isAdmin) return;
        if (!data || typeof data !== 'object') return;
        if (!isNonEmptyString(data.username) || !isNonEmptyString(data.name) || !isNonEmptyString(data.rooms)) {
            socket.emit('accountAlert', 'Error: Username, name, and rooms are required.');
            return;
        }

        const target = data.username.toLowerCase().trim();
        const parsedRooms = data.rooms.split(',').map(r => r.trim().toLowerCase()).filter(Boolean);
        if (parsedRooms.length === 0) {
            socket.emit('accountAlert', 'Error: At least one allowed room is required.');
            return;
        }

        try {
            const account = await Tutor.findOne({ username: target });
            if (!account) return;

            account.name = data.name.trim();
            account.allowedRooms = parsedRooms;

            if (typeof data.password === 'string' && data.password.trim() !== '') {
                if (data.password.length < MIN_PASSWORD_LENGTH) {
                    socket.emit('accountAlert', `Error: Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`);
                    return;
                }
                account.hash = await bcrypt.hash(data.password, BCRYPT_ROUNDS);
            }

            await account.save();
            socket.emit('accountAlert', `Success! Account ${target} updated.`);
        } catch (err) {
            console.error('Edit account error:', err);
            socket.emit('accountAlert', 'Database Error.');
        }
    });

    socket.on('deleteAccount', async (uname) => {
        const user = socketUsers[socket.id];
        if (!user || !user.isAdmin) return;
        if (!isNonEmptyString(uname)) return;
        const target = uname.toLowerCase().trim();

        try {
            const account = await Tutor.findOne({ username: target });
            if (!account) return;
            if (account.isAdmin) {
                socket.emit('accountAlert', 'Error: Cannot delete Master Admin accounts.');
                return;
            }

            await Tutor.deleteOne({ username: target });
            socket.emit('accountAlert', `Success! Account ${target} deleted.`);
        } catch (err) {
            console.error('Delete account error:', err);
            socket.emit('accountAlert', 'Database Error.');
        }
    });

    // ==========================================
    // REAL-TIME BOARD LOGIC
    // ==========================================
    socket.on('updatePermissions', (newPerms) => {
        const user = socketUsers[socket.id];
        if (!user || user.role !== 'tutor' || !activeRooms[user.room]) return;
        if (!newPerms || typeof newPerms !== 'object') return;

        const sanitizedPerms = {
            move: Boolean(newPerms.move),
            draw: Boolean(newPerms.draw),
            erase: Boolean(newPerms.erase)
        };
        activeRooms[user.room].perms = sanitizedPerms;
        io.to(user.room).emit('permissionsUpdated', sanitizedPerms);
    });

    socket.on('requestState', () => {
        const user = socketUsers[socket.id];
        if (user && user.room) {
            socket.to(user.room).emit('requestState', { id: socket.id, role: user.role });
        }
    });

    socket.on('sendState', (data) => {
        const user = socketUsers[socket.id];
        if (!user || !user.room || !data || typeof data.targetId !== 'string' || !data.state) return;

        const targetUser = socketUsers[data.targetId];
        if (!targetUser || targetUser.room !== user.room) return;

        io.to(data.targetId).emit('sendState', { state: data.state });
    });

    socket.on('mouseMove', (data) => {
        const user = socketUsers[socket.id];
        if (!user || !user.room || !data) return;
        if (!isValidFiniteNumber(data.x) || !isValidFiniteNumber(data.y)) return;
        socket.to(user.room).emit('updateCursor', {
            id: socket.id,
            x: data.x,
            y: data.y,
            role: user.role,
            name: user.role === 'tutor' ? (user.name || 'Tutor') : 'Student'
        });
    });

    socket.on('changeBackground', (bgType) => {
        const user = socketUsers[socket.id];
        if (!user || user.role !== 'tutor') return;
        if (typeof bgType !== 'string') return;
        socket.to(user.room).emit('changeBackground', bgType);
    });

    socket.on('flipTile', (id) => {
        const user = socketUsers[socket.id];
        if (!user || !user.room || typeof id !== 'string') return;
        if (user.role === 'tutor' || getRoomPerms(user.room).move) {
            socket.to(user.room).emit('flipTile', id);
        }
    });

    socket.on('flashTile', (id) => {
        const user = socketUsers[socket.id];
        if (!user || user.role !== 'tutor' || typeof id !== 'string') return;
        socket.to(user.room).emit('flashTile', id);
    });

    socket.on('moveTile', (data) => {
        const user = socketUsers[socket.id];
        if (!user || !user.room || !data || typeof data.id !== 'string') return;
        if (!isValidFiniteNumber(data.x) || !isValidFiniteNumber(data.y)) return;
        if (user.role === 'tutor' || getRoomPerms(user.room).move) {
            socket.to(user.room).emit('moveTile', data);
        }
    });

    socket.on('createTile', (data) => {
        const user = socketUsers[socket.id];
        if (!user || !user.room || !data || typeof data.id !== 'string') return;
        if (user.role === 'tutor' || getRoomPerms(user.room).move) {
            socket.to(user.room).emit('createTile', data);
        }
    });

    socket.on('deleteTile', (id) => {
        const user = socketUsers[socket.id];
        if (!user || !user.room || typeof id !== 'string') return;
        if (user.role === 'tutor' || getRoomPerms(user.room).move) {
            socket.to(user.room).emit('deleteTile', id);
        }
    });

    socket.on('resetSingleTile', (id) => {
        const user = socketUsers[socket.id];
        if (!user || !user.room || typeof id !== 'string') return;
        if (user.role === 'tutor' || getRoomPerms(user.room).move) {
            socket.to(user.room).emit('resetSingleTile', id);
        }
    });

    socket.on('resetBoard', () => {
        const user = socketUsers[socket.id];
        if (!user || !user.room) return;
        if (user.role === 'tutor' || getRoomPerms(user.room).move) {
            socket.to(user.room).emit('resetBoard');
        }
    });

    socket.on('changeStartLevel', (level) => {
        const user = socketUsers[socket.id];
        if (!user || user.role !== 'tutor') return;
        const parsed = parseInt(level, 10);
        if (parsed >= 1 && parsed <= 4) {
            socket.to(user.room).emit('changeStartLevel', parsed);
        }
    });

    socket.on('playSound', (data) => {
        const user = socketUsers[socket.id];
        if (!user || !user.room || !data || typeof data.key !== 'string') return;
        socket.to(user.room).emit('playSound', { key: data.key.slice(0, 32) });
    });

    socket.on('setBoardMute', (muted) => {
        const user = socketUsers[socket.id];
        if (!user || !user.room || user.role !== 'tutor') return;
        socket.to(user.room).emit('setBoardMute', Boolean(muted));
    });

    socket.on('drawPath', (data) => {
        const user = socketUsers[socket.id];
        if (!user || !user.room || !data) return;
        if (
            !isValidFiniteNumber(data.x0) || !isValidFiniteNumber(data.y0) ||
            !isValidFiniteNumber(data.x1) || !isValidFiniteNumber(data.y1) ||
            (data.mode !== 'draw' && data.mode !== 'erase')
        ) {
            return;
        }
        const perms = getRoomPerms(user.room);
        const isAllowed = user.role === 'tutor' || (data.mode === 'draw' && perms.draw) || (data.mode === 'erase' && perms.erase);
        if (isAllowed) {
            const tabId = (typeof data.tabId === 'string' && /^(main|custom[1-3])$/.test(data.tabId)) ? data.tabId : 'main';
            const color = (typeof data.color === 'string' && (data.color === 'auto' || /^#[0-9a-f]{6}$/i.test(data.color)))
                ? data.color
                : 'auto';
            socket.to(user.room).emit('drawPath', {
                x0: data.x0,
                y0: data.y0,
                x1: data.x1,
                y1: data.y1,
                mode: data.mode,
                width: isValidFiniteNumber(data.width) ? Math.min(Math.max(data.width, 1), 30) : 2,
                color,
                tabId
            });
        }
    });

    socket.on('clearDrawings', (tabId) => {
        const user = socketUsers[socket.id];
        if (user && user.role === 'tutor') {
            const cleanTab = (typeof tabId === 'string' && /^(main|custom[1-3])$/.test(tabId)) ? tabId : 'main';
            socket.to(user.room).emit('clearDrawings', cleanTab);
        }
    });

    socket.on('keepAlive', () => { /* Keeps the connection active */ });

    // ==========================================
    // MINI-GAME EVENTS (Role-Enforced)
    // ==========================================
    function emitIfTutor(eventName, payload) {
        const user = socketUsers[socket.id];
        if (!user || !user.room || user.role !== 'tutor') return;
        if (payload === undefined) {
            socket.to(user.room).emit(eventName);
        } else {
            socket.to(user.room).emit(eventName, payload);
        }
    }

    function emitIfInRoom(eventName, payload) {
        const user = socketUsers[socket.id];
        if (!user || !user.room) return;
        if (payload === undefined) {
            socket.to(user.room).emit(eventName);
        } else {
            socket.to(user.room).emit(eventName, payload);
        }
    }

    // 4 in a Row
    socket.on('spawnGameC4', (data) => emitIfTutor('spawnGameC4', data));
    socket.on('updateGameC4Cell', (data) => emitIfTutor('updateGameC4Cell', data));
    socket.on('proposeGameC4Move', (data) => emitIfInRoom('proposeGameC4Move', data));
    socket.on('approveGameC4Move', (data) => emitIfTutor('approveGameC4Move', data));
    socket.on('rejectGameC4Move', (data) => emitIfTutor('rejectGameC4Move', data));
    socket.on('removeGameC4', () => emitIfTutor('removeGameC4'));

    // Word Climber
    socket.on('spawnGameClimber', (data) => emitIfTutor('spawnGameClimber', data));
    socket.on('climberRollDice', (data) => emitIfInRoom('climberRollDice', data));
    socket.on('climberAttemptMove', (data) => emitIfInRoom('climberAttemptMove', data));
    socket.on('climberVerifyTurn', (data) => emitIfTutor('climberVerifyTurn', data));
    socket.on('removeGameClimber', () => emitIfTutor('removeGameClimber'));

    // Tic Tac Toe
    socket.on('spawnGameTicTacToe', (data) => emitIfTutor('spawnGameTicTacToe', data));
    socket.on('ticTacToeAttemptMove', (data) => emitIfInRoom('ticTacToeAttemptMove', data));
    socket.on('ticTacToeVerifyTurn', (data) => emitIfTutor('ticTacToeVerifyTurn', data));
    socket.on('removeGameTicTacToe', () => emitIfTutor('removeGameTicTacToe'));

    // Flash Cards
    socket.on('spawnGameFlashcard', (data) => emitIfTutor('spawnGameFlashcard', data));
    socket.on('flashcardUpdateState', (data) => emitIfTutor('flashcardUpdateState', data));
    socket.on('flashcardApplyHint', (data) => emitIfTutor('flashcardApplyHint', data));
    socket.on('removeGameFlashcard', () => emitIfTutor('removeGameFlashcard'));

    // Stickers & Tabs
    socket.on('sendSticker', (data) => {
        if (data && typeof data.emoji === 'string') {
            emitIfTutor('sendSticker', { emoji: data.emoji.slice(0, 16) });
        }
    });

    socket.on('switchTab', (tabId) => {
        if (typeof tabId === 'string') {
            emitIfTutor('switchTab', tabId);
        }
    });

    // Custom Board Preset Tabs (1, 2, 3)
    const isValidCustomSlot = (slot) => slot === 1 || slot === 2 || slot === 3;
    socket.on('openCustomBoard', (data) => {
        if (!data || typeof data !== 'object' || !isValidCustomSlot(data.slot)) return;
        emitIfTutor('openCustomBoard', {
            slot: data.slot,
            name: typeof data.name === 'string' ? data.name.slice(0, 32) : `Custom ${data.slot}`,
            tiles: Array.isArray(data.tiles) ? data.tiles : []
        });
    });

    socket.on('closeCustomBoard', (slot) => {
        if (!isValidCustomSlot(slot)) return;
        emitIfTutor('closeCustomBoard', slot);
    });

    socket.on('clearCustomBoard', (slot) => {
        if (!isValidCustomSlot(slot)) return;
        emitIfTutor('clearCustomBoard', slot);
    });

    socket.on('resetCustomBoard', (slot) => {
        const user = socketUsers[socket.id];
        if (!user || !user.room || !isValidCustomSlot(slot)) return;
        if (user.role === 'tutor' || getRoomPerms(user.room).move) {
            socket.to(user.room).emit('resetCustomBoard', slot);
        }
    });

    socket.on('updateCustomTile', (data) => {
        if (!data || typeof data !== 'object' || typeof data.id !== 'string') return;
        emitIfTutor('updateCustomTile', {
            id: data.id,
            text: typeof data.text === 'string' ? data.text.slice(0, 64) : '',
            type: typeof data.type === 'string' ? data.type : 'white',
            customColor: typeof data.customColor === 'string' ? data.customColor : null,
            isWide: Boolean(data.isWide)
        });
    });

    socket.on('updateCustomBoardName', (data) => {
        if (!data || typeof data !== 'object' || !isValidCustomSlot(data.slot)) return;
        emitIfTutor('updateCustomBoardName', {
            slot: data.slot,
            name: typeof data.name === 'string' ? data.name.slice(0, 32) : `Custom ${data.slot}`
        });
    });

    // ==========================================
    // DISCONNECT HANDLING
    // ==========================================
    socket.on('disconnect', () => {
        console.log(`User disconnected: ${socket.id}`);
        const user = socketUsers[socket.id];
        if (!user) return;

        const { room, role } = user;
        delete socketUsers[socket.id];

        socket.to(room).emit('userDisconnected', socket.id);

        if (role === 'tutor' && !hasTutorInRoom(room, socket.id)) {
            console.log(`Last tutor disconnected. Starting ${ROOM_CLOSE_GRACE_MS / 1000}s grace period for room: ${room}`);
            if (roomCloseTimers[room]) clearTimeout(roomCloseTimers[room]);

            roomCloseTimers[room] = setTimeout(() => {
                if (hasTutorInRoom(room)) {
                    delete roomCloseTimers[room];
                    return;
                }
                console.log(`Grace period ended. Closing room: ${room}`);
                io.to(room).emit('roomClosed', 'The tutor has disconnected from the session.');
                io.in(room).socketsLeave(room);
                delete activeRooms[room];
                delete roomCloseTimers[room];
            }, ROOM_CLOSE_GRACE_MS);
        }
    });
});

// ==========================================
// STARTUP & GRACEFUL SHUTDOWN
// ==========================================
const PORT = process.env.PORT || 3000;

async function startServer() {
    if (!process.env.MONGO_URI) {
        console.error('FATAL: MONGO_URI environment variable is not set.');
        process.exit(1);
    }

    try {
        await mongoose.connect(process.env.MONGO_URI);
        console.log('Connected to MongoDB!');
    } catch (err) {
        console.error('FATAL: MongoDB Connection Error:', err);
        process.exit(1);
    }

    await initializeAdmin();

    server.listen(PORT, () => {
        console.log(`Server running on port ${PORT}`);
    });
}

function shutdown(signal) {
    console.log(`${signal} received. Shutting down gracefully...`);
    clearInterval(rateLimitCleanupInterval);
    for (const timer of Object.values(roomCloseTimers)) {
        clearTimeout(timer);
    }
    io.close(() => {
        server.close(() => {
            mongoose.connection.close(false).then(() => {
                process.exit(0);
            }).catch(() => process.exit(1));
        });
    });
    setTimeout(() => process.exit(1), 10000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

startServer();
