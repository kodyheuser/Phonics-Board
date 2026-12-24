// Flash Card Logic
let flashcardWords = [];
let flashcardCurrentIndex = 0;
let flashcardMissedWords = [];
let flashcardEndTime = null;
let flashcardStartTime = 0;
let flashcardFirstTryMisses = [];
let flashcardTimerInterval = null;
let flashcardIsNextLevel = false;

window.launchFlashcard = function(missedOnly = false, customMissedWords = []) {
    try {
        if (myRole !== 'tutor') { alert('Not a tutor!'); return; }
        
        if (missedOnly) {
            flashcardWords = [...customMissedWords];
        } else {
            const checkedBoxes = Array.from(document.querySelectorAll('#flashcard-list-checkboxes input:checked')).map(cb => cb.value);
            let wordSource = [];
            
            checkedBoxes.forEach(listName => {
                if (PresetWordLists[listName]) {
                    wordSource = wordSource.concat(PresetWordLists[listName]);
                }
            });

            const cw = document.getElementById('flashcard-custom-words').value;
            if (cw) {
                const customWords = cw.split(',').map(w => w.trim()).filter(w => w);
                wordSource = wordSource.concat(customWords);
            }
            
            if (wordSource.length === 0) {
                alert('Please select at least one word list or enter custom words.');
                return;
            }
            
            // Shuffle words
            for (let i = wordSource.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                [wordSource[i], wordSource[j]] = [wordSource[j], wordSource[i]];
            }
            flashcardWords = wordSource;
        }

        flashcardCurrentIndex = 0;
        flashcardMissedWords = [];
        flashcardIsNextLevel = missedOnly;
        flashcardStartTime = Date.now();
        if (!missedOnly) flashcardFirstTryMisses = [];
        const speedCb = document.getElementById('flashcard-speed-mode');
        flashcardEndTime = speedCb && speedCb.checked && !missedOnly ? Date.now() + 60000 : null;
        
        const modal = document.getElementById('flashcard-menu-modal');
        if (modal) modal.style.display = 'none';
        
        const gameData = {
            words: flashcardWords,
            currentIndex: flashcardCurrentIndex,
            missedWords: flashcardMissedWords,
            endTime: flashcardEndTime,
            startTime: flashcardStartTime,
            firstTryMisses: flashcardFirstTryMisses,
            isNextLevel: flashcardIsNextLevel
        };
        
        if (socket) socket.emit('spawnGameFlashcard', gameData);
        buildFlashcardBoardLocal(gameData);
        
    } catch (e) {
        console.error("Error launching Flash Cards", e);
    }
};

function buildFlashcardBoardLocal(data) {
    flashcardWords = data.words || [];
    flashcardCurrentIndex = data.currentIndex || 0;
    flashcardMissedWords = data.missedWords || [];
    flashcardEndTime = data.endTime || null;
    flashcardStartTime = data.startTime || Date.now();
    flashcardFirstTryMisses = data.firstTryMisses || [];
    flashcardIsNextLevel = data.isNextLevel || false;
    
    let tabBtn = document.getElementById('tab-flashcard');
    if (!tabBtn) {
        tabBtn = document.createElement('button');
        tabBtn.id = 'tab-flashcard';
        tabBtn.className = 'tab-btn';
        tabBtn.innerText = 'Flash Cards';
        tabBtn.onclick = () => requestTabSwitch('flashcard');
        document.getElementById('tabs-bar').appendChild(tabBtn);
    }
    requestTabSwitch('flashcard');
    
    let tabContent = document.getElementById('flashcard-tab-content');
    if (!tabContent) {
        tabContent = document.createElement('div');
        tabContent.id = 'flashcard-tab-content';
        tabContent.className = 'tab-content';
        tabContent.style.height = '100%';
        tabContent.style.display = 'flex';
        tabContent.style.flexDirection = 'column';
        tabContent.style.alignItems = 'center';
        tabContent.style.justifyContent = 'center';
        tabContent.style.position = 'relative';
        tabContent.style.zIndex = '10';
        document.getElementById('board').appendChild(tabContent);
    }
    
    renderFlashcardUI();
}

function renderFlashcardUI() {
    const tabContent = document.getElementById('flashcard-tab-content');
    if (!tabContent) return;
    tabContent.innerHTML = '';

    if (flashcardTimerInterval) {
        clearInterval(flashcardTimerInterval);
        flashcardTimerInterval = null;
    }

    const header = document.createElement('div');
    header.style.position = 'absolute';
    header.style.top = '10px';
    header.style.right = '10px';
    header.style.display = 'flex';
    header.style.gap = '10px';
    
    if (myRole === 'tutor') {
        const closeBtn = document.createElement('button');
        closeBtn.innerText = '✕ Close Game';
        closeBtn.style.background = '#f44336';
        closeBtn.style.color = 'white';
        closeBtn.style.border = 'none';
        closeBtn.style.padding = '5px 10px';
        closeBtn.style.borderRadius = '4px';
        closeBtn.style.cursor = 'pointer';
        closeBtn.onclick = closeFlashcard;
        header.appendChild(closeBtn);
    }
    tabContent.appendChild(header);

    if (flashcardEndTime) {
        const timerDisplay = document.createElement('div');
        timerDisplay.style.position = 'absolute';
        timerDisplay.style.top = '20px';
        timerDisplay.style.left = '20px';
        timerDisplay.style.fontSize = '32px';
        timerDisplay.style.color = '#ffeb3b';
        timerDisplay.style.fontWeight = 'bold';
        timerDisplay.style.textShadow = '0 2px 4px rgba(0,0,0,0.5)';
        tabContent.appendChild(timerDisplay);

        const updateTimer = () => {
            const now = Date.now();
            const remaining = Math.max(0, flashcardEndTime - now);
            const secs = Math.ceil(remaining / 1000);
            timerDisplay.innerText = `⏱ ${secs}s`;
            
            if (remaining <= 0) {
                clearInterval(flashcardTimerInterval);
                renderFlashcardEndScreen(tabContent, true);
            }
        };
        updateTimer();
        flashcardTimerInterval = setInterval(updateTimer, 1000);
    }

    if (flashcardCurrentIndex >= flashcardWords.length) {
        renderFlashcardEndScreen(tabContent, false);
        return;
    }

    const currentWord = flashcardWords[flashcardCurrentIndex];

    const wordContainer = document.createElement('div');
    wordContainer.id = 'flashcard-word-display';
    wordContainer.style.fontSize = '120px';
    wordContainer.style.color = '#222';
    wordContainer.style.background = '#f9f9f9';
    wordContainer.style.padding = '40px 80px';
    wordContainer.style.borderRadius = '16px';
    wordContainer.style.boxShadow = '0 10px 30px rgba(0,0,0,0.5), inset 0 0 0 2px rgba(255,255,255,0.2)';
    wordContainer.style.fontWeight = 'bold';
    wordContainer.style.textAlign = 'center';
    wordContainer.style.marginBottom = '40px';
    wordContainer.style.userSelect = 'none';
    wordContainer.style.wordBreak = 'break-word';
    wordContainer.style.minWidth = '400px';
    wordContainer.style.position = 'relative';
    wordContainer.style.zIndex = '10';
    wordContainer.innerText = currentWord;
    tabContent.appendChild(wordContainer);

    if (myRole === 'tutor') {
        const controlsContainer = document.createElement('div');
        controlsContainer.style.display = 'flex';
        controlsContainer.style.gap = '20px';

        const correctBtn = document.createElement('button');
        correctBtn.innerText = '✔️ Correct';
        correctBtn.className = 'flashcard-btn correct';
        correctBtn.onclick = () => handleFlashcardAction('correct');

        const incorrectBtn = document.createElement('button');
        incorrectBtn.innerText = '❌ Incorrect';
        incorrectBtn.className = 'flashcard-btn incorrect';
        incorrectBtn.onclick = () => handleFlashcardAction('incorrect');

        controlsContainer.appendChild(correctBtn);
        controlsContainer.appendChild(incorrectBtn);
        tabContent.appendChild(controlsContainer);
        
        const hintContainer = document.createElement('div');
        hintContainer.style.display = 'flex';
        hintContainer.style.gap = '10px';
        hintContainer.style.marginTop = '20px';

        const hintInput = document.createElement('input');
        hintInput.type = 'text';
        hintInput.placeholder = 'Type to highlight...';
        hintInput.style.padding = '10px';
        hintInput.style.fontSize = '18px';
        hintInput.style.borderRadius = '8px';
        hintInput.style.border = '1px solid #ccc';
        hintInput.style.width = '200px';
        
        const hintBtn = document.createElement('button');
        hintBtn.innerText = '💡 Hint';
        hintBtn.style.padding = '10px 20px';
        hintBtn.style.fontSize = '18px';
        hintBtn.style.background = '#2196f3';
        hintBtn.style.color = 'white';
        hintBtn.style.border = 'none';
        hintBtn.style.borderRadius = '8px';
        hintBtn.style.cursor = 'pointer';
        if (hintBtn) {
            hintBtn.onclick = () => {
                const txt = hintInput.value.trim();
                if (txt) {
                    applyFlashcardHintLocal(txt);
                    if (socket) socket.emit('flashcardApplyHint', { hintText: txt });
                }
            };
        }

        hintContainer.appendChild(hintInput);
        hintContainer.appendChild(hintBtn);
        tabContent.appendChild(hintContainer);
        
        const progress = document.createElement('div');
        progress.style.marginTop = '20px';
        progress.style.color = '#bbb';
        progress.innerText = `Word ${flashcardCurrentIndex + 1} of ${flashcardWords.length} | Missed: ${flashcardMissedWords.length}`;
        tabContent.appendChild(progress);
    }
}

function applyFlashcardHintLocal(hintText) {
    const wordDisplay = document.getElementById('flashcard-word-display');
    if (!wordDisplay || typeof hintText !== 'string' || !hintText) return;
    
    const word = flashcardWords[flashcardCurrentIndex];
    if (typeof word !== 'string' || !word) return;

    const escaped = hintText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(${escaped})`, 'gi');
    const parts = word.split(regex);

    wordDisplay.textContent = '';
    parts.forEach((part, idx) => {
        if (idx % 2 === 1) {
            const span = document.createElement('span');
            span.style.color = '#e91e63';
            span.textContent = part;
            wordDisplay.appendChild(span);
        } else if (part) {
            wordDisplay.appendChild(document.createTextNode(part));
        }
    });
}

function renderFlashcardEndScreen(container, isTimeUp = false) {
    if (flashcardTimerInterval) {
        clearInterval(flashcardTimerInterval);
        flashcardTimerInterval = null;
    }
    
    container.innerHTML = '';
    
    if (myRole === 'tutor') {
        const header = document.createElement('div');
        header.style.position = 'absolute';
        header.style.top = '10px';
        header.style.right = '10px';
        
        const closeBtn = document.createElement('button');
        closeBtn.innerText = '✕ Close Game';
        closeBtn.style.background = '#f44336';
        closeBtn.style.color = 'white';
        closeBtn.style.border = 'none';
        closeBtn.style.padding = '5px 10px';
        closeBtn.style.borderRadius = '4px';
        closeBtn.style.cursor = 'pointer';
        closeBtn.onclick = closeFlashcard;
        header.appendChild(closeBtn);
        container.appendChild(header);
    }

    const msg = document.createElement('h2');
    msg.style.color = 'white';
    msg.style.fontSize = '40px';
    
    msg.innerText = isTimeUp ? "⏱ Time's Up! ⏱" : (flashcardMissedWords.length > 0 ? `Level Complete! ${flashcardMissedWords.length} words missed.` : '🎉 Congratulations! All words correct! 🎉');
    container.appendChild(msg);
    
    const elapsed = Math.floor((Date.now() - flashcardStartTime) / 1000);
    const timeStats = document.createElement('p');
    timeStats.style.color = '#aaa';
    timeStats.style.fontSize = '20px';
    timeStats.innerText = `Total time: ${elapsed}s | Correct: ${flashcardCurrentIndex - flashcardMissedWords.length}/${flashcardCurrentIndex}`;
    container.appendChild(timeStats);

    if (myRole === 'tutor') {
        if (flashcardFirstTryMisses.length > 0 && typeof recordMissedFlashcardWords === 'function') {
            recordMissedFlashcardWords(flashcardFirstTryMisses);
        }
        const btnContainer = document.createElement('div');
        btnContainer.style.display = 'flex';
        btnContainer.style.gap = '10px';
        btnContainer.style.marginTop = '20px';

        if (flashcardFirstTryMisses.length > 0) {
            const copyBtn = document.createElement('button');
            copyBtn.innerText = '📋 Copy Missed Words';
            copyBtn.style.padding = '15px 30px';
            copyBtn.style.fontSize = '20px';
            copyBtn.style.background = '#2196f3';
            copyBtn.style.border = 'none';
            copyBtn.style.borderRadius = '8px';
            copyBtn.style.cursor = 'pointer';
            copyBtn.onclick = () => {
                const missedText = flashcardFirstTryMisses.join(', ');
                if (typeof copyTextSafe === 'function') {
                    copyTextSafe(missedText, 'Missed words copied!');
                    copyBtn.innerText = '✔️ Copied!';
                    setTimeout(() => { copyBtn.innerText = '📋 Copy Missed Words'; }, 2000);
                } else if (navigator.clipboard) {
                    navigator.clipboard.writeText(missedText).then(() => {
                        copyBtn.innerText = '✔️ Copied!';
                        setTimeout(() => { copyBtn.innerText = '📋 Copy Missed Words'; }, 2000);
                    }).catch(() => {});
                }
            };
            btnContainer.appendChild(copyBtn);
        }

        if (flashcardMissedWords.length > 0 && !isTimeUp) {
            const nextLvlBtn = document.createElement('button');
            nextLvlBtn.innerText = 'Start Next Level (Missed Words)';
            nextLvlBtn.style.padding = '15px 30px';
            nextLvlBtn.style.fontSize = '20px';
            nextLvlBtn.style.background = '#ff9800';
            nextLvlBtn.style.border = 'none';
            nextLvlBtn.style.borderRadius = '8px';
            nextLvlBtn.style.cursor = 'pointer';
            nextLvlBtn.onclick = () => {
                const missed = [...flashcardMissedWords];
                for (let i = missed.length - 1; i > 0; i--) {
                    const j = Math.floor(Math.random() * (i + 1));
                    [missed[i], missed[j]] = [missed[j], missed[i]];
                }
                window.launchFlashcard(true, missed);
            };
            btnContainer.appendChild(nextLvlBtn);
        }

        const restartBtn = document.createElement('button');
        restartBtn.innerText = 'Restart (Same Lists)';
        restartBtn.style.padding = '15px 30px';
        restartBtn.style.fontSize = '20px';
        restartBtn.style.background = '#4caf50';
        restartBtn.style.border = 'none';
        restartBtn.style.borderRadius = '8px';
        restartBtn.style.cursor = 'pointer';
        restartBtn.onclick = () => window.launchFlashcard();
        
        btnContainer.appendChild(restartBtn);
        container.appendChild(btnContainer);
    }
}

function handleFlashcardAction(action) {
    if (myRole !== 'tutor') return;
    
    if (action === 'incorrect') {
        const word = flashcardWords[flashcardCurrentIndex];
        flashcardMissedWords.push(word);
        if (!flashcardIsNextLevel && !flashcardFirstTryMisses.includes(word)) {
            flashcardFirstTryMisses.push(word);
        }
    }
    
    flashcardCurrentIndex++;
    
    const updateData = {
        currentIndex: flashcardCurrentIndex,
        missedWords: flashcardMissedWords,
        firstTryMisses: flashcardFirstTryMisses
    };
    
    if (socket) socket.emit('flashcardUpdateState', updateData);
    
    renderFlashcardUI();
}

function closeFlashcard() {
    if (myRole !== 'tutor') return;
    if (socket) socket.emit('removeGameFlashcard');
    removeFlashcardLocal();
}

function removeFlashcardLocal() {
    if (flashcardTimerInterval) {
        clearInterval(flashcardTimerInterval);
        flashcardTimerInterval = null;
    }
    const tabBtn = document.getElementById('tab-flashcard');
    if (tabBtn) tabBtn.remove();
    const tabContent = document.getElementById('flashcard-tab-content');
    if (tabContent) tabContent.remove();
    
    flashcardWords = [];
    flashcardCurrentIndex = 0;
    flashcardMissedWords = [];
    
    applyTabSwitch('main');
}

window.registerFlashcardSocket = function(targetSocket) {
    if (!targetSocket || targetSocket._flashcardHooked) return;
    targetSocket._flashcardHooked = true;

    targetSocket.on('spawnGameFlashcard', (data) => {
        buildFlashcardBoardLocal(data);
    });

    targetSocket.on('flashcardUpdateState', (data) => {
        flashcardCurrentIndex = data.currentIndex;
        flashcardMissedWords = data.missedWords;
        if (data.firstTryMisses) flashcardFirstTryMisses = data.firstTryMisses;
        renderFlashcardUI();
    });

    targetSocket.on('flashcardApplyHint', (data) => {
        applyFlashcardHintLocal(data.hintText);
    });

    targetSocket.on('removeGameFlashcard', () => {
        removeFlashcardLocal();
    });
};

window.getFlashcardState = function() {
    if (!document.getElementById('flashcard-tab-content')) return null;
    return {
        isActive: true,
        words: flashcardWords,
        currentIndex: flashcardCurrentIndex,
        missedWords: flashcardMissedWords,
        endTime: flashcardEndTime,
        startTime: flashcardStartTime,
        firstTryMisses: flashcardFirstTryMisses,
        isNextLevel: flashcardIsNextLevel
    };
};

window.restoreFlashcardState = function(state) {
    if (!state || !state.isActive) return;
    buildFlashcardBoardLocal(state);
};
