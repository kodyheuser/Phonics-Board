// Word Climber Logic
let climberActiveWords = [];
let climberCurrentTurn = 1; // 1 or 2
let isClimberGameOver = false;
let studentClimberRole = 'both';
let climberP1Color = '#e53935';
let climberP2Color = '#1e88e5';
let climberMaxDice = 6;
let climberP1Pos = 0;
let climberP2Pos = 0;
let climberChutesAndLadders = {};
let isClimberPendingApproval = false;
let pendingClimberMove = null;
let climberSkipTurn = 0;
let climberResizeObserver = null;
let climberHopIntervals = [];
let climberDiceTimeout = null;

function cleanupClimberResources() {
    if (climberResizeObserver) {
        climberResizeObserver.disconnect();
        climberResizeObserver = null;
    }
    window.removeEventListener('resize', drawChutesAndLadders);
    window.removeEventListener('resize', updateClimberTokensInstantly);
    climberHopIntervals.forEach(id => clearInterval(id));
    climberHopIntervals = [];
    if (climberDiceTimeout) {
        clearTimeout(climberDiceTimeout);
        climberDiceTimeout = null;
    }
}

function generateChutesAndLadders(totalSquares) {
    let map = {};
    let used = new Set([0, totalSquares - 1]);
    
    let targetCount = totalSquares <= 20 ? 1 : totalSquares <= 40 ? 2 : 4;
    
    let ladders = 0, laddersAttempts = 0;
    while (ladders < targetCount && laddersAttempts < 100) {
        let start = Math.floor(Math.random() * (totalSquares - 15)) + 1;
        let end = start + Math.floor(Math.random() * 10) + 5;
        if (!used.has(start) && !used.has(end) && end < totalSquares - 1) {
            map[start] = end;
            used.add(start);
            used.add(end);
            ladders++;
        }
        laddersAttempts++;
    }
    
    let chutes = 0, chutesAttempts = 0;
    while (chutes < targetCount && chutesAttempts < 100) {
        let start = Math.floor(Math.random() * (totalSquares - 15)) + 15;
        let end = start - (Math.floor(Math.random() * 10) + 5);
        if (!used.has(start) && !used.has(end) && end > 0) {
            map[start] = end;
            used.add(start);
            used.add(end);
            chutes++;
        }
        chutesAttempts++;
    }
    
    return map;
}

window.launchWordClimber = function() {
    try {
        if (myRole !== 'tutor') { alert('Not a tutor! myRole is: ' + myRole); return; }
        
        const checkedBoxes = Array.from(document.querySelectorAll('#climber-list-checkboxes input:checked')).map(cb => cb.value);
        let wordSource = [];

        checkedBoxes.forEach(listName => {
            if (PresetWordLists[listName]) {
                wordSource = wordSource.concat(PresetWordLists[listName]);
            }
        });

        const cw = document.getElementById('climber-custom-words').value;
        if (cw) {
            const customWords = cw.split(',').map(w => w.trim()).filter(w => w);
            wordSource = wordSource.concat(customWords);
        }

        if (wordSource.length < 10) {
            alert("Please provide at least 10 words for Word Climber.");
            return;
        }

        let totalSquares = 64;
        const lengthSelect = document.getElementById('climber-length-select');
        if (lengthSelect) {
            totalSquares = parseInt(lengthSelect.value) || 64;
        }

        let shuffled = typeof shuffleArray === 'function' ? shuffleArray(wordSource) : [...wordSource];
        while (shuffled.length < totalSquares) {
            const extra = typeof shuffleArray === 'function' ? shuffleArray(wordSource) : [...wordSource];
            shuffled = shuffled.concat(extra);
        }
        const finalWords = shuffled.slice(0, totalSquares);
        
        climberMaxDice = parseInt(document.getElementById('climber-max-dice').value) || 6;
        studentClimberRole = document.getElementById('climber-student-role').value;
        climberP1Color = document.getElementById('climber-p1-color').value;
        climberP2Color = document.getElementById('climber-p2-color').value;
        
        const chutesMap = generateChutesAndLadders(totalSquares);
        
        let usedForChutes = new Set();
        for (let s in chutesMap) {
            usedForChutes.add(parseInt(s));
            usedForChutes.add(chutesMap[s]);
        }
        
        let targetSpecialsCount = totalSquares <= 20 ? 1 : totalSquares <= 40 ? 2 : 4;
        let specials = [];
        for (let i = 0; i < targetSpecialsCount; i++) { specials.push('❌'); }
        for (let i = 0; i < targetSpecialsCount; i++) { specials.push('🔄'); }
        
        specials.forEach(sp => {
            let placed = false;
            let attempts = 0;
            while (!placed && attempts < 100) {
                let idx = Math.floor(Math.random() * (totalSquares - 5)) + 2;
                if (!usedForChutes.has(idx) && finalWords[idx] !== '❌' && finalWords[idx] !== '🔄') {
                    finalWords[idx] = sp;
                    placed = true;
                }
                attempts++;
            }
        });
        
        const gameData = {
            totalSquares: totalSquares,
            words: finalWords,
            turn: 1,
            studentRole: studentClimberRole,
            p1Color: climberP1Color,
            p2Color: climberP2Color,
            maxDice: climberMaxDice,
            p1Pos: 0,
            p2Pos: 0,
            chutesMap: chutesMap
        };
        
        if (typeof socket !== 'undefined' && socket) {
            socket.emit('spawnGameClimber', gameData);
        }
        
        window.buildClimberBoardLocal(gameData);
        
        if (typeof requestTabSwitch === 'function') {
            requestTabSwitch('climber');
        }
        const modal = document.getElementById('climber-menu-modal');
        if (modal) modal.style.display = 'none';
    } catch(err) {
        alert("Error launching climber: " + err.message + "\n" + err.stack);
    }
};

window.buildClimberBoardLocal = function(data) {
    climberActiveWords = data.words;
    if (climberActiveWords && climberActiveWords.length > 0) {
        climberActiveWords[0] = 'START';
        climberActiveWords[climberActiveWords.length - 1] = 'FINISH';
    }
    climberCurrentTurn = data.turn;
    studentClimberRole = data.studentRole;
    climberP1Color = data.p1Color;
    climberP2Color = data.p2Color;
    climberMaxDice = data.maxDice;
    climberP1Pos = data.p1Pos;
    climberP2Pos = data.p2Pos;
    climberChutesAndLadders = data.chutesMap;
    climberSkipTurn = 0;
    isClimberGameOver = false;
    isClimberPendingApproval = false;
    pendingClimberMove = null;

    cleanupClimberResources();
    const oldBoard = document.getElementById('climber-active-board');
    if (oldBoard) oldBoard.remove();

    if (!document.getElementById('tab-climber')) {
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

    const wrapper = document.createElement('div');
    wrapper.id = 'climber-active-board';
    wrapper.className = 'climber-board-wrapper';
    wrapper.style.display = currentTab === 'climber' ? 'flex' : 'none';
    wrapper.style.setProperty('--p1-color', climberP1Color);
    wrapper.style.setProperty('--p2-color', climberP2Color);

    const header = document.createElement('div');
    header.className = 'climber-header';
    header.innerHTML = `<span>🎲 Word Climber</span>`;
    
    if (myRole === 'tutor') {
        const closeBtn = document.createElement('button');
        closeBtn.className = 'c4-close-btn'; // reuse c4 style
        closeBtn.innerText = '✕ Close Game';
        closeBtn.onclick = () => {
            cleanupClimberResources();
            wrapper.remove();
            const tb = document.getElementById('tab-climber');
            if (tb) tb.remove();
            requestTabSwitch('main');
            if (socket) socket.emit('removeGameClimber');
        };
        header.appendChild(closeBtn);
    }
    wrapper.appendChild(header);

    const controls = document.createElement('div');
    controls.className = 'climber-controls';
    
    const turnDisplay = document.createElement('div');
    turnDisplay.id = 'climber-turn-display';
    turnDisplay.className = 'climber-turn-indicator';
    turnDisplay.innerText = `Player 1's Turn`;
    turnDisplay.style.color = climberP1Color;
    
    const diceBtn = document.createElement('button');
    diceBtn.id = 'climber-dice-btn';
    diceBtn.className = 'climber-dice-btn';
    diceBtn.innerText = '🎲 Roll Dice';
    diceBtn.onclick = rollClimberDiceLocal;
    
    const diceResult = document.createElement('div');
    diceResult.id = 'climber-dice-result';
    diceResult.className = 'climber-dice-result';
    diceResult.innerText = '?';

    controls.appendChild(turnDisplay);
    controls.appendChild(diceBtn);
    controls.appendChild(diceResult);
    wrapper.appendChild(controls);

    const boardContainer = document.createElement('div');
    boardContainer.className = 'climber-board-container';
    boardContainer.id = 'climber-board-container';

    // Grid setup
    let totalSquares = data.totalSquares || 64;
    let cols, rows;
    if (totalSquares === 20) { cols = 5; rows = 4; }
    else if (totalSquares === 40) { cols = 8; rows = 5; }
    else { cols = 8; rows = 8; }
    
    const grid = document.createElement('div');
    grid.className = 'climber-grid';
    grid.id = 'climber-grid';
    grid.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
    grid.style.gridTemplateRows = `repeat(${rows}, 1fr)`;
    
    for (let i = totalSquares - 1; i >= 0; i--) {
        const cell = document.createElement('div');
        cell.className = 'climber-cell';
        
        let row = Math.floor(i / cols);
        
        let col = i % cols;
        if (row % 2 !== 0) {
            col = (cols - 1) - col; // snake pattern
        }
        
        let actualIndex = row * cols + col;
        
        cell.id = `climber-cell-${actualIndex}`;
        
        const label = document.createElement('span');
        label.className = 'climber-cell-label';
        label.innerText = (actualIndex + 1);
        
        const word = document.createElement('span');
        word.className = 'climber-cell-word';
        word.innerText = climberActiveWords[actualIndex];
        
        if (climberActiveWords[actualIndex] === '❌' || climberActiveWords[actualIndex] === '🔄') {
            word.style.fontSize = '32px';
        } else if (climberActiveWords[actualIndex] === 'START' || climberActiveWords[actualIndex] === 'FINISH') {
            word.style.fontWeight = 'bold';
        }
        
        cell.appendChild(label);
        cell.appendChild(word);
        grid.appendChild(cell);
    }
    
    const svgOverlay = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svgOverlay.setAttribute('class', 'climber-svg-overlay');
    svgOverlay.id = 'climber-svg-overlay';
    grid.appendChild(svgOverlay);

    boardContainer.appendChild(grid);

    // Tokens
    const p1Token = document.createElement('div');
    p1Token.id = 'climber-p1-token';
    p1Token.className = 'climber-token p1';
    
    const p2Token = document.createElement('div');
    p2Token.id = 'climber-p2-token';
    p2Token.className = 'climber-token p2';
    
    boardContainer.appendChild(p1Token);
    boardContainer.appendChild(p2Token);
    
    wrapper.appendChild(boardContainer);
    
    const boardElement = document.getElementById('board');
    if (boardElement) boardElement.appendChild(wrapper);

    climberResizeObserver = new ResizeObserver(() => {
        drawChutesAndLadders();
        updateClimberTokensInstantly();
    });
    climberResizeObserver.observe(boardContainer);
    
    setTimeout(() => {
        drawChutesAndLadders();
        updateClimberTokensInstantly();
        updateClimberUI();
    }, 100);
    
    window.addEventListener('resize', drawChutesAndLadders);
    window.addEventListener('resize', updateClimberTokensInstantly);
};

function getCellCenter(index) {
    const cell = document.getElementById(`climber-cell-${index}`);
    if (!cell) return { x: 0, y: 0 };
    const rect = cell.getBoundingClientRect();
    const container = document.getElementById('climber-grid').getBoundingClientRect();
    return {
        x: (rect.left - container.left) / window.currentBoardScale + rect.width / window.currentBoardScale / 2,
        y: (rect.top - container.top) / window.currentBoardScale + rect.height / window.currentBoardScale / 2
    };
}

function drawChutesAndLadders() {
    const svg = document.getElementById('climber-svg-overlay');
    if (!svg) return;
    
    const grid = document.getElementById('climber-grid');
    svg.setAttribute('viewBox', `0 0 ${grid.offsetWidth} ${grid.offsetHeight}`);
    
    let svgContent = `
        <defs>
            <marker id="arrowhead-up" markerWidth="10" markerHeight="7" refX="9" refY="3.5" orient="auto">
                <polygon points="0 0, 10 3.5, 0 7" fill="#4caf50" />
            </marker>
            <marker id="arrowhead-down" markerWidth="10" markerHeight="7" refX="9" refY="3.5" orient="auto">
                <polygon points="0 0, 10 3.5, 0 7" fill="#f44336" />
            </marker>
        </defs>
    `;
    
    for (let start in climberChutesAndLadders) {
        let end = climberChutesAndLadders[start];
        start = parseInt(start);
        
        let p1 = getCellCenter(start);
        let p2 = getCellCenter(end);
        
        if (p1.x === 0 && p1.y === 0) continue;
        
        const isLadder = end > start;
        const color = isLadder ? '#4caf50' : '#f44336';
        const marker = isLadder ? 'url(#arrowhead-up)' : 'url(#arrowhead-down)';
        
        svgContent += `<line x1="${p1.x}" y1="${p1.y}" x2="${p2.x}" y2="${p2.y}" stroke="${color}" stroke-width="6" stroke-dasharray="8,8" marker-end="${marker}" opacity="0.6" />`;
    }
    
    svg.innerHTML = svgContent;
}

function canRollDice() {
    if (isClimberGameOver || isClimberPendingApproval) return false;
    if (myRole === 'tutor') return true;
    if (studentClimberRole === 'both') return true;
    if (studentClimberRole === '1' && climberCurrentTurn === 1) return true;
    if (studentClimberRole === '2' && climberCurrentTurn === 2) return true;
    return false;
}

function updateClimberUI() {
    const turnDisplay = document.getElementById('climber-turn-display');
    const diceBtn = document.getElementById('climber-dice-btn');
    if (!turnDisplay || !diceBtn) return;
    
    turnDisplay.innerText = climberCurrentTurn === 1 ? 'Player 1 Turn' : 'Player 2 Turn';
    turnDisplay.style.color = climberCurrentTurn === 1 ? climberP1Color : climberP2Color;
    
    if (canRollDice()) {
        diceBtn.disabled = false;
        diceBtn.style.opacity = '1';
        diceBtn.style.cursor = 'pointer';
    } else {
        diceBtn.disabled = true;
        diceBtn.style.opacity = '0.5';
        diceBtn.style.cursor = 'not-allowed';
    }
}

function rollClimberDiceLocal() {
    if (!canRollDice()) return;
    const roll = Math.floor(Math.random() * climberMaxDice) + 1;
    
    if (socket) {
        socket.emit('climberRollDice', { roll, player: climberCurrentTurn });
    }
    
    executeClimberRoll(climberCurrentTurn, roll);
}

function executeClimberRoll(player, roll) {
    isClimberPendingApproval = true;
    updateClimberUI();
    
    const diceResult = document.getElementById('climber-dice-result');
    if (diceResult) {
        diceResult.classList.remove('roll-anim');
        void diceResult.offsetWidth; 
        diceResult.classList.add('roll-anim');
        setTimeout(() => {
            diceResult.innerText = roll;
            diceResult.style.color = player === 1 ? climberP1Color : climberP2Color;
        }, 500);
    }
    
    if (climberDiceTimeout) clearTimeout(climberDiceTimeout);
    climberDiceTimeout = setTimeout(() => {
        climberDiceTimeout = null;
        let oldPos = player === 1 ? climberP1Pos : climberP2Pos;
        let targetPos = oldPos + roll;
        const maxPos = climberActiveWords.length - 1;
        if (targetPos > maxPos) targetPos = maxPos;
        
        pendingClimberMove = { player, oldPos, newPos: targetPos, roll };
        
        if (socket && myRole === 'tutor') {
            socket.emit('climberAttemptMove', pendingClimberMove);
        }
        
        animateTokenHop(player, oldPos, targetPos, () => {
            if (!isClimberPendingApproval) return;
            
            const word = climberActiveWords[targetPos];
            if (word === '❌' || word === '🔄') {
                showSpecialSpaceBanner(word);
                if (myRole === 'tutor') {
                    setTimeout(() => {
                        if (isClimberPendingApproval) verifyClimberTurn(true);
                    }, 1500);
                }
            } else {
                showClimberWordBanner(pendingClimberMove);
            }
        });
    }, 1000);
}

function animateTokenHop(player, start, end, callback) {
    const token = document.getElementById(player === 1 ? 'climber-p1-token' : 'climber-p2-token');
    if (!token) return;
    
    let current = start;
    const interval = setInterval(() => {
        if (current < end) {
            current++;
            moveTokenToCell(token, current, player);
        } else if (current > end) {
            current--;
            moveTokenToCell(token, current, player);
        } else {
            clearInterval(interval);
            climberHopIntervals = climberHopIntervals.filter(id => id !== interval);
            if (callback) callback();
        }
    }, 300);
    climberHopIntervals.push(interval);
}

function moveTokenToCell(token, index, playerNum) {
    let targetId = `climber-cell-${index}`;
    let cell = document.getElementById(targetId);
    if (!cell) {
        token.style.left = playerNum === 1 ? '10px' : '40px';
        token.style.top = '10px';
        return;
    }
    
    const rect = cell.getBoundingClientRect();
    const container = document.getElementById('climber-board-container').getBoundingClientRect();
    
    let x = (rect.left - container.left) / window.currentBoardScale + (rect.width / window.currentBoardScale / 2) - 20;
    let y = (rect.top - container.top) / window.currentBoardScale + (rect.height / window.currentBoardScale / 2) - 20;
    
    if (playerNum === 1) {
        x -= 8; y -= 8;
    } else {
        x += 8; y += 8;
    }
    
    token.style.left = `${x}px`;
    token.style.top = `${y}px`;
}

function updateClimberTokensInstantly() {
    const p1 = document.getElementById('climber-p1-token');
    const p2 = document.getElementById('climber-p2-token');
    
    let p1DisplayPos = climberP1Pos;
    let p2DisplayPos = climberP2Pos;
    
    if (isClimberPendingApproval && pendingClimberMove) {
        if (pendingClimberMove.player === 1) {
            p1DisplayPos = pendingClimberMove.newPos;
        } else {
            p2DisplayPos = pendingClimberMove.newPos;
        }
    }

    if (p1) {
        p1.style.transition = 'none';
        moveTokenToCell(p1, p1DisplayPos, 1);
        setTimeout(() => p1.style.transition = 'all 0.3s ease', 50);
    }
    if (p2) {
        p2.style.transition = 'none';
        moveTokenToCell(p2, p2DisplayPos, 2);
        setTimeout(() => p2.style.transition = 'all 0.3s ease', 50);
    }
}

function showSpecialSpaceBanner(word) {
    const wrapper = document.getElementById('climber-active-board');
    if (!wrapper) return;
    const banner = document.createElement('div');
    banner.id = 'climber-verify-banner';
    banner.className = 'c4-word-banner';
    
    let text = word === '❌' ? 'Skip Turn!' : 'Roll Again!';
    banner.innerText = `${word} ${text}`;
    
    wrapper.insertBefore(banner, wrapper.firstChild);
}

function showClimberWordBanner(move) {
    const wrapper = document.getElementById('climber-active-board');
    if (!wrapper) return;
    
    let existing = document.getElementById('climber-verify-banner');
    if (existing) existing.remove();
    
    const banner = document.createElement('div');
    banner.id = 'climber-verify-banner';
    banner.className = 'c4-word-banner';
    
    const word = climberActiveWords[move.newPos];
    banner.innerText = myRole === 'tutor' ? word : `${word} (Waiting for tutor...)`;
    
    if (myRole === 'tutor') {
        const approveBtn = document.createElement('button');
        approveBtn.className = 'c4-approve-btn';
        approveBtn.innerHTML = '✓';
        approveBtn.onclick = () => {
            banner.remove();
            verifyClimberTurn(true);
        };
        
        const rejectBtn = document.createElement('button');
        rejectBtn.className = 'c4-reject-btn';
        rejectBtn.innerHTML = '✗';
        rejectBtn.onclick = () => {
            banner.remove();
            verifyClimberTurn(false);
        };
        
        banner.appendChild(approveBtn);
        banner.appendChild(rejectBtn);
    }
    
    wrapper.insertBefore(banner, wrapper.firstChild);
}

function verifyClimberTurn(isCorrect) {
    if (!pendingClimberMove) return;
    const data = { ...pendingClimberMove, isCorrect };
    if (typeof socket !== 'undefined' && socket) socket.emit('climberVerifyTurn', data);
    applyClimberVerification(data);
}

function applyClimberVerification(data) {
    if (data.player === 1) climberP1Pos = data.newPos;
    else climberP2Pos = data.newPos;
    
    isClimberPendingApproval = false;
    const banner = document.getElementById('climber-verify-banner');
    if (banner) banner.remove();
    
    if (data.isCorrect) {
        let currentPos = data.newPos;
        
        if (climberChutesAndLadders[currentPos] !== undefined) {
            let nextPos = climberChutesAndLadders[currentPos];
            setTimeout(() => {
                animateTokenHop(data.player, currentPos, nextPos, () => {
                    if (data.player === 1) climberP1Pos = nextPos;
                    else climberP2Pos = nextPos;
                    finishTurn(data.player, nextPos);
                });
            }, 500);
        } else {
            finishTurn(data.player, currentPos);
        }
    } else {
        animateTokenHop(data.player, data.newPos, data.oldPos, () => {
            if (data.player === 1) climberP1Pos = data.oldPos;
            else climberP2Pos = data.oldPos;
            finishTurn(data.player, data.oldPos);
        });
    }
}

function finishTurn(player, pos) {
    if (pos >= climberActiveWords.length - 1) {
        isClimberGameOver = true;
        showClimberWin(player);
        return;
    }
    
    const word = climberActiveWords[pos];
    if (word === '🔄') {
        updateClimberUI();
        return;
    } else if (word === '❌') {
        climberSkipTurn = player;
    }
    
    climberCurrentTurn = player === 1 ? 2 : 1;
    
    if (climberSkipTurn === climberCurrentTurn) {
        climberSkipTurn = 0;
        climberCurrentTurn = climberCurrentTurn === 1 ? 2 : 1;
    }
    
    pendingClimberMove = null;
    updateClimberUI();
}

function showClimberWin(winner) {
    const wrapper = document.getElementById('climber-active-board');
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
    
    const playerName = winner === 1 ? 'Player 1' : 'Player 2';
    const winColor = winner === 1 ? climberP1Color : climberP2Color;
    
    overlay.innerHTML = `
        <h1 style="color: ${winColor}; font-size: 4rem; text-shadow: 1px 1px 10px #fff;">${playerName} Wins!</h1>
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
            window.launchWordClimber();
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
            cleanupClimberResources();
            overlay.remove();
            const wrapper = document.getElementById('climber-active-board');
            if (wrapper) wrapper.remove();
            const tb = document.getElementById('tab-climber');
            if (tb) tb.remove();
            requestTabSwitch('main');
            if (socket) socket.emit('removeGameClimber');
        };

        btnContainer.appendChild(restartBtn);
        btnContainer.appendChild(exitBtn);
        overlay.appendChild(btnContainer);
    }
    
    wrapper.appendChild(overlay);
}

window.registerClimberSocket = function(targetSocket) {
    if (!targetSocket || targetSocket._climberHooked) return;
    targetSocket._climberHooked = true;
    targetSocket.on('spawnGameClimber', (data) => window.buildClimberBoardLocal(data));
    targetSocket.on('climberRollDice', (data) => executeClimberRoll(data.player, data.roll));
    targetSocket.on('climberAttemptMove', (data) => {
        isClimberPendingApproval = true;
        pendingClimberMove = data;
        updateClimberUI();
        
        // Fallback: If browser throttled the token animation (e.g., student tab in background),
        // guarantee the banner still appears after the expected animation duration.
        if (myRole !== 'tutor') {
            setTimeout(() => {
                if (isClimberPendingApproval && !document.getElementById('climber-verify-banner')) {
                    showClimberWordBanner(pendingClimberMove);
                }
            }, (data.roll * 500) + 500);
        }
    });
    targetSocket.on('climberVerifyTurn', (data) => applyClimberVerification(data));
    targetSocket.on('removeGameClimber', () => {
        cleanupClimberResources();
        const wrapper = document.getElementById('climber-active-board');
        if (wrapper) wrapper.remove();
        const tb = document.getElementById('tab-climber');
        if (tb) tb.remove();
        applyTabSwitch('main');
    });
};

window.getClimberState = function() {
    if (!document.getElementById('climber-active-board')) return null;
    return {
        isActive: true,
        totalSquares: climberActiveWords.length,
        words: climberActiveWords,
        turn: climberCurrentTurn,
        studentRole: studentClimberRole,
        p1Color: climberP1Color,
        p2Color: climberP2Color,
        maxDice: climberMaxDice,
        p1Pos: climberP1Pos,
        p2Pos: climberP2Pos,
        chutesMap: climberChutesAndLadders,
        gameOver: isClimberGameOver,
        pendingApproval: isClimberPendingApproval,
        pendingMove: pendingClimberMove,
        skipTurn: typeof climberSkipTurn !== 'undefined' ? climberSkipTurn : 0
    };
};

window.restoreClimberState = function(state) {
    if (!state || !state.isActive) return;
    window.buildClimberBoardLocal(state);
    
    if (typeof climberSkipTurn !== 'undefined') {
        climberSkipTurn = state.skipTurn || 0;
    }
    isClimberGameOver = state.gameOver || false;
    
    if (isClimberGameOver) {
        if (climberP1Pos >= state.totalSquares - 1) showClimberWin(1);
        else if (climberP2Pos >= state.totalSquares - 1) showClimberWin(2);
    }
    
    if (state.pendingApproval && state.pendingMove) {
        isClimberPendingApproval = true;
        pendingClimberMove = state.pendingMove;
        showClimberWordBanner(pendingClimberMove);
    }
};
