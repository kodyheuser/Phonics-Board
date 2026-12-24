// Tic Tac Toe Logic
let tttMode = 'normal'; // 'normal' or 'ultimate'
let tttActiveWords = []; // 9 or 81 words
let tttCurrentTurn = 1; // 1 or 2
let isTttGameOver = false;
let studentTttRole = 'both';
let tttP1Color = '#e53935';
let tttP2Color = '#1e88e5';
let isTttPendingApproval = false;
let pendingTttMove = null;

// Normal: array of 9. Ultimate: array of 9 arrays of 9. 0 = empty, 1 = P1, 2 = P2
let tttGameState = []; 
// Ultimate only: 1D array of 9. 0 = un-won, 1 = P1 won, 2 = P2 won, 3 = Draw
let tttLocalBoardStates = []; 
// Ultimate only: -1 means any board is valid. 0-8 means they must play in that local board.
let tttActiveLocalBoard = -1;

window.getTicTacToeState = function() {
    return {
        isActive: !!document.getElementById('ttt-active-board'),
        mode: tttMode,
        words: tttActiveWords,
        p1Color: tttP1Color,
        p2Color: tttP2Color,
        studentRole: studentTttRole,
        state: tttGameState,
        localStates: tttLocalBoardStates,
        activeLocalBoard: tttActiveLocalBoard,
        currentTurn: tttCurrentTurn,
        gameOver: isTttGameOver,
        pendingApproval: isTttPendingApproval,
        pendingMove: pendingTttMove
    };
};

window.restoreTicTacToeState = function(state) {
    buildTicTacToeBoardLocal(state);
    isTttGameOver = state.gameOver;
    isTttPendingApproval = state.pendingApproval;
    pendingTttMove = state.pendingMove;
    updateTicTacToeUI();
    if (isTttPendingApproval && pendingTttMove) {
        if (typeof myRole !== 'undefined' && myRole === 'tutor') {
            showTicTacToeVerification(pendingTttMove);
        } else {
            showWaitingForTutor(pendingTttMove);
        }
    }
};

window.launchTicTacToe = function() {
    try {
        if (myRole !== 'tutor') { alert('Not a tutor!'); return; }
        
        tttMode = document.getElementById('ttt-mode-select').value;
        const checkedBoxes = Array.from(document.querySelectorAll('#ttt-list-checkboxes input:checked')).map(cb => cb.value);
        let wordSource = [];
        
        checkedBoxes.forEach(listName => {
            if (PresetWordLists[listName]) {
                wordSource = wordSource.concat(PresetWordLists[listName]);
            }
        });

        const cw = document.getElementById('ttt-custom-words').value;
        if (cw) {
            const customWords = cw.split(',').map(w => w.trim()).filter(w => w);
            wordSource = wordSource.concat(customWords);
        }
        
        if (wordSource.length === 0) wordSource = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'];
        
        const reqWords = tttMode === 'ultimate' ? 81 : 9;
        tttActiveWords = [];
        while(tttActiveWords.length < reqWords) {
            let randWord = wordSource[Math.floor(Math.random() * wordSource.length)];
            tttActiveWords.push(randWord);
        }
        
        tttP1Color = document.getElementById('ttt-p1-color').value;
        tttP2Color = document.getElementById('ttt-p2-color').value;
        studentTttRole = document.getElementById('ttt-role-select').value;
        
        tttCurrentTurn = 1;
        isTttGameOver = false;
        isTttPendingApproval = false;
        pendingTttMove = null;
        tttActiveLocalBoard = -1;
        
        if (tttMode === 'normal') {
            tttGameState = [0, 0, 0, 0, 0, 0, 0, 0, 0];
        } else {
            tttGameState = [];
            for (let i = 0; i < 9; i++) {
                tttGameState.push([0, 0, 0, 0, 0, 0, 0, 0, 0]);
            }
            tttLocalBoardStates = [0, 0, 0, 0, 0, 0, 0, 0, 0];
        }
        
        document.getElementById('ttt-menu-modal').style.display = 'none';
        
        const gameData = {
            mode: tttMode,
            words: tttActiveWords,
            p1Color: tttP1Color,
            p2Color: tttP2Color,
            studentRole: studentTttRole,
            state: tttGameState,
            localStates: tttLocalBoardStates,
            activeLocalBoard: tttActiveLocalBoard,
            currentTurn: tttCurrentTurn
        };
        
        if (socket) socket.emit('spawnGameTicTacToe', gameData);
        buildTicTacToeBoardLocal(gameData);
        
    } catch (e) {
        console.error("Error launching Tic Tac Toe", e);
    }
};

function buildTicTacToeBoardLocal(data) {
    tttMode = data.mode;
    tttActiveWords = data.words;
    tttP1Color = data.p1Color;
    tttP2Color = data.p2Color;
    studentTttRole = data.studentRole;
    tttGameState = data.state;
    tttLocalBoardStates = data.localStates;
    tttActiveLocalBoard = data.activeLocalBoard;
    tttCurrentTurn = data.currentTurn;
    isTttGameOver = false;
    isTttPendingApproval = false;
    pendingTttMove = null;
    
    let tabBtn = document.getElementById('tab-ttt');
    if (!tabBtn) {
        tabBtn = document.createElement('button');
        tabBtn.id = 'tab-ttt';
        tabBtn.className = 'tab-btn';
        tabBtn.innerText = 'Tic Tac Toe';
        tabBtn.onclick = () => requestTabSwitch('ttt');
        document.getElementById('tabs-bar').appendChild(tabBtn);
    }
    requestTabSwitch('ttt');
    let tabContent = document.getElementById('ttt-tab-content');
    if (!tabContent) {
        tabContent = document.createElement('div');
        tabContent.id = 'ttt-tab-content';
        tabContent.className = 'tab-content';
        document.getElementById('board').appendChild(tabContent);
    }
    tabContent.innerHTML = '';
    
    const wrapper = document.createElement('div');
    wrapper.id = 'ttt-active-board';
    
    const header = document.createElement('div');
    header.id = 'ttt-header';
    header.innerHTML = `
        <div style="display:flex; align-items:center; gap: 10px;">
            <span>${tttMode === 'normal' ? 'Tic Tac Toe' : 'Ultimate Tic Tac Toe'}</span>
        </div>
        ${myRole === 'tutor' ? `<button onclick="closeTicTacToe()" style="background:#f44336; color:white; border:none; padding:5px 10px; border-radius:4px; cursor:pointer;">✕ Close Game</button>` : ''}
    `;
    wrapper.appendChild(header);
    
    const status = document.createElement('div');
    status.id = 'ttt-status';
    status.className = 'ttt-status';
    wrapper.appendChild(status);
    
    const boardContainer = document.createElement('div');
    boardContainer.id = 'ttt-board-container';
    
    if (tttMode === 'normal') {
        boardContainer.className = 'ttt-board-normal';
        for (let i = 0; i < 9; i++) {
            const cell = document.createElement('div');
            cell.className = 'ttt-cell';
            cell.id = `ttt-cell-0-${i}`;
            const word = tttActiveWords[i] || '';
            cell.innerText = word;
            if (word.length > 7) {
                const scale = 7 / word.length;
                cell.style.fontSize = Math.max(14, 24 * scale) + 'px';
            }
            cell.onclick = () => attemptTicTacToeMove(0, i);
            boardContainer.appendChild(cell);
        }
    } else {
        boardContainer.className = 'ttt-board-ultimate';
        for (let b = 0; b < 9; b++) {
            const localBoard = document.createElement('div');
            localBoard.className = 'ttt-local-board';
            localBoard.id = `ttt-local-board-${b}`;
            for (let c = 0; c < 9; c++) {
                const cell = document.createElement('div');
                cell.className = 'ttt-cell';
                cell.id = `ttt-cell-${b}-${c}`;
                const word = tttActiveWords[b * 9 + c] || '';
                cell.innerText = word;
                if (word.length > 5) {
                    const scale = 5 / word.length;
                    cell.style.fontSize = Math.max(9, 14 * scale) + 'px';
                }
                cell.onclick = () => attemptTicTacToeMove(b, c);
                localBoard.appendChild(cell);
            }
            boardContainer.appendChild(localBoard);
        }
    }
    
    wrapper.appendChild(boardContainer);
    tabContent.appendChild(wrapper);
    updateTicTacToeUI();
}

function updateTicTacToeUI() {
    const status = document.getElementById('ttt-status');
    if (status) {
        if (isTttGameOver) {
            status.innerText = "Game Over!";
            status.style.color = 'white';
        } else {
            status.innerText = `Player ${tttCurrentTurn}'s Turn`;
            status.style.color = tttCurrentTurn === 1 ? tttP1Color : tttP2Color;
        }
    }
    
    if (tttMode === 'normal') {
        for (let i = 0; i < 9; i++) {
            const cell = document.getElementById(`ttt-cell-0-${i}`);
            if (cell) updateCellUI(cell, tttGameState[i]);
        }
    } else {
        for (let b = 0; b < 9; b++) {
            const localBoard = document.getElementById(`ttt-local-board-${b}`);
            if (!localBoard) continue;
            
            let bState = tttLocalBoardStates[b];
            
            localBoard.classList.remove('active', 'inactive', 'won');
            const existingOverlay = localBoard.querySelector('.ttt-local-board-overlay');
            if (existingOverlay) existingOverlay.remove();
            
            if (bState !== 0) {
                localBoard.classList.add('won');
                const overlay = document.createElement('div');
                overlay.className = 'ttt-local-board-overlay';
                if (bState === 1 || bState === 2) {
                    overlay.innerText = bState === 1 ? 'X' : 'O';
                    overlay.style.color = bState === 1 ? tttP1Color : tttP2Color;
                } else if (bState === 3) {
                    overlay.innerText = '-';
                    overlay.style.color = 'white';
                }
                localBoard.appendChild(overlay);
            } else {
                if (tttActiveLocalBoard === -1 || tttActiveLocalBoard === b) {
                    if (!isTttGameOver) localBoard.classList.add('active');
                } else {
                    localBoard.classList.add('inactive');
                }
            }
            
            for (let c = 0; c < 9; c++) {
                const cell = document.getElementById(`ttt-cell-${b}-${c}`);
                if (cell) updateCellUI(cell, tttGameState[b][c]);
            }
        }
    }
}

function updateCellUI(cell, state) {
    cell.classList.remove('claimed');
    cell.removeAttribute('data-symbol');
    cell.style.background = '#222';
    if (state === 1) {
        cell.classList.add('claimed');
        cell.setAttribute('data-symbol', 'X');
        cell.style.background = tttP1Color;
    } else if (state === 2) {
        cell.classList.add('claimed');
        cell.setAttribute('data-symbol', 'O');
        cell.style.background = tttP2Color;
    }
}

function canPlayTicTacToe() {
    if (isTttGameOver) return false;
    if (isTttPendingApproval) return false;
    if (myRole === 'student') {
        if (studentTttRole === 'both') return true;
        if (parseInt(studentTttRole) !== tttCurrentTurn) return false;
    }
    return true;
}

function attemptTicTacToeMove(boardIndex, cellIndex) {
    if (!canPlayTicTacToe()) return;
    
    if (tttMode === 'ultimate') {
        if (tttLocalBoardStates[boardIndex] !== 0) return; // board is won
        if (tttActiveLocalBoard !== -1 && tttActiveLocalBoard !== boardIndex) return; // wrong board
        if (tttGameState[boardIndex][cellIndex] !== 0) return; // cell taken
    } else {
        if (tttGameState[cellIndex] !== 0) return; // cell taken
    }
    
    isTttPendingApproval = true;
    updateTicTacToeUI();
    
    pendingTttMove = { boardIndex, cellIndex, player: tttCurrentTurn };
    
    if (socket) {
        socket.emit('ticTacToeAttemptMove', pendingTttMove);
    }
    
    if (myRole === 'tutor') {
        showTicTacToeVerification(pendingTttMove);
    } else {
        showWaitingForTutor(pendingTttMove);
    }
}

function showWaitingForTutor(move) {
    const wrapper = document.getElementById('ttt-active-board');
    if (!wrapper) return;
    
    const existingBanners = document.querySelectorAll('#ttt-verify-banner');
    existingBanners.forEach(b => b.remove());
    
    const banner = document.createElement('div');
    banner.id = 'ttt-verify-banner';
    banner.className = 'c4-word-banner';
    
    let word = "";
    if (tttMode === 'normal') {
        word = tttActiveWords[move.cellIndex];
    } else {
        word = tttActiveWords[move.boardIndex * 9 + move.cellIndex];
    }
    
    banner.innerText = `${word} (Waiting for tutor...)`;
    wrapper.insertBefore(banner, wrapper.firstChild);
}

function showTicTacToeVerification(move) {
    const wrapper = document.getElementById('ttt-active-board');
    if (!wrapper) return;
    
    const existingBanners = document.querySelectorAll('#ttt-verify-banner');
    existingBanners.forEach(b => b.remove());
    
    const banner = document.createElement('div');
    banner.id = 'ttt-verify-banner';
    banner.className = 'c4-word-banner';
    
    let word = "";
    if (tttMode === 'normal') {
        word = tttActiveWords[move.cellIndex];
    } else {
        word = tttActiveWords[move.boardIndex * 9 + move.cellIndex];
    }
    banner.innerText = word;
    
    const approveBtn = document.createElement('button');
    approveBtn.className = 'c4-approve-btn';
    approveBtn.innerHTML = '✓';
    approveBtn.onclick = () => {
        verifyTicTacToeTurn(true);
    };
    
    const rejectBtn = document.createElement('button');
    rejectBtn.className = 'c4-reject-btn';
    rejectBtn.innerHTML = '✗';
    rejectBtn.onclick = () => {
        verifyTicTacToeTurn(false);
    };
    
    banner.appendChild(approveBtn);
    banner.appendChild(rejectBtn);
    
    wrapper.insertBefore(banner, wrapper.firstChild);
}

function verifyTicTacToeTurn(isCorrect) {
    if (!pendingTttMove) return;
    const data = { ...pendingTttMove, isCorrect };
    if (socket && myRole === 'tutor') socket.emit('ticTacToeVerifyTurn', data);
    applyTicTacToeVerification(data);
}

function checkTicTacToeWin(stateArray) {
    const lines = [
        [0, 1, 2], [3, 4, 5], [6, 7, 8],
        [0, 3, 6], [1, 4, 7], [2, 5, 8],
        [0, 4, 8], [2, 4, 6]
    ];
    for (let line of lines) {
        const [a, b, c] = line;
        if (stateArray[a] && stateArray[a] === stateArray[b] && stateArray[a] === stateArray[c]) {
            if (stateArray[a] === 1 || stateArray[a] === 2) return stateArray[a];
        }
    }
    if (!stateArray.includes(0)) return 3; // Draw
    return 0; // No win yet
}

function applyTicTacToeVerification(data) {
    isTttPendingApproval = false;
    const banners = document.querySelectorAll('#ttt-verify-banner');
    banners.forEach(b => b.remove());
    
    if (data.isCorrect) {
        const p = data.player;
        if (tttMode === 'normal') {
            tttGameState[data.cellIndex] = p;
            let win = checkTicTacToeWin(tttGameState);
            if (win === 1 || win === 2) {
                isTttGameOver = true;
                updateTicTacToeUI();
                showTicTacToeWin(win);
                return;
            } else if (win === 3) {
                isTttGameOver = true;
                updateTicTacToeUI();
                showTicTacToeWin(0);
                return;
            }
        } else {
            tttGameState[data.boardIndex][data.cellIndex] = p;
            let localWin = checkTicTacToeWin(tttGameState[data.boardIndex]);
            if (localWin !== 0) {
                tttLocalBoardStates[data.boardIndex] = localWin;
                let globalWin = checkTicTacToeWin(tttLocalBoardStates);
                if (globalWin === 1 || globalWin === 2) {
                    isTttGameOver = true;
                    updateTicTacToeUI();
                    showTicTacToeWin(globalWin);
                    return;
                } else if (globalWin === 3) {
                    isTttGameOver = true;
                    updateTicTacToeUI();
                    showTicTacToeWin(0);
                    return;
                }
            }
            if (tttLocalBoardStates[data.cellIndex] !== 0) {
                tttActiveLocalBoard = -1;
            } else {
                tttActiveLocalBoard = data.cellIndex;
            }
        }
        
        tttCurrentTurn = p === 1 ? 2 : 1;
    }
    
    pendingTttMove = null;
    updateTicTacToeUI();
}

function showTicTacToeWin(winner) {
    const wrapper = document.getElementById('ttt-active-board');
    if (!wrapper) return;
    const overlay = document.createElement('div');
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
    
    let text = "Draw!";
    let winColor = "#fff";
    if (winner === 1 || winner === 2) {
        text = winner === 1 ? 'Player 1 Wins!' : 'Player 2 Wins!';
        winColor = winner === 1 ? tttP1Color : tttP2Color;
    }
    
    overlay.innerHTML = `
        <h1 style="color: ${winColor}; font-size: 4rem; text-shadow: 1px 1px 10px #fff;">${text}</h1>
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
            window.launchTicTacToe();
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
            closeTicTacToe();
        };

        btnContainer.appendChild(restartBtn);
        btnContainer.appendChild(exitBtn);
        overlay.appendChild(btnContainer);
    }
    
    wrapper.appendChild(overlay);
}

function closeTicTacToe() {
    const wrapper = document.getElementById('ttt-active-board');
    if (wrapper) wrapper.remove();
    const tb = document.getElementById('tab-ttt');
    if (tb) tb.remove();
    const tc = document.getElementById('ttt-tab-content');
    if (tc) tc.remove();
    requestTabSwitch('main');
    if (socket) socket.emit('removeGameTicTacToe');
}

window.registerTicTacToeSocket = function(targetSocket) {
    if (!targetSocket || targetSocket._tttHooked) return;
    targetSocket._tttHooked = true;
    
    targetSocket.on('spawnGameTicTacToe', (data) => {
        buildTicTacToeBoardLocal(data);
    });
    
    targetSocket.on('ticTacToeAttemptMove', (data) => {
        isTttPendingApproval = true;
        pendingTttMove = data;
        updateTicTacToeUI();
        
        if (myRole === 'tutor') {
            showTicTacToeVerification(pendingTttMove);
        } else {
            showWaitingForTutor(pendingTttMove);
        }
    });
    
    targetSocket.on('ticTacToeVerifyTurn', (data) => {
        applyTicTacToeVerification(data);
    });
    
    targetSocket.on('removeGameTicTacToe', () => {
        const wrapper = document.getElementById('ttt-active-board');
        if (wrapper) wrapper.remove();
        const tb = document.getElementById('tab-ttt');
        if (tb) tb.remove();
        const tc = document.getElementById('ttt-tab-content');
        if (tc) tc.remove();
        applyTabSwitch('main');
    });
};
