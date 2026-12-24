let socket, board, ctx, canvas;
let zIndexCounter = 10000;
let isDragging = false;
let currentDragElement = null;
let dragOffset = { x: 0, y: 0 };
let currentDrawMode = null;
let currentLineWidth = 2;
let lastDrawPos = { x: 0, y: 0 };
let localDrawings = [];
let drawingsByTab = { main: [], custom1: [], custom2: [], custom3: [] };
let activeDrawTab = 'main';
let isDrawing = false;

// Undo / Redo history for tile moves and drawing strokes
const MAX_UNDO_STEPS = 50;
let undoStack = [];
let redoStack = [];
let dragStartSnapshot = null;
let currentStrokeSegments = [];

// Audio settings
let audioMuted = localStorage.getItem('audioMuted') === 'true';
let audioVolume = Math.min(1, Math.max(0, parseFloat(localStorage.getItem('audioVolume') ?? '0.8')));

// Pen color setting
let currentPenColor = localStorage.getItem('penColor') || 'auto';

// Changelog deferred until after login modal closes
let pendingChangelogVersion = null;

// Session timer / stopwatch
let sessionTimerSeconds = 0;
let sessionTimerInterval = null;

function formatTimer(secs) {
    const m = Math.floor(secs / 60).toString().padStart(2, '0');
    const s = (secs % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
}

function updateTimerDisplay() {
    const el = document.getElementById('session-timer-display');
    if (el) el.textContent = formatTimer(sessionTimerSeconds);
}

function toggleSessionTimer() {
    const btn = document.getElementById('btn-session-timer');
    if (sessionTimerInterval) {
        clearInterval(sessionTimerInterval);
        sessionTimerInterval = null;
        if (btn) btn.classList.remove('active');
    } else {
        sessionTimerInterval = setInterval(() => {
            sessionTimerSeconds += 1;
            updateTimerDisplay();
        }, 1000);
        if (btn) btn.classList.add('active');
    }
}

function resetSessionTimer(e) {
    if (e) e.preventDefault();
    if (sessionTimerInterval) {
        clearInterval(sessionTimerInterval);
        sessionTimerInterval = null;
    }
    sessionTimerSeconds = 0;
    updateTimerDisplay();
    const btn = document.getElementById('btn-session-timer');
    if (btn) btn.classList.remove('active');
}

function togglePenColorPopover(e) {
    if (e) e.preventDefault();
    const pop = document.getElementById('pen-color-popover');
    const btn = document.getElementById('btn-draw');
    if (!pop || !btn) return;
    if (pop.style.display === 'flex') {
        pop.style.display = 'none';
        return;
    }
    const rect = btn.getBoundingClientRect();
    pop.style.left = Math.max(8, rect.left) + 'px';
    pop.style.top = (rect.bottom + 6) + 'px';
    pop.style.display = 'flex';
}

function setPenColor(color, closePopover = false) {
    currentPenColor = (color === 'auto' || /^#[0-9a-f]{6}$/i.test(color)) ? color : 'auto';
    localStorage.setItem('penColor', currentPenColor);
    const picker = document.getElementById('pen-color-picker');
    const popPicker = document.getElementById('pen-color-popover-picker');
    if (picker && currentPenColor !== 'auto') picker.value = currentPenColor;
    if (popPicker && currentPenColor !== 'auto') popPicker.value = currentPenColor;
    document.querySelectorAll('.pen-color-swatch').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.color === currentPenColor);
    });
    const drawBtn = document.getElementById('btn-draw');
    if (drawBtn) {
        drawBtn.style.borderBottom = currentPenColor === 'auto' ? '' : `3px solid ${currentPenColor}`;
    }
    if (closePopover) {
        const pop = document.getElementById('pen-color-popover');
        if (pop) pop.style.display = 'none';
    }
}

document.addEventListener('click', (e) => {
    const pop = document.getElementById('pen-color-popover');
    if (!pop || pop.style.display !== 'flex') return;
    if (!pop.contains(e.target) && e.target.id !== 'btn-draw') {
        pop.style.display = 'none';
    }
});

function showConfirmModal(message, options = {}) {
    return new Promise((resolve) => {
        const modal = document.getElementById('confirm-modal');
        const titleEl = document.getElementById('confirm-modal-title');
        const msgEl = document.getElementById('confirm-modal-message');
        const okBtn = document.getElementById('confirm-modal-ok');
        const cancelBtn = document.getElementById('confirm-modal-cancel');
        if (!modal || !okBtn || !cancelBtn || !msgEl) {
            resolve(window.confirm(message));
            return;
        }
        if (titleEl) titleEl.textContent = options.title || 'Confirm Action';
        msgEl.textContent = message;
        okBtn.textContent = options.confirmText || 'Confirm';
        okBtn.style.background = options.danger ? '#e53935' : '#00bcd4';
        okBtn.style.color = options.danger ? '#fff' : '#000';
        modal.style.display = 'flex';

        const cleanup = (result) => {
            modal.style.display = 'none';
            okBtn.removeEventListener('click', onOk);
            cancelBtn.removeEventListener('click', onCancel);
            resolve(result);
        };
        const onOk = () => cleanup(true);
        const onCancel = () => cleanup(false);
        okBtn.addEventListener('click', onOk);
        cancelBtn.addEventListener('click', onCancel);
    });
}

function maybeShowChangelogPopup() {
    if (!pendingChangelogVersion) return;
    const modal = document.getElementById('changelog-modal');
    if (modal) {
        modal.style.display = 'flex';
        localStorage.setItem('board_changelog_version', pendingChangelogVersion);
    }
    pendingChangelogVersion = null;
}

function syncTutorDataToServer(key, value) {
    if (myRole === 'tutor' && socket && socket.connected) {
        socket.emit('saveTutorData', { key, value });
    }
}

function getActiveDrawList() {
    const key = (typeof currentTab === 'string' && /^(main|custom[1-3])$/.test(currentTab)) ? currentTab : 'main';
    if (!drawingsByTab[key]) drawingsByTab[key] = [];
    return drawingsByTab[key];
}

function redrawActiveTabCanvas() {
    if (!ctx || !canvas) return;
    const list = getActiveDrawList();
    localDrawings = list;
    activeDrawTab = (typeof currentTab === 'string' && /^(main|custom[1-3])$/.test(currentTab)) ? currentTab : 'main';
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    list.forEach(d => renderLine(d));
}

function recordUndoAction(action) {
    undoStack.push(action);
    if (undoStack.length > MAX_UNDO_STEPS) undoStack.shift();
    redoStack = [];
}

function applyUndoMove(tileId, x, y, z) {
    const el = document.getElementById(tileId);
    if (!el) return;
    updateTilePosition(el, x, y, z);
    if (socket) socket.emit('moveTile', { id: tileId, x, y, z });
}

function performUndo() {
    const action = undoStack.pop();
    if (!action) {
        showToast('Nothing to undo', 'info');
        return;
    }
    redoStack.push(action);

    if (action.type === 'move') {
        applyUndoMove(action.id, action.fromX, action.fromY, action.fromZ);
    } else if (action.type === 'draw') {
        const list = drawingsByTab[action.tabId];
        if (list && action.count > 0) {
            list.splice(Math.max(0, list.length - action.count), action.count);
            if (activeDrawTab === action.tabId) redrawActiveTabCanvas();
        }
    } else if (action.type === 'flip') {
        const el = document.getElementById(action.id);
        if (el) el.classList.toggle('blind');
        if (socket) socket.emit('flipTile', action.id);
    } else if (action.type === 'create') {
        document.getElementById(action.tileData.id)?.remove();
        if (socket) socket.emit('deleteTile', action.tileData.id);
    } else if (action.type === 'delete') {
        if (!document.getElementById(action.tileData.id)) {
            createStandardTile(action.tileData);
            if (action.tileData.isBlind) document.getElementById(action.tileData.id)?.classList.add('blind');
            if (socket) socket.emit('createTile', action.tileData);
        }
    } else if (action.type === 'clear') {
        drawingsByTab[action.tabId] = [...action.segments];
        if (activeDrawTab === action.tabId) redrawActiveTabCanvas();
    }
}

function performRedo() {
    const action = redoStack.pop();
    if (!action) {
        showToast('Nothing to redo', 'info');
        return;
    }
    undoStack.push(action);

    if (action.type === 'move') {
        applyUndoMove(action.id, action.toX, action.toY, action.toZ);
    } else if (action.type === 'draw') {
        const list = drawingsByTab[action.tabId];
        if (list && Array.isArray(action.segments)) {
            action.segments.forEach(seg => list.push(seg));
            if (activeDrawTab === action.tabId) redrawActiveTabCanvas();
        }
    } else if (action.type === 'flip') {
        const el = document.getElementById(action.id);
        if (el) el.classList.toggle('blind');
        if (socket) socket.emit('flipTile', action.id);
    } else if (action.type === 'create') {
        if (!document.getElementById(action.tileData.id)) {
            createStandardTile(action.tileData);
            if (socket) socket.emit('createTile', action.tileData);
        }
    } else if (action.type === 'delete') {
        document.getElementById(action.tileData.id)?.remove();
        if (socket) socket.emit('deleteTile', action.tileData.id);
    } else if (action.type === 'clear') {
        drawingsByTab[action.tabId] = [];
        if (activeDrawTab === action.tabId) redrawActiveTabCanvas();
        if (socket) socket.emit('clearDrawings', action.tabId);
    }
}

function toggleMuteAudio() {
    if (myRole !== 'tutor') return;
    audioMuted = !audioMuted;
    localStorage.setItem('audioMuted', String(audioMuted));
    updateAudioControlsUI();
    if (socket) socket.emit('setBoardMute', audioMuted);
}

function setAudioVolume(val) {
    const num = Math.min(1, Math.max(0, parseFloat(val)));
    audioVolume = Number.isFinite(num) ? num : 0.8;
    localStorage.setItem('audioVolume', String(audioVolume));
    updateAudioControlsUI();
}

function updateAudioControlsUI() {
    const muteBtn = document.getElementById('btn-audio-mute');
    if (muteBtn) {
        muteBtn.textContent = audioMuted || audioVolume === 0 ? '🔇' : '🔊';
        muteBtn.title = audioMuted ? 'Unmute sounds' : 'Mute sounds';
        muteBtn.setAttribute('aria-label', muteBtn.title);
    }
    const slider = document.getElementById('audio-volume-slider');
    if (slider) slider.value = String(audioVolume);
}

// Missed Flash Card word history helpers
function getMissedWordHistory() {
    const arr = safeReadJSON('missedWordHistory', []);
    return Array.isArray(arr) ? arr : [];
}

function recordMissedFlashcardWords(words) {
    if (!Array.isArray(words) || words.length === 0) return;
    const history = getMissedWordHistory();
    let changed = false;
    words.forEach(w => {
        if (typeof w !== 'string') return;
        const clean = w.trim();
        if (clean && !history.includes(clean)) {
            history.unshift(clean);
            changed = true;
        }
    });
    if (changed) {
        const trimmed = history.slice(0, 500);
        localStorage.setItem('missedWordHistory', JSON.stringify(trimmed));
        syncTutorDataToServer('missedWordHistory', trimmed);
        refreshMissedWordHistoryUI();
    }
}

function refreshMissedWordHistoryUI() {
    const container = document.getElementById('missed-word-history-list');
    if (!container) return;
    const history = getMissedWordHistory();
    container.textContent = history.length > 0 ? history.join(', ') : 'No missed words recorded yet.';
}

function copyMissedWordHistory() {
    const history = getMissedWordHistory();
    if (history.length === 0) return showToast('No missed words to copy.', 'info');
    copyTextSafe(history.join(', '), `Copied ${history.length} missed words!`);
}

async function clearMissedWordHistory() {
    const ok = await showConfirmModal('Clear all saved missed Flash Card words?', { title: 'Clear Word History', confirmText: 'Clear', danger: true });
    if (!ok) return;
    localStorage.setItem('missedWordHistory', '[]');
    syncTutorDataToServer('missedWordHistory', []);
    refreshMissedWordHistoryUI();
    showToast('Missed word history cleared.', 'info');
}

// Export / Import all presets (JSON)
function exportAllPresets() {
    const bundle = {
        version: '1.3.3',
        exportedAt: new Date().toISOString(),
        customBoardPresets: safeReadJSON('customBoardPresets', {}),
        savedLayouts: safeReadJSON('savedLayouts', {}),
        c4SavedLists: safeReadJSON('c4SavedLists', {}),
        missedWordHistory: getMissedWordHistory()
    };
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `blosser-presets-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Presets exported as JSON!', 'success');
}

function importAllPresets(event) {
    const file = event.target && event.target.files && event.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
        try {
            const parsed = JSON.parse(String(reader.result));
            if (!parsed || typeof parsed !== 'object') throw new Error('Invalid JSON');
            if (parsed.customBoardPresets && typeof parsed.customBoardPresets === 'object') {
                localStorage.setItem('customBoardPresets', JSON.stringify(parsed.customBoardPresets));
                syncTutorDataToServer('customBoardPresets', parsed.customBoardPresets);
                if (typeof syncCustomBoardSettingsUI === 'function') syncCustomBoardSettingsUI();
            }
            if (parsed.savedLayouts && typeof parsed.savedLayouts === 'object') {
                localStorage.setItem('savedLayouts', JSON.stringify(parsed.savedLayouts));
                syncTutorDataToServer('savedLayouts', parsed.savedLayouts);
                refreshLayoutDropdown();
            }
            if (parsed.c4SavedLists && typeof parsed.c4SavedLists === 'object') {
                localStorage.setItem('c4SavedLists', JSON.stringify(parsed.c4SavedLists));
                syncTutorDataToServer('c4SavedLists', parsed.c4SavedLists);
                refreshGameCustomLists();
            }
            if (Array.isArray(parsed.missedWordHistory)) {
                localStorage.setItem('missedWordHistory', JSON.stringify(parsed.missedWordHistory));
                syncTutorDataToServer('missedWordHistory', parsed.missedWordHistory);
                refreshMissedWordHistoryUI();
            }
            showToast('Presets imported successfully!', 'success');
        } catch {
            showToast('Invalid preset JSON file.', 'error');
        } finally {
            event.target.value = '';
        }
    };
    reader.readAsText(file);
}

let velocity = { x: 0, y: 0 };
let lastPos = { x: 0, y: 0 };
let lastTime = 0;
let animationFrameId = null;
const friction = 0.80;
const stopThreshold = 0.5;

let longPressTimer = null;
let remoteCursors = {};

// Throttle trackers to prevent socket flooding
let lastMoveEmit = 0;
let lastCursorEmit = 0;
let lastDrawEmit = 0;
let keepAliveInterval = null;
let socketListenersBound = false;
const MAX_DRAWINGS = 10000;
const audioCache = new Map();

function safeReadJSON(key, fallback) {
    try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
    } catch {
        return fallback;
    }
}

function showToast(message, type = 'info') {
    let container = document.getElementById('toast-container');
    if (!container) {
        container = document.createElement('div');
        container.id = 'toast-container';
        document.body.appendChild(container);
    }
    const toast = document.createElement('div');
    toast.className = `toast-message toast-${type}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
        toast.classList.add('toast-fade-out');
        setTimeout(() => toast.remove(), 300);
    }, 3000);
}

function copyTextSafe(text, successMsg) {
    if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(text)
            .then(() => showToast(successMsg, 'success'))
            .catch(() => fallbackCopyText(text, successMsg));
    } else {
        fallbackCopyText(text, successMsg);
    }
}

function fallbackCopyText(text, successMsg) {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    try {
        document.execCommand('copy');
        showToast(successMsg, 'success');
    } catch {
        showToast('Unable to copy automatically. Please copy manually.', 'error');
    }
    textarea.remove();
}

function shuffleArray(arr) {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
}

let myRole = 'student';
let studentPerms = { move: false, draw: false, erase: false };
let currentBackground = 'none';
window.currentBoardScale = 1;

function getEventPoint(e) {
    if (e.touches && e.touches.length > 0) return { x: e.touches[0].clientX, y: e.touches[0].clientY };
    if (e.changedTouches && e.changedTouches.length > 0) return { x: e.changedTouches[0].clientX, y: e.changedTouches[0].clientY };
    return { x: e.clientX, y: e.clientY };
}

document.addEventListener('DOMContentLoaded', () => {
    populateWordListCheckboxes();
    board = document.getElementById('board');
    setupCanvas();

    try {
        socket = io();
        setupSocketListeners();
        socket.on('connect', () => {
            attemptJoinFromUrl();
        });
    } catch (e) { console.error("Socket Error", e); }

    const tiles = document.querySelectorAll('.tile');
    const idCounters = {};

    tiles.forEach(tile => {
        let text = tile.innerText.trim().toLowerCase();
        let key = text.replace(/[^a-z0-9]/g, '') || 'tile';
        idCounters[key] = (idCounters[key] || 0) + 1;
        tile.id = `tile-${key}-${idCounters[key]}`;

        let level = 4;
        if (['a', 'e', 'i', 'o', 'u'].includes(text) || tile.closest('.alphabet-strip')) { level = 1; }
        else if (tile.closest('.right-complex') || tile.closest('.suffix-row')) { level = 2; }
        else if (tile.closest('#section-roots') || tile.closest('.prefix-col')) { level = 3; }

        tile.setAttribute('data-min-start', level);
        tile.setAttribute('data-state', 'idle');
        attachTileListeners(tile);
    });

    const lobbyInput = document.getElementById('modal-input');
    const userInput = document.getElementById('modal-username');
    const passInput = document.getElementById('modal-password');
    if (lobbyInput) lobbyInput.addEventListener('keypress', (e) => { if (e.key === 'Enter') attemptJoinFromModal(); });
    if (userInput) userInput.addEventListener('keypress', (e) => { if (e.key === 'Enter') attemptJoinFromModal(); });
    if (passInput) passInput.addEventListener('keypress', (e) => { if (e.key === 'Enter') attemptJoinFromModal(); });

    document.addEventListener('mousemove', onGlobalMove, { passive: false });
    document.addEventListener('touchmove', onGlobalMove, { passive: false });
    document.addEventListener('mouseup', onGlobalEnd);
    document.addEventListener('touchend', onGlobalEnd);
    document.addEventListener('touchcancel', onGlobalEnd);
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            ['game-selection-modal', 'games-menu-modal', 'climber-menu-modal', 'ttt-menu-modal', 'flashcard-menu-modal', 'sticker-modal', 'changelog-modal', 'cb-edit-tile-modal', 'pen-color-popover'].forEach(id => {
                const el = document.getElementById(id);
                if (el && el.style.display === 'flex') el.style.display = 'none';
            });
        }
        const isInputFocused = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
        if (!isInputFocused && (e.ctrlKey || e.metaKey)) {
            if (e.key.toLowerCase() === 'z' && !e.shiftKey) {
                e.preventDefault();
                performUndo();
            } else if (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey)) {
                e.preventDefault();
                performRedo();
            }
        }
    });

    restoreSettings();
    refreshLayoutDropdown();
    refreshMissedWordHistoryUI();
    updateAudioControlsUI();

    // Check for changelog updates
    fetch('/changelog.txt')
        .then(response => {
            if (!response.ok) throw new Error('Network response was not ok');
            return response.text();
        })
        .then(text => {
            const lines = text.trim().split('\n');
            if (lines.length > 0) {
                const currentVersion = lines[0].trim();
                const lastSeenVersion = localStorage.getItem('board_changelog_version');
                
                const contentDiv = document.getElementById('changelog-content');
                if (contentDiv) {
                    contentDiv.textContent = text.trim();
                }

                const versionDisplay = document.getElementById('version-display');
                if (versionDisplay) {
                    versionDisplay.textContent = ' | ' + currentVersion;
                }

                if (currentVersion !== lastSeenVersion) {
                    if (contentDiv) {
                        const landingModal = document.getElementById('landing-modal');
                        if (landingModal && landingModal.style.display === 'none') {
                            document.getElementById('changelog-modal').style.display = 'flex';
                            localStorage.setItem('board_changelog_version', currentVersion);
                        } else {
                            // Defer until after login so it never renders behind the landing modal
                            pendingChangelogVersion = currentVersion;
                        }
                    }
                }
            }
        })
        .catch(error => console.error('Error fetching changelog:', error));

    resizeBoard();
    if (canvas) canvas.style.pointerEvents = 'none';

    if ('serviceWorker' in navigator) {
        window.addEventListener('load', () => {
            navigator.serviceWorker.register('/sw.js').catch(() => { });
        });
    }
});

function setupSocketListeners() {
    if (!socket || socketListenersBound) return;
    socketListenersBound = true;

    if (typeof window.registerClimberSocket === 'function') window.registerClimberSocket(socket);
    if (typeof window.registerTicTacToeSocket === 'function') window.registerTicTacToeSocket(socket);
    if (typeof window.registerFlashcardSocket === 'function') window.registerFlashcardSocket(socket);
    if (typeof window.registerCustomBoardsSocket === 'function') window.registerCustomBoardsSocket(socket);
    socket.on('joinSuccess', (data) => {
        myRole = data.role;
        document.body.setAttribute('data-role', myRole);
        document.getElementById('landing-modal').style.display = 'none';

        const badge = document.getElementById('role-badge');
        if (myRole === 'tutor') {
            badge.innerText = `(Tutor ${data.name})`;
            badge.style.color = "#00bcd4";
            if (data.isAdmin) {
                const adminBtn = document.getElementById('admin-access-btn');
                if (adminBtn) adminBtn.style.display = 'block';
            }
            if (data.tutorData && typeof data.tutorData === 'object') {
                const td = data.tutorData;
                if (td.customBoardPresets && Object.keys(td.customBoardPresets).length > 0) {
                    localStorage.setItem('customBoardPresets', JSON.stringify(td.customBoardPresets));
                    if (typeof syncCustomBoardSettingsUI === 'function') syncCustomBoardSettingsUI();
                }
                if (td.savedLayouts && Object.keys(td.savedLayouts).length > 0) {
                    localStorage.setItem('savedLayouts', JSON.stringify(td.savedLayouts));
                    refreshLayoutDropdown();
                }
                if (td.c4SavedLists && Object.keys(td.c4SavedLists).length > 0) {
                    localStorage.setItem('c4SavedLists', JSON.stringify(td.c4SavedLists));
                    refreshGameCustomLists();
                }
                if (Array.isArray(td.missedWordHistory) && td.missedWordHistory.length > 0) {
                    localStorage.setItem('missedWordHistory', JSON.stringify(td.missedWordHistory));
                    refreshMissedWordHistoryUI();
                }
                if (Array.isArray(td.tabOrder) && td.tabOrder.length > 0) {
                    localStorage.setItem('tabOrder', JSON.stringify(td.tabOrder));
                    applySavedTabOrder();
                }
            }
        } else {
            badge.innerText = "(Student)";
            badge.style.color = "#aaa";
        }

        socket.emit('requestState');
        applyPermissions(data.perms);
        maybeShowChangelogPopup();
    });

    socket.on('joinError', (msg) => {
        const err = document.getElementById('modal-error');
        err.innerText = msg; err.style.display = 'block';
    });

    socket.on('roomClosed', (msg) => { alert(msg); window.location.href = '/'; });
    socket.on('permissionsUpdated', (newPerms) => { applyPermissions(newPerms); });

    socket.on('switchTab', (tabId) => {
        applyTabSwitch(tabId);
    });

    socket.on('spawnGameC4', (data) => buildConnectFourBoardLocal(data.words, data.state, data.turn || 1, data.studentRole || 'both', data.p1Color, data.p2Color));
    socket.on('updateGameC4Cell', (data) => applyRemoteC4Move(data));
    socket.on('proposeGameC4Move', (data) => applyRemoteC4Proposal(data));
    socket.on('approveGameC4Move', (data) => applyRemoteC4Approval(data));
    socket.on('rejectGameC4Move', (data) => applyRemoteC4Rejection(data));
    socket.on('removeGameC4', () => {
        document.getElementById('c4-active-board')?.remove();
        document.getElementById('tab-c4')?.remove();
        applyTabSwitch('main');
    });

    socket.on('accountAlert', (msg) => {
        const isError = msg.startsWith('Error');
        showToast(msg, isError ? 'error' : 'success');
        if (msg.includes("Success") || msg.includes("deleted") || msg.includes("updated")) {
            if (document.getElementById('admin-modal').style.display === 'flex') { socket.emit('requestAccounts'); hideAdminForm(); }
        }
    });

    socket.on('accountList', (accounts) => {
        const tbody = document.getElementById('admin-accounts-list');
        if (!tbody) return;
        tbody.innerHTML = '';
        for (const uname of Object.keys(accounts)) {
            const acc = accounts[uname];
            const tr = document.createElement('tr');
            tr.style.borderBottom = '1px solid #333';

            const tdUser = document.createElement('td');
            tdUser.style.padding = '12px';
            tdUser.style.fontWeight = 'bold';
            tdUser.textContent = acc.isAdmin ? `${uname} 👑` : uname;

            const tdName = document.createElement('td');
            tdName.style.padding = '12px';
            tdName.textContent = acc.name;

            const tdRooms = document.createElement('td');
            tdRooms.style.padding = '12px';
            tdRooms.style.color = '#aaa';
            tdRooms.textContent = acc.rooms;

            const tdActions = document.createElement('td');
            tdActions.style.padding = '12px';
            tdActions.style.textAlign = 'right';

            const editBtn = document.createElement('button');
            editBtn.type = 'button';
            editBtn.textContent = 'Edit';
            editBtn.style.cssText = 'background: #00bcd4; color: black; border: none; border-radius: 4px; cursor: pointer; padding: 6px 12px; font-weight: bold;';
            if (!acc.isAdmin) editBtn.style.marginRight = '5px';
            editBtn.addEventListener('click', () => editAccountInit(uname, acc.name, acc.rooms));
            tdActions.appendChild(editBtn);

            if (!acc.isAdmin) {
                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.textContent = 'Delete';
                delBtn.style.cssText = 'background: #e53935; color: white; border: none; border-radius: 4px; cursor: pointer; padding: 6px 12px; font-weight: bold;';
                delBtn.addEventListener('click', () => deleteAccountReq(uname));
                tdActions.appendChild(delBtn);
            }

            tr.appendChild(tdUser);
            tr.appendChild(tdName);
            tr.appendChild(tdRooms);
            tr.appendChild(tdActions);
            tbody.appendChild(tr);
        }
    });

    socket.on('updateCursor', (data) => {
        const { id, x, y, role, name } = data;
        if (!remoteCursors[id]) {
            const cursor = document.createElement('div');
            cursor.className = 'remote-cursor';
            const color = role === 'tutor' ? '#00bcd4' : `hsl(${Math.random() * 360}, 90%, 60%)`;
            cursor.style.backgroundColor = color;
            const label = document.createElement('span');
            label.className = 'cursor-label';
            label.textContent = name || (role === 'tutor' ? 'Tutor' : 'Student');
            label.style.backgroundColor = color;
            cursor.appendChild(label);
            board.appendChild(cursor);
            remoteCursors[id] = cursor;
        }
        const cursor = remoteCursors[id];
        cursor.style.left = x + 'px';
        cursor.style.top = y + 'px';
    });

    socket.on('userDisconnected', (id) => { if (remoteCursors[id]) { remoteCursors[id].remove(); delete remoteCursors[id]; } });

    socket.on('sendSticker', (data) => {
        handleReceiveSticker(data.emoji);
    });

    // --- FIX: SMART STATE RECOVERY ---
    socket.on('requestState', (data) => {
        const reqId = data.id || data;
        const reqRole = data.role || 'student';

        // Tutors always share state. Students ONLY share state if the Tutor refreshed and is asking for it!
        if (myRole === 'tutor' || reqRole === 'tutor') {
            const currentLevel = parseInt(document.body.getAttribute('data-current-level')) || 4;

            // Add a tiny random delay for students so they don't flood the server all at once
            const delay = myRole === 'student' ? Math.random() * 500 : 0;

            setTimeout(() => {
                socket.emit('sendState', {
                    targetId: reqId, state: {
                        level: currentLevel, background: currentBackground, drawings: drawingsByTab.main, drawingsByTab,
                        c4: {
                            isActive: !!document.getElementById('c4-active-board'),
                            matrix: c4ActiveMatrix,
                            words: c4ActiveWords,
                            turn: currentC4Turn,
                            studentRole: studentC4Role,
                            gameOver: isC4GameOver,
                            pendingApproval: isC4PendingApproval,
                            pendingMove: pendingC4Move,
                            p1Color: c4Player1Color,
                            p2Color: c4Player2Color
                        },
                        tictactoe: typeof window.getTicTacToeState === 'function' ? window.getTicTacToeState() : null,
                        climber: typeof window.getClimberState === 'function' ? window.getClimberState() : null,
                        flashcard: typeof window.getFlashcardState === 'function' ? window.getFlashcardState() : null,
                        customBoards: typeof window.getCustomBoardsState === 'function' ? window.getCustomBoardsState() : null,
                        activeTab: typeof lastPublicTab !== 'undefined' ? lastPublicTab : 'main',
                        tiles: Array.from(document.querySelectorAll('#active-tiles-layer .tile[data-state="active"]')).map(t => ({
                            id: t.id, text: t.innerText, x: parseFloat(t.style.left), y: parseFloat(t.style.top), z: t.style.zIndex, minStart: t.getAttribute('data-min-start'),
                            type: Array.from(t.classList).find(c => ['green', 'red', 'yellow', 'white', 'plus-tile', 'custom'].includes(c)) || 'white',
                            customColor: t.getAttribute('data-custom-color') || null,
                            isWide: t.classList.contains('wide'), isBlind: t.classList.contains('blind')
                        }))
                    }
                });
            }, delay);
        }
    });

    socket.on('sendState', (data) => {
        const s = data.state;

        if (s.level) applyStartLevel(s.level);
        if (s.background) drawGraphicOrganizer(s.background, false);

        if (s.c4 && s.c4.isActive) {
            ensureC4TabExists();
            buildConnectFourBoardLocal(s.c4.words, s.c4.matrix, s.c4.turn, s.c4.studentRole, s.c4.p1Color, s.c4.p2Color);
            isC4GameOver = s.c4.gameOver;
            if (isC4GameOver) {
                const token = document.getElementById('c4-draggable-token');
                if (token) token.style.display = 'none';
            }
            if (s.c4.pendingApproval && s.c4.pendingMove) {
                applyRemoteC4Proposal(s.c4.pendingMove);
            }
        }
        
        if (s.climber && s.climber.isActive && typeof window.restoreClimberState === 'function') {
            const tb = document.getElementById('tab-climber');
            if (!tb) {
                const tabsBar = document.getElementById('tabs-bar');
                if (tabsBar) {
                    const tabBtn = document.createElement('button');
                    tabBtn.id = 'tab-climber';
                    tabBtn.className = 'tab-btn';
                    tabBtn.innerText = 'Word Climber';
                    tabBtn.onclick = () => requestTabSwitch('climber');
                    tabsBar.appendChild(tabBtn);
                }
            }
            window.restoreClimberState(s.climber);
        }

        if (s.flashcard && s.flashcard.isActive && typeof window.restoreFlashcardState === 'function') {
            window.restoreFlashcardState(s.flashcard);
        }

        if (s.tictactoe && s.tictactoe.isActive && typeof window.restoreTicTacToeState === 'function') {
            window.restoreTicTacToeState(s.tictactoe);
        }

        if (s.customBoards && typeof window.restoreCustomBoardsState === 'function') {
            window.restoreCustomBoardsState(s.customBoards);
        }
        
        if (s.activeTab) {
            setTimeout(() => applyTabSwitch(s.activeTab), 10);
        }

        // Clear canvas before applying state to prevent bold/overlapping lines
        if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
        localDrawings = [];

        if (s.drawingsByTab && typeof s.drawingsByTab === 'object') {
            ['main', 'custom1', 'custom2', 'custom3'].forEach(tabKey => {
                drawingsByTab[tabKey] = Array.isArray(s.drawingsByTab[tabKey]) ? s.drawingsByTab[tabKey] : [];
            });
        } else if (s.drawings) {
            drawingsByTab.main = s.drawings;
        }
        redrawActiveTabCanvas();

        s.tiles.forEach(t => {
            // FIX: Universal Z-Index tracking
            if (t.z > zIndexCounter) zIndexCounter = t.z;

            let el = document.getElementById(t.id);
            if (!el && t.id.startsWith('dup-')) {
                createStandardTile({ id: t.id, text: t.text, x: t.x, y: t.y, zIndex: t.z, minStart: t.minStart, type: t.type, customColor: t.customColor, isWide: t.isWide });
                el = document.getElementById(t.id);
            } else if (el) { updateTilePosition(el, t.x, t.y, t.z); }
            if (el && t.isBlind) el.classList.add('blind');
        });
    });

    socket.on('changeBackground', (bg) => drawGraphicOrganizer(bg, false));

    socket.on('flipTile', (id) => document.getElementById(id)?.classList.toggle('blind'));
    socket.on('changeStartLevel', (l) => applyStartLevel(l));
    socket.on('resetBoard', () => performLocalReset());
    socket.on('resetSingleTile', (id) => { const el = document.getElementById(id); if (el) restoreTileToGrid(el); });
    socket.on('flashTile', (id) => flashTile(id));


    socket.on('createTile', (d) => {
        if (d.zIndex > zIndexCounter) zIndexCounter = d.zIndex;
        createStandardTile(d);
    });

    socket.on('deleteTile', (id) => document.getElementById(id)?.remove());
    socket.on('playSound', (d) => playSound(d.key, false));
    socket.on('setBoardMute', (muted) => {
        audioMuted = Boolean(muted);
        updateAudioControlsUI();
    });

    socket.on('moveTile', (d) => {
        if (d.z > zIndexCounter) zIndexCounter = d.z;
        const el = document.getElementById(d.id);
        if (el && currentDragElement !== el) updateTilePosition(el, d.x, d.y, d.z);
    });

    socket.on('drawPath', (d) => {
        const tabKey = (d && /^(main|custom[1-3])$/.test(d.tabId)) ? d.tabId : 'main';
        if (!drawingsByTab[tabKey]) drawingsByTab[tabKey] = [];
        drawingsByTab[tabKey].push(d);
        if (drawingsByTab[tabKey].length > MAX_DRAWINGS) drawingsByTab[tabKey].shift();
        if (activeDrawTab === tabKey) renderLine(d);
    });
    socket.on('clearDrawings', (tabId) => {
        const tabKey = (typeof tabId === 'string' && /^(main|custom[1-3])$/.test(tabId)) ? tabId : 'main';
        drawingsByTab[tabKey] = [];
        if (activeDrawTab === tabKey && ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    });

    if (!keepAliveInterval) {
        keepAliveInterval = setInterval(() => { if (socket && socket.connected) socket.emit('keepAlive'); }, 25000);
    }


}

function applyPermissions(perms) {
    studentPerms = perms;
    const drawBtn = document.getElementById('btn-draw'), eraseBtn = document.getElementById('btn-erase'), resetBtn = document.getElementById('btn-reset'), trashBtn = document.getElementById('trash-can');

    if (myRole === 'student') {
        if (perms.move) {
            board.classList.remove('student-restricted-move');
            if (resetBtn) resetBtn.classList.remove('student-restricted'); if (trashBtn) trashBtn.classList.remove('student-restricted');
        } else {
            board.classList.add('student-restricted-move');
            if (resetBtn) resetBtn.classList.add('student-restricted'); if (trashBtn) trashBtn.classList.add('student-restricted');
        }
        if (perms.draw) { if (drawBtn) drawBtn.classList.remove('student-restricted'); } else { if (drawBtn) drawBtn.classList.add('student-restricted'); if (currentDrawMode === 'draw') setDrawMode(null); }
        if (perms.erase) { if (eraseBtn) eraseBtn.classList.remove('student-restricted'); } else { if (eraseBtn) eraseBtn.classList.add('student-restricted'); if (currentDrawMode === 'erase') setDrawMode(null); }
    } else if (myRole === 'tutor') {
        board.classList.remove('student-restricted-move');
        if (drawBtn) drawBtn.classList.remove('student-restricted'); if (eraseBtn) eraseBtn.classList.remove('student-restricted'); if (resetBtn) resetBtn.classList.remove('student-restricted'); if (trashBtn) trashBtn.classList.remove('student-restricted');
        const permMoveBox = document.getElementById('perm-move'), permDrawBox = document.getElementById('perm-draw'), permEraseBox = document.getElementById('perm-erase');
        if (permMoveBox) permMoveBox.checked = perms.move; if (permDrawBox) permDrawBox.checked = perms.draw; if (permEraseBox) permEraseBox.checked = perms.erase;
    }
}

function emitPermissions() { if (myRole !== 'tutor') return; socket.emit('updatePermissions', { move: document.getElementById('perm-move').checked, draw: document.getElementById('perm-draw').checked, erase: document.getElementById('perm-erase').checked }); }
function attemptJoinFromModal() { const room = document.getElementById('modal-input').value.trim().toLowerCase(); const username = document.getElementById('modal-username').value.trim(); const password = document.getElementById('modal-password').value; if (room) { document.getElementById('room-display').innerText = room; socket.emit('joinRoom', { room: room, username: username, password: password }); } }

function openAdminModal() { requestTabSwitch('admin'); socket.emit('requestAccounts'); }
function showAdminForm() { document.getElementById('admin-form-container').style.display = 'block'; document.getElementById('admin-form-title').innerText = 'Create New Account'; document.getElementById('admin-edit-target').value = ''; const uInput = document.getElementById('admin-username'); uInput.value = ''; uInput.disabled = false; uInput.style.opacity = '1'; document.getElementById('admin-name').value = ''; document.getElementById('admin-password').value = ''; document.getElementById('admin-password').placeholder = "Password"; document.getElementById('admin-rooms').value = ''; }
function hideAdminForm() { document.getElementById('admin-form-container').style.display = 'none'; }
function editAccountInit(uname, name, rooms) { showAdminForm(); document.getElementById('admin-form-title').innerText = 'Edit Account: ' + uname; document.getElementById('admin-edit-target').value = uname; const uInput = document.getElementById('admin-username'); uInput.value = uname; uInput.disabled = true; uInput.style.opacity = '0.5'; document.getElementById('admin-name').value = name; document.getElementById('admin-password').value = ''; document.getElementById('admin-password').placeholder = "Leave blank to keep current password"; document.getElementById('admin-rooms').value = rooms; }

function submitAdminForm() {
    const target = document.getElementById('admin-edit-target').value; const uname = document.getElementById('admin-username').value.trim(); const name = document.getElementById('admin-name').value.trim(); const pass = document.getElementById('admin-password').value; const rooms = document.getElementById('admin-rooms').value.trim();
    if (!uname || !name || !rooms) return alert("Username, Name, and Rooms are required.");
    if (target) { socket.emit('editAccount', { username: target, name: name, password: pass, rooms: rooms }); } else { if (!pass) return alert("Password is required for new accounts."); socket.emit('createAccount', { username: uname, name: name, password: pass, rooms: rooms }); }
}
async function deleteAccountReq(uname) {
    const ok = await showConfirmModal(`Are you sure you want to delete the account for "${uname}"?`, { title: 'Delete Account', confirmText: 'Delete', danger: true });
    if (ok) { socket.emit('deleteAccount', uname); }
}

function requestPasswordChange() {
    if (myRole !== 'tutor') return;
    const currentPw = document.getElementById('current-password').value; const newPw = document.getElementById('new-tutor-password').value;
    if (!currentPw || !newPw) return showToast("Please fill in both password fields.", 'error');
    if (newPw.length < 8) return showToast("Your new password must be at least 8 characters long.", 'error');
    socket.emit('changePassword', { currentPassword: currentPw, newPassword: newPw });
    document.getElementById('current-password').value = ''; document.getElementById('new-tutor-password').value = ''; toggleSettingsMenu();
}

function takeSnapshot() {
    if (myRole !== 'tutor') return; const boardEl = document.getElementById('board');
    document.querySelectorAll('.remote-cursor').forEach(c => c.style.display = 'none');
    html2canvas(boardEl, { backgroundColor: window.getComputedStyle(document.body).backgroundColor, scrollY: -window.scrollY }).then(canvas => {
        const link = document.createElement('a'); link.download = `Blosser_Session_${new Date().toLocaleDateString().replace(/\//g, '-')}.png`; link.href = canvas.toDataURL(); link.click();
        document.querySelectorAll('.remote-cursor').forEach(c => c.style.display = 'block');
    });
}

function emitBackgroundChange(bgType) { if (myRole !== 'tutor') return; drawGraphicOrganizer(bgType, true); }
function drawGraphicOrganizer(type, shouldEmit) {
    currentBackground = type; const bgLayer = document.getElementById('board-bg'); bgLayer.innerHTML = '';
    const select = document.getElementById('bg-select'); if (select && select.value !== type) select.value = type;
    const isDark = document.body.classList.contains('bg-white') ? false : true; const strokeColor = isDark ? 'rgba(255, 255, 255, 0.4)' : 'rgba(0, 0, 0, 0.4)';

    if (type === 'elkonin3') { bgLayer.innerHTML = `<div style="display:flex; justify-content:center; align-items:center; height:100%; padding-bottom: 100px;"><div style="width: 140px; height: 140px; border: 5px solid ${strokeColor}; border-right: none;"></div><div style="width: 140px; height: 140px; border: 5px solid ${strokeColor}; border-right: none;"></div><div style="width: 140px; height: 140px; border: 5px solid ${strokeColor};"></div></div>`; }
    else if (type === 'elkonin4') { bgLayer.innerHTML = `<div style="display:flex; justify-content:center; align-items:center; height:100%; padding-bottom: 100px;"><div style="width: 140px; height: 140px; border: 5px solid ${strokeColor}; border-right: none;"></div><div style="width: 140px; height: 140px; border: 5px solid ${strokeColor}; border-right: none;"></div><div style="width: 140px; height: 140px; border: 5px solid ${strokeColor}; border-right: none;"></div><div style="width: 140px; height: 140px; border: 5px solid ${strokeColor};"></div></div>`; }
    else if (type === 'tchart') { bgLayer.innerHTML = `<div style="position:absolute; top: 180px; left: 10%; width: 80%; height: 80%;"><div style="width: 100%; border-top: 5px solid ${strokeColor};"></div><div style="position:absolute; top: 0; left: 50%; width: 5px; height: 100%; background: ${strokeColor};"></div></div>`; }
    if (shouldEmit && socket) socket.emit('changeBackground', type);
}

function isValidHexColor(value) {
    return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
}

function getReadableTextColor(hex) {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return luminance > 0.6 ? '#111111' : '#ffffff';
}

function toggleCustomTileColorPicker(value) {
    const row = document.getElementById('custom-tile-color-picker-row');
    if (row) row.style.display = value === 'custom' ? 'flex' : 'none';
}

document.addEventListener('DOMContentLoaded', () => {
    const picker = document.getElementById('custom-tile-color-picker');
    const hexLabel = document.getElementById('custom-tile-color-hex');
    if (picker && hexLabel) {
        picker.addEventListener('input', () => {
            hexLabel.textContent = picker.value.toLowerCase();
        });
    }
});

function spawnCustomTile() {
    if (myRole !== 'tutor') return;
    const text = document.getElementById('custom-tile-text').value.trim(); if (!text) return;
    const color = document.getElementById('custom-tile-color').value;
    const customPicker = document.getElementById('custom-tile-color-picker');
    const customColor = (color === 'custom' && customPicker && isValidHexColor(customPicker.value)) ? customPicker.value : null;
    const bRect = board.getBoundingClientRect();
    const tileData = {
        id: 'dup-' + Math.random().toString(36).substr(2, 9),
        text: text,
        type: customColor ? 'custom' : color,
        customColor: customColor,
        isWide: text.length > 3,
        x: board.scrollLeft + (bRect.width / 2) - 25,
        y: board.scrollTop + (bRect.height / 2) - 25,
        zIndex: ++zIndexCounter,
        minStart: parseInt(document.body.getAttribute('data-current-level')) || 4
    };
    createStandardTile(tileData);
    recordUndoAction({ type: 'create', tileData });
    if (socket) socket.emit('createTile', tileData);
    document.getElementById('custom-tile-text').value = ''; toggleSettingsMenu();
}

function saveCurrentLayout() {
    if (myRole !== 'tutor') return; const name = document.getElementById('layout-name').value.trim(); if (!name) return showToast("Enter a layout name first!", 'error');
    const activeTiles = Array.from(document.querySelectorAll('.tile[data-state="active"]')).map(t => ({
        text: t.innerText,
        type: Array.from(t.classList).find(c => ['green', 'red', 'yellow', 'white', 'plus-tile', 'custom'].includes(c)) || 'white',
        customColor: t.getAttribute('data-custom-color') || null,
        isWide: t.classList.contains('wide'),
        x: parseFloat(t.style.left),
        y: parseFloat(t.style.top),
        z: t.style.zIndex,
        minStart: t.getAttribute('data-min-start'),
        isBlind: t.classList.contains('blind')
    }));
    let layouts = safeReadJSON('savedLayouts', {}); layouts[name] = activeTiles; localStorage.setItem('savedLayouts', JSON.stringify(layouts)); syncTutorDataToServer('savedLayouts', layouts);
    refreshLayoutDropdown(); document.getElementById('layout-name').value = ''; showToast(`Layout "${name}" saved!`, 'success');
}

function refreshLayoutDropdown() {
    const select = document.getElementById('layout-select'); if (!select) return; select.innerHTML = ''; let layouts = safeReadJSON('savedLayouts', {});
    for (let name in layouts) { let opt = document.createElement('option'); opt.value = name; opt.innerText = name; select.appendChild(opt); }
}

function loadSelectedLayout() {
    if (myRole !== 'tutor') return; const name = document.getElementById('layout-select').value; if (!name) return;
    let layouts = safeReadJSON('savedLayouts', {}); let tiles = layouts[name]; if (!tiles) return;
    requestResetBoard();
    setTimeout(() => {
        tiles.forEach(t => {
            const tileData = { id: 'dup-' + Math.random().toString(36).substr(2, 9), text: t.text, type: t.type, customColor: t.customColor || null, isWide: t.isWide, x: t.x, y: t.y, zIndex: t.z || ++zIndexCounter, minStart: t.minStart };
            createStandardTile(tileData); if (t.isBlind) document.getElementById(tileData.id).classList.add('blind'); if (socket) socket.emit('createTile', tileData);
        });
    }, 150);
    toggleSettingsMenu();
}

async function deleteSelectedLayout() {
    if (myRole !== 'tutor') return; const name = document.getElementById('layout-select').value; if (!name) return;
    const ok = await showConfirmModal(`Are you sure you want to delete the layout "${name}"?`, { title: 'Delete Layout', confirmText: 'Delete', danger: true });
    if (ok) { let layouts = safeReadJSON('savedLayouts', {}); delete layouts[name]; localStorage.setItem('savedLayouts', JSON.stringify(layouts)); syncTutorDataToServer('savedLayouts', layouts); refreshLayoutDropdown(); showToast(`Layout "${name}" deleted.`, 'info'); }
}

function flashTile(id) {
    const el = document.getElementById(id);
    if (!el) return;
    
    let flashCount = 0;
    if (el.flashInterval) clearInterval(el.flashInterval);
    
    el.flashInterval = setInterval(() => {
        if (flashCount % 2 === 0) {
            el.style.boxShadow = '0 0 20px 5px #ffeb3b';
            el.style.transform = 'scale(1.2)';
            el.style.filter = 'brightness(1.5)';
        } else {
            el.style.boxShadow = '';
            el.style.transform = '';
            el.style.filter = '';
        }
        flashCount++;
        if (flashCount > 10) {
            clearInterval(el.flashInterval);
            el.style.boxShadow = '';
            el.style.transform = '';
            el.style.filter = '';
        }
    }, 250);
}

function attachTileListeners(el) {
    let lastTapTime = 0;
    function handleTileStart(e) {
        if (e.type === 'mousedown') {
            if (e.button === 1 && myRole === 'tutor') {
                e.preventDefault();
                flashTile(el.id);
                if (socket) socket.emit('flashTile', el.id);
                return;
            }
            if (e.button !== 0) return;
        }
        if (myRole === 'student' && !studentPerms.move) return;

        if (e.type === 'touchstart') {
            e.preventDefault(); const now = Date.now();
            if (now - lastTapTime < 300) { playSound(el.getAttribute('data-sound') || el.innerText, true); }
            lastTapTime = now;
        }

        cancelAnimationFrame(animationFrameId);
        currentDragElement = el; isDragging = false;

        const canUseTrash = myRole === 'tutor' || (myRole === 'student' && studentPerms.move);
        if (canUseTrash) document.body.classList.add('is-dragging-tile');

        const rect = el.getBoundingClientRect(); const point = getEventPoint(e);
        dragOffset = { 
            x: (point.x - rect.left) / window.currentBoardScale, 
            y: (point.y - rect.top) / window.currentBoardScale 
        }; 
        lastPos = { x: point.x, y: point.y }; 
        lastTime = Date.now();
        zIndexCounter++; el.style.zIndex = zIndexCounter;
        dragStartSnapshot = {
            id: el.id,
            x: parseFloat(el.style.left) || 0,
            y: parseFloat(el.style.top) || 0,
            z: parseInt(el.style.zIndex, 10) || zIndexCounter
        };

        longPressTimer = setTimeout(() => { if (currentDragElement === el && !isDragging) { duplicateTile(el); currentDragElement = null; document.body.classList.remove('is-dragging-tile'); } }, 500);
    }
    el.addEventListener('mousedown', handleTileStart);
    el.addEventListener('touchstart', handleTileStart, { passive: false });
    el.addEventListener('dblclick', () => { if (myRole === 'student' && !studentPerms.move) return; playSound(el.getAttribute('data-sound') || el.innerText, true); });
    el.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        if (myRole === 'student' && !studentPerms.move) return;
        el.classList.toggle('blind');
        recordUndoAction({ type: 'flip', id: el.id });
        if (socket) socket.emit('flipTile', el.id);
    });
    el.addEventListener('auxclick', (e) => {
        if (e.button === 1) e.preventDefault();
    });
}

function onGlobalMove(e) {
    const point = getEventPoint(e); const bRect = board.getBoundingClientRect();
    const boardX = (point.x - bRect.left) / window.currentBoardScale; 
    const boardY = (point.y - bRect.top) / window.currentBoardScale;
    const now = Date.now();

    // FIX: Throttle the cursor socket emit to 30 FPS to prevent server flooding
    if (now - lastCursorEmit > 30) {
        if (socket && socket.connected) { socket.emit('mouseMove', { x: boardX, y: boardY }); }
        lastCursorEmit = now;
    }

    if (!currentDragElement) return;
    if (e.type === 'touchmove') e.preventDefault();

    isDragging = true;
    if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; }

    const canUseTrash = myRole === 'tutor' || (myRole === 'student' && studentPerms.move);
    if (canUseTrash) {
        const trashRect = document.getElementById('trash-can').getBoundingClientRect(); const tRect = currentDragElement.getBoundingClientRect();
        const isOverlapping = !(tRect.right < trashRect.left || tRect.left > trashRect.right || tRect.bottom < trashRect.top || tRect.top > trashRect.bottom);
        if (isOverlapping) document.body.classList.add('trash-hover'); else document.body.classList.remove('trash-hover');
    }

    const dt = now - lastTime;
    if (dt > 0) { 
        velocity.x = ((point.x - lastPos.x) / window.currentBoardScale) / (dt / 16); 
        velocity.y = ((point.y - lastPos.y) / window.currentBoardScale) / (dt / 16); 
    }
    lastPos = { x: point.x, y: point.y }; lastTime = now;

    const refEl = currentDragElement.closest('.custom-board-tiles-layer') || board;
    const refRect = refEl.getBoundingClientRect();
    let x = ((point.x - refRect.left) / window.currentBoardScale) - dragOffset.x;
    let y = ((point.y - refRect.top) / window.currentBoardScale) - dragOffset.y;
    if (typeof window.isCustomBoardSnapEnabled === 'function' && window.isCustomBoardSnapEnabled(currentDragElement)) {
        x = Math.round(x / 20) * 20;
        y = Math.round(y / 20) * 20;
    }
    y = Math.max(0, y);

    // Always update locally immediately for smooth visuals
    updateTilePosition(currentDragElement, x, y, zIndexCounter);

    // FIX: Throttle tile movement socket emits to ~30 FPS
    if (now - lastMoveEmit > 30) {
        socket.emit('moveTile', { id: currentDragElement.id, x, y, z: zIndexCounter });
        lastMoveEmit = now;
    }
}

function onGlobalEnd(e) {
    if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; }
    if (currentDragElement) {
        const trashRect = document.getElementById('trash-can').getBoundingClientRect(); const tRect = currentDragElement.getBoundingClientRect();
        const isOverlapping = !(tRect.right < trashRect.left || tRect.left > trashRect.right || tRect.bottom < trashRect.top || tRect.top > trashRect.bottom);
        document.body.classList.remove('is-dragging-tile', 'trash-hover');

        const canUseTrash = myRole === 'tutor' || (myRole === 'student' && studentPerms.move);
        if (canUseTrash && isOverlapping) { handleToss(currentDragElement); currentDragElement = null; isDragging = false; return; }

        const gridSnapOn = typeof window.isCustomBoardSnapEnabled === 'function' && window.isCustomBoardSnapEnabled(currentDragElement);
        let snapped = gridSnapOn;
        if (!gridSnapOn) {
            const myRect = currentDragElement.getBoundingClientRect();
            const activeTiles = document.querySelectorAll('.tile[data-state="active"]');
            for (let target of activeTiles) {
                if (target === currentDragElement) continue;
                const targetRect = target.getBoundingClientRect();
                
                // Snap Right
                if (Math.abs(myRect.left - targetRect.right) < 25 && Math.abs(myRect.top - targetRect.top) < 25) {
                    let newX = parseFloat(target.style.left) + target.offsetWidth + 2; let newY = parseFloat(target.style.top);
                    updateTilePosition(currentDragElement, newX, newY, zIndexCounter);
                    socket.emit('moveTile', { id: currentDragElement.id, x: newX, y: newY, z: zIndexCounter });
                    snapped = true; break;
                }
                // Snap Left
                else if (Math.abs(myRect.right - targetRect.left) < 25 && Math.abs(myRect.top - targetRect.top) < 25) {
                    let newX = parseFloat(target.style.left) - currentDragElement.offsetWidth - 2; let newY = parseFloat(target.style.top);
                    updateTilePosition(currentDragElement, newX, newY, zIndexCounter);
                    socket.emit('moveTile', { id: currentDragElement.id, x: newX, y: newY, z: zIndexCounter });
                    snapped = true; break;
                }
                // Snap Bottom
                else if (Math.abs(myRect.top - targetRect.bottom) < 25 && Math.abs(myRect.left - targetRect.left) < 25) {
                    let newX = parseFloat(target.style.left); let newY = parseFloat(target.style.top) + target.offsetHeight + 2;
                    updateTilePosition(currentDragElement, newX, newY, zIndexCounter);
                    socket.emit('moveTile', { id: currentDragElement.id, x: newX, y: newY, z: zIndexCounter });
                    snapped = true; break;
                }
                // Snap Top
                else if (Math.abs(myRect.bottom - targetRect.top) < 25 && Math.abs(myRect.left - targetRect.left) < 25) {
                    let newX = parseFloat(target.style.left); let newY = parseFloat(target.style.top) - currentDragElement.offsetHeight - 2;
                    updateTilePosition(currentDragElement, newX, newY, zIndexCounter);
                    socket.emit('moveTile', { id: currentDragElement.id, x: newX, y: newY, z: zIndexCounter });
                    snapped = true; break;
                }
            }
        }

        // Record undo move if tile moved noticeably
        if (dragStartSnapshot && dragStartSnapshot.id === currentDragElement.id) {
            const finalX = parseFloat(currentDragElement.style.left) || 0;
            const finalY = parseFloat(currentDragElement.style.top) || 0;
            if (Math.abs(finalX - dragStartSnapshot.x) > 2 || Math.abs(finalY - dragStartSnapshot.y) > 2) {
                recordUndoAction({
                    type: 'move',
                    id: currentDragElement.id,
                    fromX: dragStartSnapshot.x,
                    fromY: dragStartSnapshot.y,
                    fromZ: dragStartSnapshot.z,
                    toX: finalX,
                    toY: finalY,
                    toZ: zIndexCounter
                });
            }
            dragStartSnapshot = null;
        }
        // FIX: Ensure the final position is always broadcasted exactly, even if packets drop
        if (!snapped) {
            startInertia(currentDragElement);
        } else {
            socket.emit('moveTile', { id: currentDragElement.id, x: parseFloat(currentDragElement.style.left), y: parseFloat(currentDragElement.style.top), z: zIndexCounter });
        }
    }
    currentDragElement = null; isDragging = false;
}

function startInertia(el) {
    if (Math.abs(velocity.x) < stopThreshold && Math.abs(velocity.y) < stopThreshold) {
        socket.emit('moveTile', { id: el.id, x: parseFloat(el.style.left), y: parseFloat(el.style.top), z: el.style.zIndex }); return;
    }

    let lastInertiaEmit = 0;
    function step(timestamp) {
        if (currentDragElement === el) return;
        velocity.x *= friction; velocity.y *= friction;
        let nextX = parseFloat(el.style.left) + velocity.x; let nextY = parseFloat(el.style.top) + velocity.y;
        const rect = el.getBoundingClientRect();
        if (nextX < 0) { nextX = 0; velocity.x = 0; } if (nextY < 0) { nextY = 0; velocity.y = 0; }
        if (nextY > board.scrollHeight - rect.height) { nextY = board.scrollHeight - rect.height; velocity.y = 0; }
        if (nextX > board.clientWidth - rect.width) { handleToss(el); return; }

        updateTilePosition(el, nextX, nextY, el.style.zIndex);

        // FIX: Throttle inertia socket emits so they don't break the server
        if (timestamp - lastInertiaEmit > 35) {
            socket.emit('moveTile', { id: el.id, x: nextX, y: nextY, z: el.style.zIndex });
            lastInertiaEmit = timestamp;
        }

        if (Math.abs(velocity.x) > stopThreshold || Math.abs(velocity.y) > stopThreshold) {
            animationFrameId = requestAnimationFrame(step);
        } else {
            // Emits final resting place
            socket.emit('moveTile', { id: el.id, x: nextX, y: nextY, z: el.style.zIndex });
        }
    }
    animationFrameId = requestAnimationFrame(step);
}

function duplicateTile(original) {
    const rect = original.getBoundingClientRect();
    const parentLayer = original.closest('.custom-board-tiles-layer');
    const containerId = parentLayer ? parentLayer.id : 'active-tiles-layer';
    const refEl = parentLayer || board;
    const refRect = refEl.getBoundingClientRect();
    const nextX = ((rect.left - refRect.left) / window.currentBoardScale) + (rect.width / window.currentBoardScale) + 12;
    const nextY = (rect.top - refRect.top) / window.currentBoardScale;
    const inheritLevel = original.getAttribute('data-min-start') || 4;
    const tileData = {
        id: 'dup-' + Math.random().toString(36).substr(2, 9),
        text: original.innerText,
        type: Array.from(original.classList).find(c => ['green', 'red', 'yellow', 'white', 'plus-tile', 'custom'].includes(c)) || 'white',
        customColor: original.getAttribute('data-custom-color') || null,
        isWide: original.classList.contains('wide'),
        x: nextX,
        y: nextY,
        zIndex: ++zIndexCounter,
        minStart: inheritLevel,
        containerId
    };
    createStandardTile(tileData);
    recordUndoAction({ type: 'create', tileData });
    if (socket) socket.emit('createTile', tileData);
}

function handleToss(el) {
    // In Custom Board Edit Mode, tossing deletes the tile permanently so tutors can remove single tiles
    if (typeof window.isCustomBoardEditModeActive === 'function' && window.isCustomBoardEditModeActive(el)) {
        const snapshot = {
            id: el.id,
            text: el.innerText,
            type: Array.from(el.classList).find(c => ['green', 'red', 'yellow', 'white', 'plus-tile', 'custom'].includes(c)) || 'white',
            customColor: el.getAttribute('data-custom-color') || null,
            isWide: el.classList.contains('wide'),
            isBlind: el.classList.contains('blind'),
            x: parseFloat(el.style.left) || 0,
            y: parseFloat(el.style.top) || 0,
            zIndex: parseInt(el.style.zIndex, 10) || zIndexCounter,
            minStart: parseInt(el.getAttribute('data-min-start'), 10) || 1,
            containerId: el.closest('.custom-board-tiles-layer')?.id || 'active-tiles-layer'
        };
        recordUndoAction({ type: 'delete', tileData: snapshot });
        el.remove();
        if (socket) socket.emit('deleteTile', el.id);
        return;
    }
    // Outside Edit Mode, saved preset tiles return to their home position instead of deleting
    if (el.hasAttribute('data-home-x') && el.hasAttribute('data-home-y')) {
        const homeX = parseFloat(el.getAttribute('data-home-x'));
        const homeY = parseFloat(el.getAttribute('data-home-y'));
        const homeZ = parseInt(el.getAttribute('data-home-z'), 10) || zIndexCounter;
        el.style.left = homeX + 'px';
        el.style.top = homeY + 'px';
        el.style.zIndex = homeZ;
        el.classList.remove('blind');
        if (socket) socket.emit('moveTile', { id: el.id, x: homeX, y: homeY, z: homeZ });
        return;
    }
    if (el.id.startsWith('dup-')) {
        el.remove();
        if (socket) socket.emit('deleteTile', el.id);
    } else {
        restoreTileToGrid(el);
        if (socket) socket.emit('resetSingleTile', el.id);
    }
}
function updateTilePosition(el, x, y, z) { if (el.getAttribute('data-state') !== 'active') liftTileFromGrid(el); el.style.left = x + 'px'; el.style.top = y + 'px'; el.style.zIndex = z; }
function liftTileFromGrid(el) {
    const rect = el.getBoundingClientRect(); const boardRect = board.getBoundingClientRect(); const placeholder = document.createElement('div'); placeholder.className = 'tile-placeholder' + (el.classList.contains('wide') ? ' wide' : '');
    if (el.style.gridArea) { placeholder.style.gridArea = el.style.gridArea; }
    if (el.parentNode) el.parentNode.insertBefore(placeholder, el); el._placeholder = placeholder; el.style.position = 'absolute'; el.style.left = ((rect.left - boardRect.left) / window.currentBoardScale) + 'px'; el.style.top = ((rect.top - boardRect.top) / window.currentBoardScale) + 'px'; el.setAttribute('data-state', 'active'); document.getElementById('active-tiles-layer').appendChild(el);
}
function restoreTileToGrid(el) {
    if (el._placeholder && el._placeholder.parentNode) { el.style.position = ''; el.style.left = ''; el.style.top = ''; el.setAttribute('data-state', 'idle'); el._placeholder.parentNode.replaceChild(el, el._placeholder); el._placeholder = null; }
}

function playSound(key, shouldEmit) {
    if (!audioMuted && audioVolume > 0) {
        const cleanKey = key.trim().toLowerCase();
        const src = `/audio/${cleanKey}.mp3`;
        let audio = audioCache.get(src);
        if (!audio) {
            audio = new Audio(src);
            audioCache.set(src, audio);
        } else {
            audio.currentTime = 0;
        }
        audio.volume = audioVolume;
        audio.play().catch(() => { });
    }
    if (shouldEmit && socket) socket.emit('playSound', { key: key.trim().toLowerCase() });
}

function setupCanvas() {
    canvas = document.getElementById('drawing-layer'); ctx = canvas.getContext('2d');
    function handleDrawStart(e) {
        if (!currentDrawMode) return;
        if (myRole === 'student') { if (currentDrawMode === 'draw' && !studentPerms.draw) return; if (currentDrawMode === 'erase' && !studentPerms.erase) return; }
        if (e.type === 'touchstart') e.preventDefault();
        isDrawing = true; lastDrawPos = getCoords(e);
        currentStrokeSegments = [];
    }
    function handleDrawMove(e) {
        if (!isDrawing || !currentDrawMode) return;
        if (e.type === 'touchmove') e.preventDefault();
        const now = Date.now();
        if (now - lastDrawEmit < 16) return;
        lastDrawEmit = now;
        const tabKey = (typeof currentTab === 'string' && /^(main|custom[1-3])$/.test(currentTab)) ? currentTab : 'main';
        if (!drawingsByTab[tabKey]) drawingsByTab[tabKey] = [];
        const curr = getCoords(e);
        const data = { x0: lastDrawPos.x, y0: lastDrawPos.y, x1: curr.x, y1: curr.y, mode: currentDrawMode, width: currentLineWidth, color: currentPenColor, tabId: tabKey };
        renderLine(data);
        drawingsByTab[tabKey].push(data);
        currentStrokeSegments.push(data);
        if (drawingsByTab[tabKey].length > MAX_DRAWINGS) drawingsByTab[tabKey].shift();
        if (socket) socket.emit('drawPath', data);
        lastDrawPos = curr;
    }
    function handleDrawEnd() {
        if (isDrawing && currentStrokeSegments.length > 0) {
            const tabKey = (typeof currentTab === 'string' && /^(main|custom[1-3])$/.test(currentTab)) ? currentTab : 'main';
            recordUndoAction({ type: 'draw', tabId: tabKey, count: currentStrokeSegments.length, segments: currentStrokeSegments });
            currentStrokeSegments = [];
        }
        isDrawing = false;
    }
    canvas.addEventListener('mousedown', handleDrawStart); canvas.addEventListener('touchstart', handleDrawStart, { passive: false });
    canvas.addEventListener('mousemove', handleDrawMove); canvas.addEventListener('touchmove', handleDrawMove, { passive: false });
    window.addEventListener('mouseup', handleDrawEnd); window.addEventListener('touchend', handleDrawEnd); window.addEventListener('touchcancel', handleDrawEnd);
}

function getCoords(e) { const r = canvas.getBoundingClientRect(); const point = getEventPoint(e); const scaleX = canvas.width / r.width; const scaleY = canvas.height / r.height; return { x: (point.x - r.left) * scaleX, y: (point.y - r.top) * scaleY }; }

function renderLine(d) {
    if (!ctx) return;
    ctx.beginPath();
    ctx.moveTo(d.x0, d.y0);
    ctx.lineTo(d.x1, d.y1);
    ctx.lineCap = 'round';
    if (d.mode === 'erase') {
        ctx.globalCompositeOperation = 'destination-out';
        ctx.lineWidth = 20;
    } else {
        ctx.globalCompositeOperation = 'source-over';
        ctx.lineWidth = d.width;
        if (d.color && d.color !== 'auto' && /^#[0-9a-f]{6}$/i.test(d.color)) {
            ctx.strokeStyle = d.color;
        } else {
            ctx.strokeStyle = document.body.classList.contains('bg-white') ? '#000' : '#fff';
        }
    }
    ctx.stroke();
}

function requestResetBoard() {
    if (myRole === 'student' && !studentPerms.move) return;
    if (typeof currentTab === 'string' && currentTab.startsWith('custom')) {
        const slot = parseInt(currentTab.replace('custom', ''), 10);
        if (typeof window.resetCustomBoard === 'function' && (slot === 1 || slot === 2 || slot === 3)) {
            window.resetCustomBoard(slot);
            return;
        }
    }
    performLocalReset();
    if (socket) { socket.emit('resetBoard'); if (myRole === 'tutor') socket.emit('changeBackground', 'none'); }
}
function performLocalReset() {
    // 1. Handle active/duplicated tiles on the main board only (preserve custom board tabs)
    document.querySelectorAll('#active-tiles-layer .tile[data-state="active"]').forEach(tile => {
        if (tile.id.startsWith('dup-')) tile.remove();
        else restoreTileToGrid(tile);
    });

    // Find all main board tiles and strip away hidden/blind status modifications
    document.querySelectorAll('#initial-layout .tile, #active-tiles-layer .tile').forEach(tile => {
        tile.classList.remove('blind');
        tile.style.display = '';
        tile.style.visibility = '';
    });

    if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    localDrawings = [];
    drawGraphicOrganizer('none', false);
}
function toggleSettingsMenu() { requestTabSwitch(lastPublicTab || 'main'); }
function restoreSettings() { changeFont(localStorage.getItem('userFont') || 'font-opendyslexic'); changeTheme(localStorage.getItem('userTheme') || 'bg-black'); setPenColor(localStorage.getItem('penColor') || 'auto'); const savedLevel = localStorage.getItem('startLevel'); if (savedLevel) applyStartLevel(savedLevel); }
function changeTheme(c) { document.body.classList.remove('bg-black', 'bg-white', 'bg-purple', 'bg-dark-blue'); document.body.classList.add(c); localStorage.setItem('userTheme', c); const themeSelect = document.getElementById('theme-select'); if (themeSelect) themeSelect.value = c; drawGraphicOrganizer(currentBackground, false); }
function changeStartLevel(l) { if (myRole !== 'tutor') return; applyStartLevel(l); if (socket) socket.emit('changeStartLevel', l); }
function applyStartLevel(l) { const level = parseInt(l); document.body.setAttribute('data-current-level', level); localStorage.setItem('startLevel', level); document.querySelectorAll('.tool-btn[id^="btn-start-"]').forEach(btn => btn.classList.toggle('active', btn.id === `btn-start-${level}`)); }
function changeFont(f) { document.body.classList.remove('font-opendyslexic', 'font-poppins', 'font-comic', 'font-serif'); document.body.classList.add(f); localStorage.setItem('userFont', f); }
function setDrawMode(m) {
    currentDrawMode = (currentDrawMode === m) ? null : m; document.body.classList.toggle('drawing-mode-active', !!currentDrawMode);
    const d = document.getElementById('btn-draw'), e = document.getElementById('btn-erase');
    if (d) d.classList.toggle('active', currentDrawMode === 'draw'); if (e) e.classList.toggle('active', currentDrawMode === 'erase');
    if (canvas) {
        canvas.style.position = 'absolute';
        canvas.style.top = '0';
        canvas.style.left = '0';
        canvas.style.zIndex = '999999';
        canvas.style.pointerEvents = currentDrawMode ? 'auto' : 'none';
    }
}
function updatePenSize(s) { currentLineWidth = s; document.querySelectorAll('.size-btn').forEach(btn => btn.classList.toggle('selected-size', btn.id === `size-${s}`)); }
function exitRoom() { window.location.href = '/'; }
function copyRoomLink() { const room = document.getElementById('room-display').innerText; if (room && room !== '...') { const link = window.location.origin + '/?room=' + encodeURIComponent(room) + '&student=true'; copyTextSafe(link, 'Student auto-join link copied!'); } else { showToast('Please join a room first!', 'error'); } }
function attemptJoinFromUrl() { const urlParams = new URLSearchParams(window.location.search); const room = urlParams.get('room'); const isStudent = urlParams.get('student'); if (room) { document.getElementById('modal-input').value = room; if (isStudent === 'true') { document.getElementById('room-display').innerText = room; socket.emit('joinRoom', { room: room.toLowerCase(), username: '', password: '' }); } } }
function createStandardTile(d) {
    const el = document.createElement('div');
    const tileType = d.type || 'white';
    el.className = `tile ${tileType} ${d.isWide ? 'wide' : ''}`;
    if (tileType === 'custom' && isValidHexColor(d.customColor)) {
        el.style.backgroundColor = d.customColor;
        el.style.color = getReadableTextColor(d.customColor);
        el.setAttribute('data-custom-color', d.customColor);
    }
    el.innerText = d.text;
    el.id = d.id;
    el.style.position = 'absolute';
    el.style.left = d.x + 'px';
    el.style.top = d.y + 'px';
    el.style.zIndex = d.zIndex;
    el.setAttribute('data-state', 'active');
    let level = d.minStart;
    if (!level) { if (['a', 'e', 'i', 'o', 'u'].includes(d.text.trim())) level = 1; else level = 4; }
    el.setAttribute('data-min-start', level);
    const targetContainer = (d.containerId && document.getElementById(d.containerId)) || document.getElementById('active-tiles-layer');
    if (targetContainer) targetContainer.appendChild(el);
    attachTileListeners(el);
}
function clearLocalDrawings() {
    if (myRole !== 'tutor') return;
    const tabKey = (typeof currentTab === 'string' && /^(main|custom[1-3])$/.test(currentTab)) ? currentTab : 'main';
    const prev = drawingsByTab[tabKey] ? [...drawingsByTab[tabKey]] : [];
    if (prev.length > 0) {
        recordUndoAction({ type: 'clear', tabId: tabKey, segments: prev });
    }
    drawingsByTab[tabKey] = [];
    if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (socket) socket.emit('clearDrawings', tabKey);
}
function resizeBoard() {
    const virtualWidth = 1920;
    const virtualHeight = 1035;
    
    document.documentElement.style.setProperty('--board-width', virtualWidth + 'px');
    document.documentElement.style.setProperty('--board-height', virtualHeight + 'px');
    
    const availableWidth = window.innerWidth;
    const availableHeight = window.innerHeight - 85; // Leave room for top toolbar
    
    const scaleX = availableWidth / virtualWidth;
    const scaleY = availableHeight / virtualHeight;
    let scale = Math.min(scaleX, scaleY);
    
    // Enforce a minimum scale so tiles fit on narrower laptops/tablets without clipping
    scale = Math.max(0.45, scale);
    window.currentBoardScale = scale;
    
    const scaledWidth = virtualWidth * scale;
    const scaledHeight = virtualHeight * scale;
    
    // Ensure the board aligns to the top-left if it overflows the screen
    const offsetX = Math.max(0, (availableWidth - scaledWidth) / 2);
    const offsetY = Math.max(85, (availableHeight - scaledHeight) / 2 + 85);
    
    if (board) {
        board.style.transformOrigin = 'top left';
        board.style.transform = `scale(${scale})`;
        board.style.left = `${offsetX}px`;
        board.style.top = `${offsetY}px`;
        
        // Adjust layout bounding box to match the scaled visual size
        board.style.marginRight = `-${virtualWidth * (1 - scale)}px`;
        board.style.marginBottom = `-${virtualHeight * (1 - scale)}px`;
    }
    
    const modalScaleX = availableWidth / 800; 
    const modalScaleY = availableHeight / 650; 
    const modalScale = Math.min(1, modalScaleX, modalScaleY); 
    document.documentElement.style.setProperty('--modal-scale', modalScale);
    
    if (canvas) {
        canvas.width = virtualWidth;
        canvas.height = virtualHeight;
        
        canvas.style.width = virtualWidth + "px";
        canvas.style.height = virtualHeight + "px";
        canvas.style.position = "absolute";
        canvas.style.top = "0";
        canvas.style.left = "0";
        
        if (ctx) {
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            localDrawings.forEach(d => renderLine(d));
        }
    }
}
window.addEventListener('resize', resizeBoard);

    // --- TABS LOGIC & DRAG-TO-REORDER ---
    let currentTab = 'main';
    let lastPublicTab = 'main';
    let draggedTabBtn = null;

    function applySavedTabOrder() {
        const tabsBar = document.getElementById('tabs-bar');
        if (!tabsBar) return;
        const order = safeReadJSON('tabOrder', []);
        if (!Array.isArray(order) || order.length === 0) return;

        order.forEach(tabId => {
            const btn = document.getElementById(tabId);
            if (btn && btn.parentElement === tabsBar) {
                tabsBar.appendChild(btn);
            }
        });
    }

    function saveTabOrder() {
        const tabsBar = document.getElementById('tabs-bar');
        if (!tabsBar) return;
        const order = Array.from(tabsBar.querySelectorAll('.tab-btn'))
            .map(b => b.id)
            .filter(Boolean);
        localStorage.setItem('tabOrder', JSON.stringify(order));
        syncTutorDataToServer('tabOrder', order);
    }

    let isReorderingTabs = false;

    function makeTabDraggable(btn) {
        if (!btn || btn.dataset.dragReady === 'true') return;
        btn.dataset.dragReady = 'true';
        btn.setAttribute('draggable', 'true');

        btn.addEventListener('dragstart', (e) => {
            draggedTabBtn = btn;
            btn.classList.add('tab-dragging');
            if (e.dataTransfer) {
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', btn.id);
            }
        });

        btn.addEventListener('dragover', (e) => {
            if (!draggedTabBtn || draggedTabBtn === btn) return;
            e.preventDefault();
            if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
            btn.classList.add('tab-drag-over');
        });

        btn.addEventListener('dragleave', () => {
            btn.classList.remove('tab-drag-over');
        });

        btn.addEventListener('drop', (e) => {
            e.preventDefault();
            e.stopPropagation();
            btn.classList.remove('tab-drag-over');
            if (!draggedTabBtn || draggedTabBtn === btn) return;
            const tabsBar = btn.parentElement;
            if (!tabsBar) return;

            isReorderingTabs = true;
            const rect = btn.getBoundingClientRect();
            const insertAfter = e.clientX > rect.left + rect.width / 2;
            if (insertAfter) {
                tabsBar.insertBefore(draggedTabBtn, btn.nextSibling);
            } else {
                tabsBar.insertBefore(draggedTabBtn, btn);
            }
            saveTabOrder();
            setTimeout(() => { isReorderingTabs = false; }, 0);
        });

        btn.addEventListener('dragend', () => {
            btn.classList.remove('tab-dragging');
            document.querySelectorAll('.tab-btn.tab-drag-over').forEach(b => b.classList.remove('tab-drag-over'));
            draggedTabBtn = null;
            saveTabOrder();
        });
    }

    function initDraggableTabs() {
        const tabsBar = document.getElementById('tabs-bar');
        if (!tabsBar) return;
        tabsBar.querySelectorAll('.tab-btn').forEach(makeTabDraggable);
        applySavedTabOrder();

        // Allow dropping in empty space at the end/gaps of the tab bar
        tabsBar.addEventListener('dragover', (e) => {
            if (!draggedTabBtn) return;
            e.preventDefault();
            if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        });

        tabsBar.addEventListener('drop', (e) => {
            if (!draggedTabBtn) return;
            if (e.target !== tabsBar) return;
            e.preventDefault();
            isReorderingTabs = true;
            tabsBar.appendChild(draggedTabBtn);
            saveTabOrder();
            setTimeout(() => { isReorderingTabs = false; }, 0);
        });

        const observer = new MutationObserver((mutations) => {
            if (isReorderingTabs) return;
            let added = false;
            mutations.forEach(m => {
                m.addedNodes.forEach(node => {
                    if (node.nodeType === 1 && node.classList && node.classList.contains('tab-btn')) {
                        if (node.dataset.dragReady !== 'true') {
                            makeTabDraggable(node);
                            added = true;
                        }
                    }
                });
            });
            if (added) {
                observer.disconnect();
                applySavedTabOrder();
                observer.observe(tabsBar, { childList: true });
            }
        });
        observer.observe(tabsBar, { childList: true });
    }

    document.addEventListener('DOMContentLoaded', initDraggableTabs);

    function requestTabSwitch(tabId) {
        if (myRole !== 'tutor') return;
        if (currentTab === tabId) {
            if (tabId === 'settings') {
                requestTabSwitch(lastPublicTab || 'main');
            }
            return;
        }
        
        applyTabSwitch(tabId);
        
        if (tabId !== 'settings' && tabId !== 'admin') {
            lastPublicTab = tabId;
            if (socket) socket.emit('switchTab', tabId);
        }
    }

    function applyTabSwitch(tabId) {
        currentTab = tabId;
        document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
        const btn = document.getElementById(`tab-${tabId}`);
        if (btn) btn.classList.add('active');

        const mainElements = ['initial-layout', 'active-tiles-layer', 'drawing-layer'];
        const customTabs = {
            'c4': 'c4-active-board',
            'climber': 'climber-active-board',
            'ttt': 'ttt-tab-content',
            'flashcard': 'flashcard-tab-content',
            'custom1': 'custom-board-1',
            'custom2': 'custom-board-2',
            'custom3': 'custom-board-3',
            'settings': 'settings-menu',
            'admin': 'admin-modal'
        };

        // If 'admin' tab is selected, make sure its button is visible in the tabs bar
        if (tabId === 'admin') {
            const adminBtn = document.getElementById('tab-admin');
            if (adminBtn) adminBtn.style.display = 'inline-block';
        }
        
        // Hide all custom tabs
        Object.values(customTabs).forEach(id => {
            const el = document.getElementById(id);
            if (el) el.style.display = 'none';
        });

        if (tabId === 'main') {
            mainElements.forEach(id => {
                const el = document.getElementById(id);
                if (el) el.style.display = '';
            });
            redrawActiveTabCanvas();
        } else {
            mainElements.forEach(id => {
                const el = document.getElementById(id);
                if (el) el.style.display = 'none';
            });
            
            const targetId = customTabs[tabId];
            if (targetId) {
                const el = document.getElementById(targetId);
                if (el) {
                    el.style.display = (targetId === 'settings-menu') ? 'block' : 'flex';
                }
            }

            // Show shared drawing canvas over custom board tabs too
            if (/^custom[1-3]$/.test(tabId)) {
                const drawLayer = document.getElementById('drawing-layer');
                if (drawLayer) drawLayer.style.display = '';
                redrawActiveTabCanvas();
            }
        }
    }

    // --- 4 IN A ROW GAME ENGINE MODULE ---
    let currentC4Turn = 1; // 1 = Red, 2 = Yellow
    let isC4Dragging = false;
    let isC4GameOver = false;
    let c4ActiveMatrix = null;
    let c4ActiveWords = [];
    let studentC4Role = 'both';
    let isC4PendingApproval = false;
    let pendingC4Move = null;
    let c4Player1Color = '#e53935';
    let c4Player2Color = '#ffb300';

    function ensureC4TabExists() {
        if (!document.getElementById('tab-c4')) {
            const tabsBar = document.getElementById('tabs-bar');
            if (tabsBar) {
                const tabBtn = document.createElement('button');
                tabBtn.id = 'tab-c4';
                tabBtn.className = 'tab-btn';
                tabBtn.innerText = '4 in a Row';
                tabBtn.onclick = () => requestTabSwitch('c4');
                tabsBar.appendChild(tabBtn);
            }
        }
    }

    window.toggleGameSelectionMenu = function() {
        if (myRole !== 'tutor') return;
        const modal = document.getElementById('game-selection-modal');
        if (modal) modal.style.display = modal.style.display === 'none' ? 'flex' : 'none';
        
        // Hide other modals just in case
        const configModal = document.getElementById('games-menu-modal');
        if (configModal) configModal.style.display = 'none';
        const climberModal = document.getElementById('climber-menu-modal');
        if (climberModal) climberModal.style.display = 'none';
        const tttModal = document.getElementById('ttt-menu-modal');
        if (tttModal) tttModal.style.display = 'none';
        const flashcardModal = document.getElementById('flashcard-menu-modal');
        if (flashcardModal) flashcardModal.style.display = 'none';
        const settingsModal = document.getElementById('settings-menu');
        if (settingsModal) settingsModal.style.display = 'none';
    };

    window.openGameSelectionHub = function() {
        const configModal = document.getElementById('games-menu-modal');
        if (configModal) configModal.style.display = 'none';
        const climberModal = document.getElementById('climber-menu-modal');
        if (climberModal) climberModal.style.display = 'none';
        const tttModal = document.getElementById('ttt-menu-modal');
        if (tttModal) tttModal.style.display = 'none';
        const flashcardModal = document.getElementById('flashcard-menu-modal');
        if (flashcardModal) flashcardModal.style.display = 'none';
        
        const hubModal = document.getElementById('game-selection-modal');
        if (hubModal) hubModal.style.display = 'flex';
    };

    window.openGameConfig = function(gameId) {
        if (gameId === 'c4') {
            const hubModal = document.getElementById('game-selection-modal');
            if (hubModal) hubModal.style.display = 'none';
            
            const configModal = document.getElementById('games-menu-modal');
            if (configModal) configModal.style.display = 'flex';
        } else if (gameId === 'climber') {
            const hubModal = document.getElementById('game-selection-modal');
            if (hubModal) hubModal.style.display = 'none';
            
            const configModal = document.getElementById('climber-menu-modal');
            if (configModal) configModal.style.display = 'flex';
        } else if (gameId === 'ttt') {
            const hubModal = document.getElementById('game-selection-modal');
            if (hubModal) hubModal.style.display = 'none';
            
            const configModal = document.getElementById('ttt-menu-modal');
            if (configModal) configModal.style.display = 'flex';
        } else if (gameId === 'flashcard') {
            const hubModal = document.getElementById('game-selection-modal');
            if (hubModal) hubModal.style.display = 'none';
            
            const configModal = document.getElementById('flashcard-menu-modal');
            if (configModal) configModal.style.display = 'flex';
        }
    };

    function toggleGamesMenu() {
        if (myRole !== 'tutor') return;
        const modal = document.getElementById('games-menu-modal');
        if (modal.style.display !== 'flex') {
            refreshGameCustomLists();
            modal.style.display = 'flex';
        } else {
            modal.style.display = 'none';
        }
    }

    function refreshGameCustomLists() {
        const select = document.getElementById('game-custom-list-select');
        if (!select) return;
        select.innerHTML = '';
        const saved = safeReadJSON('c4SavedLists', {});
        for (let name in saved) {
            const opt = document.createElement('option');
            opt.value = name;
            opt.innerText = name;
            select.appendChild(opt);
        }
        
        // Also support the legacy single custom list
        const legacy = localStorage.getItem('c4CustomWords');
        if (legacy && !saved['Legacy Custom']) {
            saved['Legacy Custom'] = legacy;
            localStorage.setItem('c4SavedLists', JSON.stringify(saved));
            const opt = document.createElement('option');
            opt.value = 'Legacy Custom';
            opt.innerText = 'Legacy Custom';
            select.appendChild(opt);
        }
    }

    function saveGameCustomList() {
        const text = document.getElementById('game-custom-words').value.trim();
        const name = document.getElementById('game-custom-list-name').value.trim();
        if (!text) return showToast("Please type some words first.", 'error');
        if (!name) return showToast("Please provide a name for the list.", 'error');
        
        const saved = safeReadJSON('c4SavedLists', {});
        saved[name] = text;
        localStorage.setItem('c4SavedLists', JSON.stringify(saved));
        syncTutorDataToServer('c4SavedLists', saved);
        showToast(`Saved list "${name}" in browser cache!`, 'success');
        refreshGameCustomLists();
        document.getElementById('game-custom-list-name').value = '';
    }

    function loadGameCustomList() {
        const name = document.getElementById('game-custom-list-select').value;
        if (!name) return showToast("No list selected.", 'error');
        const saved = safeReadJSON('c4SavedLists', {});
        if (saved[name]) {
            document.getElementById('game-custom-words').value = saved[name];
        }
    }

    async function deleteGameCustomList() {
        const name = document.getElementById('game-custom-list-select').value;
        if (!name) return showToast("No list selected.", 'error');
        const ok = await showConfirmModal(`Are you sure you want to delete "${name}"?`, { title: 'Delete Word List', confirmText: 'Delete', danger: true });
        if (!ok) return;
        const saved = safeReadJSON('c4SavedLists', {});
        delete saved[name];
        localStorage.setItem('c4SavedLists', JSON.stringify(saved));
        syncTutorDataToServer('c4SavedLists', saved);
        refreshGameCustomLists();
        document.getElementById('game-custom-words').value = '';
    }

    function populateWordListCheckboxes() {
        const listNames = Object.keys(PresetWordLists);
        const containers = ['game-list-checkboxes', 'climber-list-checkboxes', 'ttt-list-checkboxes', 'flashcard-list-checkboxes'];
        
        containers.forEach(containerId => {
            const container = document.getElementById(containerId);
            if (!container) return;
            
            container.innerHTML = '';
            listNames.forEach(name => {
                let displayName = name;
                if (name === 'preBootCamp') displayName = 'Pre BootCamp';
                else if (name.startsWith('BootCamp')) displayName = name.replace('BootCamp', 'BootCamp ');
                else if (name.startsWith('Concept')) displayName = name.replace('Concept', 'Concept ');

                const label = document.createElement('label');
                label.style.display = 'block';
                label.style.cursor = 'pointer';
                label.style.padding = '2px 0';
                
                const cb = document.createElement('input');
                cb.type = 'checkbox';
                cb.value = name;
                cb.style.marginRight = '8px';
                
                label.appendChild(cb);
                label.appendChild(document.createTextNode(displayName));
                container.appendChild(label);
            });
        });
    }

    function launchConnectFour() {
        if (myRole !== 'tutor') return;

        const checkedBoxes = Array.from(document.querySelectorAll('#game-list-checkboxes input:checked')).map(cb => cb.value);
        let wordSource = [];

        checkedBoxes.forEach(listName => {
            if (PresetWordLists[listName]) {
                wordSource = wordSource.concat(PresetWordLists[listName]);
            }
        });

        const currentText = document.getElementById('game-custom-words').value.trim();
        if (currentText) {
            const customWords = currentText.split(',').map(w => w.trim()).filter(w => w.length > 0);
            wordSource = wordSource.concat(customWords);
            localStorage.setItem('c4CustomWords', currentText);
        }

        let workingWords = [];
        if (wordSource.length === 0) {
            alert("Please select at least one word list or enter custom words.");
            return;
        }

        if (wordSource.length >= 42) {
            workingWords = shuffleArray(wordSource).slice(0, 42);
        } else {
            for (let i = 0; i < 42; i++) {
                workingWords.push(wordSource[Math.floor(Math.random() * wordSource.length)]);
            }
        }

        const initialState = Array(6).fill(null).map(() => Array(7).fill(0));
        
        ensureC4TabExists();

        const roleSelect = document.getElementById('game-student-role');
        studentC4Role = roleSelect ? roleSelect.value : 'both';
        
        const p1Color = document.getElementById('game-p1-color') ? document.getElementById('game-p1-color').value : '#e53935';
        const p2Color = document.getElementById('game-p2-color') ? document.getElementById('game-p2-color').value : '#ffb300';

        if (socket) {
            socket.emit('spawnGameC4', { words: workingWords, state: initialState, turn: 1, studentRole: studentC4Role, p1Color, p2Color });
        }
        buildConnectFourBoardLocal(workingWords, initialState, 1, studentC4Role, p1Color, p2Color);
        requestTabSwitch('c4');
        const modal = document.getElementById('games-menu-modal');
        if (modal) modal.style.display = 'none';
    }

    function buildConnectFourBoardLocal(words, stateMatrix, turn = 1, studentRole = 'both', p1Color = '#e53935', p2Color = '#ffb300') {
        c4ActiveMatrix = stateMatrix;
        c4ActiveWords = words;
        currentC4Turn = turn;
        isC4GameOver = false;
        studentC4Role = studentRole;
        isC4PendingApproval = false;
        pendingC4Move = null;
        c4Player1Color = p1Color;
        c4Player2Color = p2Color;
        
        const oldBoard = document.getElementById('c4-active-board');
        if (oldBoard) oldBoard.remove();

        if (!document.getElementById('tab-c4')) {
            const tabsBar = document.getElementById('tabs-bar');
            if (tabsBar) {
                const tabBtn = document.createElement('button');
                tabBtn.id = 'tab-c4';
                tabBtn.className = 'tab-btn';
                tabBtn.innerText = '4 in a Row';
                tabBtn.onclick = () => requestTabSwitch('c4');
                tabsBar.appendChild(tabBtn);
            }
        }

        const wrapper = document.createElement('div');
        wrapper.id = 'c4-active-board';
        wrapper.className = 'c4-board-wrapper';
        wrapper.style.setProperty('--p1-color', c4Player1Color);
        wrapper.style.setProperty('--p2-color', c4Player2Color);
        wrapper.style.display = currentTab === 'c4' ? 'flex' : 'none';

        const header = document.createElement('div');
        header.className = 'c4-header';
        header.innerHTML = `<span>🔴 4 in a Row Word Challenge</span>`;

        if (myRole === 'tutor') {
            const closeBtn = document.createElement('button');
            closeBtn.className = 'c4-close-btn';
            closeBtn.innerText = '✕ Close Game';
            closeBtn.onclick = () => {
                wrapper.remove();
                const tb = document.getElementById('tab-c4');
                if(tb) tb.remove();
                requestTabSwitch('main');
                if (socket) socket.emit('removeGameC4');
            };
            header.appendChild(closeBtn);
        }
        wrapper.appendChild(header);
        
        const tokenContainer = document.createElement('div');
        tokenContainer.className = 'c4-token-container';
        tokenContainer.style.width = '100%';
        tokenContainer.style.display = 'flex';
        tokenContainer.style.justifyContent = 'center';
        tokenContainer.style.marginBottom = '20px';
        tokenContainer.style.height = '60px';
        
        const draggableToken = document.createElement('div');
        draggableToken.id = 'c4-draggable-token';
        draggableToken.className = `c4-cell player${currentC4Turn} draggable`;
        draggableToken.innerText = currentC4Turn === 1 ? 'P1' : 'P2';
        draggableToken.style.cursor = 'grab';
        draggableToken.style.width = '60px';
        draggableToken.style.height = '60px';
        draggableToken.style.borderRadius = '50%';
        draggableToken.style.display = 'flex';
        draggableToken.style.justifyContent = 'center';
        draggableToken.style.alignItems = 'center';
        draggableToken.style.fontWeight = 'bold';
        draggableToken.style.color = 'white';
        draggableToken.style.boxShadow = '0 4px 10px rgba(0,0,0,0.5)';
        
        draggableToken.addEventListener('mousedown', startC4Drag);
        draggableToken.addEventListener('touchstart', startC4Drag, {passive: false});
        
        tokenContainer.appendChild(draggableToken);
        wrapper.appendChild(tokenContainer);

        const grid = document.createElement('div');
        grid.className = 'c4-grid';
        grid.id = 'c4-grid-element';

        let index = 0;
        for (let r = 0; r < 6; r++) {
            for (let c = 0; c < 7; c++) {
                const cell = document.createElement('div');
                cell.className = 'c4-cell';
                cell.setAttribute('data-row', r);
                cell.setAttribute('data-col', c);
                const word = words[index] || '';
                cell.innerText = word;
                if (word.length > 6) {
                    const scale = 6 / word.length;
                    cell.style.fontSize = Math.max(10, 14 * scale) + 'px';
                }

                if (stateMatrix && stateMatrix[r][c] !== 0) {
                    cell.classList.add(`player${stateMatrix[r][c]}`);
                }
                grid.appendChild(cell);
                index++;
            }
        }
        wrapper.appendChild(grid);
        board.appendChild(wrapper);
    }
    
    function checkC4Win() {
        if (!c4ActiveMatrix) return 0;
        const rows = 6;
        const cols = 7;
        const m = c4ActiveMatrix;
        
        const check = (r, c, dr, dc) => {
            const p = m[r][c];
            if (p === 0) return false;
            for (let i = 1; i < 4; i++) {
                const nr = r + dr * i;
                const nc = c + dc * i;
                if (nr < 0 || nr >= rows || nc < 0 || nc >= cols || m[nr][nc] !== p) return false;
            }
            return p;
        }

        for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
                if (m[r][c] === 0) continue;
                let win = check(r, c, 0, 1) || check(r, c, 1, 0) || check(r, c, 1, 1) || check(r, c, 1, -1);
                if (win) return win;
            }
        }
        return 0;
    }

    function showC4Win(winner) {
        isC4GameOver = true;
        const token = document.getElementById('c4-draggable-token');
        if (token) token.style.display = 'none';

        const wrapper = document.getElementById('c4-active-board');
        if (!wrapper) return;

        let overlay = document.getElementById('c4-win-overlay');
        if (!overlay) {
            overlay = document.createElement('div');
            overlay.id = 'c4-win-overlay';
            overlay.style.position = 'absolute';
            overlay.style.top = '0';
            overlay.style.left = '0';
            overlay.style.width = '100%';
            overlay.style.height = '100%';
            overlay.style.background = 'rgba(0, 0, 0, 0.8)';
            overlay.style.display = 'flex';
            overlay.style.flexDirection = 'column';
            overlay.style.justifyContent = 'center';
            overlay.style.alignItems = 'center';
            overlay.style.zIndex = '10000';
            wrapper.appendChild(overlay);
        }

        const playerName = winner === 1 ? 'Player 1' : 'Player 2';
        const winColor = winner === 1 ? c4Player1Color : c4Player2Color;
        overlay.innerHTML = `
            <h1 style="color: ${winColor}; font-size: 4rem; text-shadow: 1px 1px 2px black, 0 0 20px ${winColor};">${playerName} Wins!</h1>
        `;

        if (myRole === 'tutor') {
            const btnContainer = document.createElement('div');
            btnContainer.style.display = 'flex';
            btnContainer.style.gap = '20px';
            btnContainer.style.marginTop = '20px';

            const restartBtn = document.createElement('button');
            restartBtn.innerText = 'Restart Game';
            restartBtn.style.padding = '15px 30px';
            restartBtn.style.fontSize = '1.5rem';
            restartBtn.style.background = '#4caf50';
            restartBtn.style.color = 'white';
            restartBtn.style.border = 'none';
            restartBtn.style.borderRadius = '8px';
            restartBtn.style.cursor = 'pointer';
            restartBtn.onclick = () => {
                overlay.remove();
                launchConnectFour();
            };

            const exitBtn = document.createElement('button');
            exitBtn.innerText = 'Exit Game';
            exitBtn.style.padding = '15px 30px';
            exitBtn.style.fontSize = '1.5rem';
            exitBtn.style.background = '#f44336';
            exitBtn.style.color = 'white';
            exitBtn.style.border = 'none';
            exitBtn.style.borderRadius = '8px';
            exitBtn.style.cursor = 'pointer';
            exitBtn.onclick = () => {
                overlay.remove();
                const wrapper = document.getElementById('c4-active-board');
                if (wrapper) wrapper.remove();
                const tb = document.getElementById('tab-c4');
                if (tb) tb.remove();
                requestTabSwitch('main');
                if (socket) socket.emit('removeGameC4');
            };

            btnContainer.appendChild(restartBtn);
            btnContainer.appendChild(exitBtn);
            overlay.appendChild(btnContainer);
        }
    }

    function applyRemoteC4Move(data) {
        // Legacy direct move handler
        if (!data || !c4ActiveMatrix) return;
        const { row, col, player, nextTurn } = data;
        c4ActiveMatrix[row][col] = player;
        
        const cell = document.querySelector(`.c4-cell[data-row="${row}"][data-col="${col}"]`);
        if (cell) {
            cell.classList.add(`player${player}`);
            cell.style.transform = 'translateY(-300px)';
            cell.style.transition = 'transform 0.4s cubic-bezier(0.25, 0.46, 0.45, 0.94)';
            setTimeout(() => { 
                cell.style.transform = 'translateY(0)'; 
                const winner = checkC4Win();
                if (winner) {
                    showC4Win(winner);
                }
            }, 50);
        }
        
        currentC4Turn = nextTurn;
        const token = document.getElementById('c4-draggable-token');
        if (token && !isC4GameOver) {
            token.className = `c4-cell player${currentC4Turn} draggable`;
            token.innerText = currentC4Turn === 1 ? 'P1' : 'P2';
        }
    }

    let c4DragStartX = 0, c4DragStartY = 0;
    
    function startC4Drag(e) {
        if (isC4GameOver || isC4PendingApproval) return;
        if (myRole === 'student') {
            if (!studentPerms.move) return;
            if (studentC4Role !== 'both' && parseInt(studentC4Role) !== currentC4Turn) return;
        }
        e.preventDefault();
        isC4Dragging = true;
        const pt = getEventPoint(e);
        c4DragStartX = pt.x;
        c4DragStartY = pt.y;
        
        const token = document.getElementById('c4-draggable-token');
        token.style.position = 'absolute';
        token.style.zIndex = 100000;
        
        const bRect = board.getBoundingClientRect();
        let boardX = (pt.x - bRect.left) / currentBoardScale;
        let boardY = (pt.y - bRect.top) / currentBoardScale;
        
        token.style.left = (boardX - 30) + 'px';
        token.style.top = (boardY - 30) + 'px';
        token.style.cursor = 'grabbing';
        
        document.addEventListener('mousemove', moveC4Drag, {passive: false});
        document.addEventListener('touchmove', moveC4Drag, {passive: false});
        document.addEventListener('mouseup', stopC4Drag);
        document.addEventListener('touchend', stopC4Drag);
    }
    
    function moveC4Drag(e) {
        if (!isC4Dragging) return;
        e.preventDefault();
        const pt = getEventPoint(e);
        const token = document.getElementById('c4-draggable-token');
        
        const bRect = board.getBoundingClientRect();
        let boardX = (pt.x - bRect.left) / currentBoardScale;
        let boardY = (pt.y - bRect.top) / currentBoardScale;
        
        token.style.left = (boardX - 30) + 'px';
        token.style.top = (boardY - 30) + 'px';
    }
    
    function stopC4Drag(e) {
        if (!isC4Dragging) return;
        isC4Dragging = false;
        
        document.removeEventListener('mousemove', moveC4Drag);
        document.removeEventListener('touchmove', moveC4Drag);
        document.removeEventListener('mouseup', stopC4Drag);
        document.removeEventListener('touchend', stopC4Drag);
        
        const token = document.getElementById('c4-draggable-token');
        token.style.position = 'relative';
        token.style.left = '0';
        token.style.top = '0';
        token.style.zIndex = '1';
        token.style.cursor = 'grab';
        
        const pt = getEventPoint(e);
        const grid = document.getElementById('c4-grid-element');
        if (!grid || !c4ActiveMatrix) return;
        
        const gridRect = grid.getBoundingClientRect();
        
        if (pt.x >= gridRect.left && pt.x <= gridRect.right && pt.y <= gridRect.bottom + 100) {
            const colWidth = gridRect.width / 7;
            let col = Math.floor((pt.x - gridRect.left) / colWidth);
            if (col < 0) col = 0;
            if (col > 6) col = 6;
            
            let targetRow = -1;
            for (let r = 5; r >= 0; r--) {
                if (c4ActiveMatrix[r][col] === 0) {
                    targetRow = r;
                    break;
                }
            }
            
            if (targetRow !== -1) {
                const player = currentC4Turn;
                const nextTurn = currentC4Turn === 1 ? 2 : 1;
                
                if (socket) socket.emit('proposeGameC4Move', { row: targetRow, col, player, nextTurn });
                applyRemoteC4Proposal({ row: targetRow, col, player, nextTurn });
            }
        }
    }

    function applyRemoteC4Proposal(data) {
        if (!c4ActiveMatrix) return;
        const { row, col, player, nextTurn } = data;
        
        isC4PendingApproval = true;
        pendingC4Move = data;
        
        const cell = document.querySelector(`.c4-cell[data-row="${row}"][data-col="${col}"]`);
        if (cell) {
            cell.classList.add(`player${player}`, 'temp-proposal');
            cell.style.transform = 'translateY(-300px)';
            cell.style.transition = 'transform 0.4s cubic-bezier(0.25, 0.46, 0.45, 0.94)';
            setTimeout(() => { 
                cell.style.transform = 'translateY(0)'; 
                showC4ProposalBanner(row, col);
            }, 50);
        }
        
        const token = document.getElementById('c4-draggable-token');
        if (token) token.style.display = 'none';
    }

    function showC4ProposalBanner(row, col) {
        const wrapper = document.getElementById('c4-active-board');
        if (!wrapper) return;
        
        const existingBanners = document.querySelectorAll('#c4-proposal-banner');
        existingBanners.forEach(b => b.remove());
        
        const word = c4ActiveWords[row * 7 + col];
        
        const banner = document.createElement('div');
        banner.id = 'c4-proposal-banner';
        banner.className = 'c4-word-banner';
        banner.innerText = myRole === 'tutor' ? word : `${word} (Waiting for tutor...)`;
        
        if (myRole === 'tutor') {
            const approveBtn = document.createElement('button');
            approveBtn.className = 'c4-approve-btn';
            approveBtn.innerHTML = '✓';
            approveBtn.onclick = () => {
                if (socket) socket.emit('approveGameC4Move', pendingC4Move);
                applyRemoteC4Approval(pendingC4Move);
            };
            
            const rejectBtn = document.createElement('button');
            rejectBtn.className = 'c4-reject-btn';
            rejectBtn.innerHTML = '✗';
            rejectBtn.onclick = () => {
                if (socket) socket.emit('rejectGameC4Move', pendingC4Move);
                applyRemoteC4Rejection(pendingC4Move);
            };
            
            banner.appendChild(approveBtn);
            banner.appendChild(rejectBtn);
        }
        
        wrapper.insertBefore(banner, wrapper.firstChild);
    }

    function applyRemoteC4Approval(data) {
        if (!isC4PendingApproval) return;
        isC4PendingApproval = false;
        pendingC4Move = null;
        
        const banners = document.querySelectorAll('#c4-proposal-banner');
        banners.forEach(b => b.remove());
        
        const { row, col, player, nextTurn } = data;
        
        const cell = document.querySelector(`.c4-cell[data-row="${row}"][data-col="${col}"]`);
        if (cell) cell.classList.remove('temp-proposal');
        
        c4ActiveMatrix[row][col] = player;
        
        const winner = checkC4Win();
        if (winner) {
            showC4Win(winner);
        }
        
        currentC4Turn = nextTurn;
        const token = document.getElementById('c4-draggable-token');
        if (token && !isC4GameOver) {
            token.style.display = 'flex';
            token.className = `c4-cell player${currentC4Turn} draggable`;
            token.innerText = currentC4Turn === 1 ? 'P1' : 'P2';
        }
    }

    function applyRemoteC4Rejection(data) {
        if (!isC4PendingApproval) return;
        isC4PendingApproval = false;
        pendingC4Move = null;
        
        const banners = document.querySelectorAll('#c4-proposal-banner');
        banners.forEach(b => b.remove());
        
        const { row, col, player, nextTurn } = data;
        
        const cell = document.querySelector(`.c4-cell[data-row="${row}"][data-col="${col}"]`);
        if (cell) {
            cell.classList.remove(`player${player}`, 'temp-proposal');
            cell.style.transform = 'none';
        }
        
        currentC4Turn = nextTurn;
        const token = document.getElementById('c4-draggable-token');
        if (token && !isC4GameOver) {
            token.style.display = 'flex';
            token.className = `c4-cell player${currentC4Turn} draggable`;
            token.innerText = currentC4Turn === 1 ? 'P1' : 'P2';
        }
    }

    function sendSticker(emoji) {
        document.getElementById('sticker-modal').style.display = 'none';
        if (socket) {
            socket.emit('sendSticker', { emoji: emoji });
        }
        handleReceiveSticker(emoji); // Show it locally too
    }

    function handleReceiveSticker(emoji) {
        const board = document.getElementById('board');
        if (!board) return;

        const stickerDiv = document.createElement('div');
        stickerDiv.innerText = emoji;
        stickerDiv.className = 'sticker-reward';
        board.appendChild(stickerDiv);

        // Play a little pop sound (optional, but requested implicitly by 'pop' animation)
        // Auto-remove after animation completes (2 seconds as defined in CSS)
        setTimeout(() => {
            if (stickerDiv.parentNode) {
                stickerDiv.parentNode.removeChild(stickerDiv);
            }
        }, 2000);
    }
