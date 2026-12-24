// Custom Board Preset Tabs (Slots 1, 2, 3)
const CUSTOM_BOARD_STORAGE_KEY = 'customBoardPresets';
const CUSTOM_BOARD_SLOTS = [1, 2, 3];
const customBoardOpenState = { 1: false, 2: false, 3: false };
const customBoardNames = { 1: 'Custom 1', 2: 'Custom 2', 3: 'Custom 3' };
const customBoardEditMode = { 1: false, 2: false, 3: false };
const customBoardSnapMode = { 1: false, 2: false, 3: false };
let editingTileTarget = null;

function getCustomBoardSlotForElement(el) {
    if (!el) return null;
    const layer = el.closest('.custom-board-tiles-layer');
    if (!layer || !layer.id) return null;
    const match = layer.id.match(/^custom-board-layer-([1-3])$/);
    return match ? parseInt(match[1], 10) : null;
}

window.isCustomBoardEditModeActive = function(el) {
    const slot = getCustomBoardSlotForElement(el);
    return slot !== null && Boolean(customBoardEditMode[slot]);
};

window.isCustomBoardSnapEnabled = function(el) {
    const slot = getCustomBoardSlotForElement(el);
    return slot !== null && Boolean(customBoardSnapMode[slot]);
};

function openQuickEditTileModal(tileEl) {
    if (myRole !== 'tutor' || !tileEl) return;
    editingTileTarget = tileEl;
    const modal = document.getElementById('cb-edit-tile-modal');
    const textInput = document.getElementById('cb-edit-tile-text');
    const colorSelect = document.getElementById('cb-edit-tile-color');
    const picker = document.getElementById('cb-edit-tile-picker');
    if (!modal || !textInput || !colorSelect || !picker) return;

    textInput.value = tileEl.innerText;
    const tileType = Array.from(tileEl.classList).find(c => ['white', 'green', 'red', 'yellow', 'custom'].includes(c)) || 'white';
    colorSelect.value = tileType;
    const customColor = tileEl.getAttribute('data-custom-color');
    if (tileType === 'custom' && customColor && isValidHexColor(customColor)) {
        picker.value = customColor;
        picker.style.display = 'inline-block';
    } else {
        picker.style.display = tileType === 'custom' ? 'inline-block' : 'none';
    }
    modal.style.display = 'flex';
    textInput.focus();
    textInput.select();
}

function applyTileEditLocal(data) {
    if (!data || typeof data.id !== 'string') return;
    const el = document.getElementById(data.id);
    if (!el) return;
    el.innerText = data.text;
    el.classList.remove('white', 'green', 'red', 'yellow', 'custom', 'wide');
    const type = ['white', 'green', 'red', 'yellow', 'custom'].includes(data.type) ? data.type : 'white';
    el.classList.add(type);
    if (data.isWide) el.classList.add('wide');

    if (type === 'custom' && isValidHexColor(data.customColor)) {
        el.style.backgroundColor = data.customColor;
        el.style.color = getReadableTextColor(data.customColor);
        el.setAttribute('data-custom-color', data.customColor);
    } else {
        el.style.backgroundColor = '';
        el.style.color = '';
        el.removeAttribute('data-custom-color');
    }
}

window.saveQuickEditTile = function() {
    if (myRole !== 'tutor' || !editingTileTarget) return;
    const textInput = document.getElementById('cb-edit-tile-text');
    const colorSelect = document.getElementById('cb-edit-tile-color');
    const picker = document.getElementById('cb-edit-tile-picker');
    const modal = document.getElementById('cb-edit-tile-modal');
    if (!textInput || !colorSelect || !picker) return;

    const newText = textInput.value.trim();
    if (!newText) return showToast('Tile text cannot be empty.', 'error');

    const type = colorSelect.value;
    const customColor = (type === 'custom' && isValidHexColor(picker.value)) ? picker.value : null;
    const payload = {
        id: editingTileTarget.id,
        text: newText,
        type: customColor ? 'custom' : (type === 'custom' ? 'white' : type),
        customColor,
        isWide: newText.length > 3
    };
    applyTileEditLocal(payload);
    if (socket) socket.emit('updateCustomTile', payload);
    editingTileTarget = null;
    if (modal) modal.style.display = 'none';
};

window.deleteEditingTile = function() {
    if (myRole !== 'tutor' || !editingTileTarget) return;
    const id = editingTileTarget.id;
    editingTileTarget.remove();
    if (socket) socket.emit('deleteTile', id);
    editingTileTarget = null;
    const modal = document.getElementById('cb-edit-tile-modal');
    if (modal) modal.style.display = 'none';
};

function loadCustomBoardPresets() {
    const raw = (typeof safeReadJSON === 'function')
        ? safeReadJSON(CUSTOM_BOARD_STORAGE_KEY, {})
        : {};
    const presets = {};
    CUSTOM_BOARD_SLOTS.forEach(slot => {
        const entry = raw[slot];
        presets[slot] = {
            name: (entry && typeof entry.name === 'string' && entry.name.trim())
                ? entry.name.trim().slice(0, 32)
                : `Custom ${slot}`,
            tiles: (entry && Array.isArray(entry.tiles)) ? entry.tiles : []
        };
    });
    return presets;
}

function saveCustomBoardPresets(presets) {
    try {
        localStorage.setItem(CUSTOM_BOARD_STORAGE_KEY, JSON.stringify(presets));
        if (typeof syncTutorDataToServer === 'function') {
            syncTutorDataToServer('customBoardPresets', presets);
        }
    } catch (e) {
        if (typeof showToast === 'function') {
            showToast('Failed to save preset to browser storage.', 'error');
        }
    }
}

function parseCoord(value, fallback) {
    const num = parseFloat(value);
    return Number.isFinite(num) ? num : fallback;
}

function serializeTilesInLayer(layerId, includeHome = true) {
    const layer = document.getElementById(layerId);
    if (!layer) return [];
    return Array.from(layer.querySelectorAll('.tile')).map(t => {
        const x = parseCoord(t.style.left, 100);
        const y = parseCoord(t.style.top, 140);
        const z = parseInt(t.style.zIndex, 10) || 10000;
        const homeX = t.hasAttribute('data-home-x') ? parseCoord(t.getAttribute('data-home-x'), x) : (includeHome ? x : null);
        const homeY = t.hasAttribute('data-home-y') ? parseCoord(t.getAttribute('data-home-y'), y) : (includeHome ? y : null);
        const homeZ = t.hasAttribute('data-home-z') ? parseInt(t.getAttribute('data-home-z'), 10) : (includeHome ? z : null);
        return {
            id: t.id,
            text: t.innerText,
            type: Array.from(t.classList).find(c => ['green', 'red', 'yellow', 'white', 'plus-tile', 'custom'].includes(c)) || 'white',
            customColor: t.getAttribute('data-custom-color') || null,
            isWide: t.classList.contains('wide'),
            isBlind: t.classList.contains('blind'),
            x,
            y,
            zIndex: z,
            homeX,
            homeY,
            homeZ,
            minStart: parseInt(t.getAttribute('data-min-start'), 10) || 1
        };
    });
}

function syncCustomBoardSettingsUI() {
    const presets = loadCustomBoardPresets();
    CUSTOM_BOARD_SLOTS.forEach(slot => {
        const nameInput = document.getElementById(`custom-board-name-${slot}`);
        if (nameInput && !customBoardOpenState[slot]) {
            nameInput.value = presets[slot].name;
            customBoardNames[slot] = presets[slot].name;
        } else if (nameInput) {
            nameInput.value = customBoardNames[slot];
        }

        const btn = document.getElementById(`btn-toggle-custom-${slot}`);
        if (btn) {
            if (customBoardOpenState[slot]) {
                btn.textContent = 'Close';
                btn.style.background = '#e53935';
            } else {
                btn.textContent = 'Open';
                btn.style.background = '#00bcd4';
                btn.style.color = '#000';
            }
            if (customBoardOpenState[slot]) btn.style.color = '#fff';
        }

        const countSpan = document.getElementById(`custom-board-count-${slot}`);
        if (countSpan) {
            const count = presets[slot].tiles.length;
            countSpan.textContent = count === 1 ? '1 tile saved' : `${count} tiles saved`;
        }
    });
}

function updateCustomBoardTabLabel(slot, name) {
    const cleanName = (typeof name === 'string' && name.trim()) ? name.trim().slice(0, 32) : `Custom ${slot}`;
    customBoardNames[slot] = cleanName;
    const tabBtn = document.getElementById(`tab-custom${slot}`);
    if (tabBtn) tabBtn.textContent = cleanName;
    const titleEl = document.getElementById(`custom-board-title-${slot}`);
    if (titleEl) titleEl.textContent = cleanName;
    const nameInput = document.getElementById(`custom-board-name-${slot}`);
    if (nameInput && document.activeElement !== nameInput) nameInput.value = cleanName;
}

function buildCustomBoardDOM(slot, name, tiles) {
    const tabId = `custom${slot}`;
    const containerId = `custom-board-${slot}`;
    const layerId = `custom-board-layer-${slot}`;

    updateCustomBoardTabLabel(slot, name);

    // Ensure tab button exists
    let tabBtn = document.getElementById(`tab-${tabId}`);
    if (!tabBtn) {
        const tabsBar = document.getElementById('tabs-bar');
        if (tabsBar) {
            tabBtn = document.createElement('button');
            tabBtn.id = `tab-${tabId}`;
            tabBtn.className = 'tab-btn';
            tabBtn.textContent = customBoardNames[slot];
            tabBtn.onclick = () => requestTabSwitch(tabId);
            tabsBar.appendChild(tabBtn);
        }
    }

    // Remove previous container if rebuilding
    const existing = document.getElementById(containerId);
    if (existing) existing.remove();

    const boardEl = document.getElementById('board');
    if (!boardEl) return;

    const wrapper = document.createElement('div');
    wrapper.id = containerId;
    wrapper.className = 'custom-board-panel';
    wrapper.style.display = (typeof currentTab !== 'undefined' && currentTab === tabId) ? 'flex' : 'none';

    // Top bar inside the custom board (title + tutor controls)
    const header = document.createElement('div');
    header.className = 'custom-board-header';
    header.setAttribute('data-html2canvas-ignore', 'true');

    const title = document.createElement('span');
    title.id = `custom-board-title-${slot}`;
    title.className = 'custom-board-title';
    title.textContent = customBoardNames[slot];
    header.appendChild(title);

    if (myRole === 'tutor') {
        const controls = document.createElement('div');
        controls.className = 'custom-board-controls';

        const textInput = document.createElement('input');
        textInput.type = 'text';
        textInput.id = `cb-tile-text-${slot}`;
        textInput.placeholder = 'Tile text...';
        textInput.className = 'cb-input';
        textInput.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') addTileToCustomBoard(slot);
        });

        const colorSelect = document.createElement('select');
        colorSelect.id = `cb-tile-color-${slot}`;
        colorSelect.className = 'cb-select';
        [
            ['white', 'White'],
            ['green', 'Green'],
            ['red', 'Red'],
            ['yellow', 'Yellow'],
            ['custom', 'Custom...']
        ].forEach(([val, label]) => {
            const opt = document.createElement('option');
            opt.value = val;
            opt.textContent = label;
            colorSelect.appendChild(opt);
        });

        const colorPicker = document.createElement('input');
        colorPicker.type = 'color';
        colorPicker.id = `cb-tile-picker-${slot}`;
        colorPicker.value = '#00bcd4';
        colorPicker.className = 'cb-color-picker';
        colorPicker.style.display = 'none';
        colorPicker.setAttribute('aria-label', `Custom tile color for board ${slot}`);

        colorSelect.addEventListener('change', () => {
            colorPicker.style.display = colorSelect.value === 'custom' ? 'inline-block' : 'none';
        });

        const addBtn = document.createElement('button');
        addBtn.type = 'button';
        addBtn.textContent = '+ Add Tile';
        addBtn.className = 'cb-btn cb-btn-add';
        addBtn.addEventListener('click', () => addTileToCustomBoard(slot));

        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.id = `cb-btn-edit-${slot}`;
        editBtn.textContent = customBoardEditMode[slot] ? 'Edit: ON' : 'Edit';
        editBtn.title = 'In Edit Mode: double-click a tile to edit it, or toss it to delete it';
        editBtn.className = 'cb-btn cb-btn-mode' + (customBoardEditMode[slot] ? ' active' : '');
        editBtn.addEventListener('click', () => {
            customBoardEditMode[slot] = !customBoardEditMode[slot];
            editBtn.textContent = customBoardEditMode[slot] ? 'Edit: ON' : 'Edit';
            editBtn.classList.toggle('active', customBoardEditMode[slot]);
            if (typeof showToast === 'function') {
                showToast(
                    customBoardEditMode[slot]
                        ? 'Edit Mode ON: Double-click any tile to edit, toss to delete.'
                        : 'Edit Mode OFF: Tossing tiles returns them to saved spot.',
                    'info'
                );
            }
        });

        const snapBtn = document.createElement('button');
        snapBtn.type = 'button';
        snapBtn.id = `cb-btn-snap-${slot}`;
        snapBtn.textContent = customBoardSnapMode[slot] ? 'Grid: ON' : 'Grid';
        snapBtn.title = 'Snap dragged tiles to a 20px grid';
        snapBtn.className = 'cb-btn cb-btn-mode' + (customBoardSnapMode[slot] ? ' active' : '');
        snapBtn.addEventListener('click', () => {
            customBoardSnapMode[slot] = !customBoardSnapMode[slot];
            snapBtn.textContent = customBoardSnapMode[slot] ? 'Grid: ON' : 'Grid';
            snapBtn.classList.toggle('active', customBoardSnapMode[slot]);
            const layerEl = document.getElementById(layerId);
            if (layerEl) layerEl.classList.toggle('snap-grid-on', customBoardSnapMode[slot]);
        });

        const saveBtn = document.createElement('button');
        saveBtn.type = 'button';
        saveBtn.textContent = 'Save Preset';
        saveBtn.className = 'cb-btn cb-btn-save';
        saveBtn.addEventListener('click', () => saveCustomBoardPreset(slot));

        const clearBtn = document.createElement('button');
        clearBtn.type = 'button';
        clearBtn.textContent = 'Clear';
        clearBtn.className = 'cb-btn cb-btn-clear';
        clearBtn.addEventListener('click', () => clearCustomBoard(slot));

        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.textContent = '✕ Close Tab';
        closeBtn.className = 'cb-btn cb-btn-close';
        closeBtn.addEventListener('click', () => closeCustomBoard(slot));

        controls.appendChild(textInput);
        controls.appendChild(colorSelect);
        controls.appendChild(colorPicker);
        controls.appendChild(addBtn);
        controls.appendChild(editBtn);
        controls.appendChild(snapBtn);
        controls.appendChild(saveBtn);
        controls.appendChild(clearBtn);
        controls.appendChild(closeBtn);
        header.appendChild(controls);
    }

    wrapper.appendChild(header);

    const tileLayer = document.createElement('div');
    tileLayer.id = layerId;
    tileLayer.className = 'custom-board-tiles-layer' + (customBoardSnapMode[slot] ? ' snap-grid-on' : '');
    // In Edit Mode, double-clicking a custom board tile opens Quick Edit
    tileLayer.addEventListener('dblclick', (e) => {
        if (myRole !== 'tutor' || !customBoardEditMode[slot]) return;
        const tileEl = e.target.closest('.tile');
        if (tileEl) {
            e.stopPropagation();
            openQuickEditTileModal(tileEl);
        }
    }, true);
    wrapper.appendChild(tileLayer);

    boardEl.appendChild(wrapper);

    // Render saved/synced tiles
    if (Array.isArray(tiles)) {
        tiles.forEach(t => {
            if (!t || typeof t.text !== 'string') return;
            const z = parseInt(t.zIndex, 10) || ++zIndexCounter;
            if (z > zIndexCounter) zIndexCounter = z;
            const tileData = {
                id: (typeof t.id === 'string' && t.id.startsWith('dup-'))
                    ? t.id
                    : 'dup-' + Math.random().toString(36).substr(2, 9),
                text: t.text,
                type: t.type || 'white',
                customColor: t.customColor || null,
                isWide: t.isWide !== undefined ? Boolean(t.isWide) : t.text.length > 3,
                x: typeof t.x === 'number' ? t.x : 100,
                y: typeof t.y === 'number' ? t.y : 140,
                zIndex: z,
                homeX: typeof t.homeX === 'number' ? t.homeX : null,
                homeY: typeof t.homeY === 'number' ? t.homeY : null,
                homeZ: typeof t.homeZ === 'number' ? t.homeZ : null,
                minStart: t.minStart || 1,
                containerId: layerId
            };
            createStandardTile(tileData);
            const el = document.getElementById(tileData.id);
            if (el && tileData.homeX !== null && tileData.homeY !== null) {
                el.setAttribute('data-home-x', tileData.homeX);
                el.setAttribute('data-home-y', tileData.homeY);
                el.setAttribute('data-home-z', tileData.homeZ !== null ? tileData.homeZ : z);
            }
            if (el && t.isBlind) el.classList.add('blind');
        });
    }

    customBoardOpenState[slot] = true;
    syncCustomBoardSettingsUI();
}

function addTileToCustomBoard(slot) {
    if (myRole !== 'tutor') return;
    const textInput = document.getElementById(`cb-tile-text-${slot}`);
    const colorSelect = document.getElementById(`cb-tile-color-${slot}`);
    const colorPicker = document.getElementById(`cb-tile-picker-${slot}`);
    const layerId = `custom-board-layer-${slot}`;
    const layer = document.getElementById(layerId);
    if (!textInput || !colorSelect || !layer) return;

    const text = textInput.value.trim();
    if (!text) return;

    const color = colorSelect.value;
    const customColor = (color === 'custom' && colorPicker && isValidHexColor(colorPicker.value))
        ? colorPicker.value
        : null;

    // Place new tile after the last tile with a clean gap so tiles never touch or overlap
    const existingTiles = layer.querySelectorAll('.tile');
    let nextX = 80;
    let nextY = 80;
    if (existingTiles.length > 0) {
        const lastTile = existingTiles[existingTiles.length - 1];
        const lastLeft = parseCoord(lastTile.style.left, 80);
        const lastTop = parseCoord(lastTile.style.top, 80);
        const lastWidth = lastTile.offsetWidth || 99;
        nextX = lastLeft + lastWidth + 20;
        nextY = lastTop;
        if (nextX > 1700) {
            nextX = 80;
            nextY = lastTop + 75;
        }
    }

    const tileData = {
        id: 'dup-' + Math.random().toString(36).substr(2, 9),
        text,
        type: customColor ? 'custom' : color,
        customColor,
        isWide: text.length > 3,
        x: nextX,
        y: nextY,
        zIndex: ++zIndexCounter,
        minStart: 1,
        containerId: layerId
    };

    createStandardTile(tileData);
    if (socket) socket.emit('createTile', tileData);
    textInput.value = '';
    textInput.focus();
}

function saveCustomBoardPreset(slot) {
    if (myRole !== 'tutor') return;
    const presets = loadCustomBoardPresets();
    const layerId = `custom-board-layer-${slot}`;
    const layer = document.getElementById(layerId);
    const nameInput = document.getElementById(`custom-board-name-${slot}`);
    const newName = (nameInput && nameInput.value.trim()) ? nameInput.value.trim().slice(0, 32) : customBoardNames[slot];

    // Lock every tile's current position as its new saved home position
    if (layer) {
        layer.querySelectorAll('.tile').forEach(t => {
            t.setAttribute('data-home-x', parseCoord(t.style.left, 80));
            t.setAttribute('data-home-y', parseCoord(t.style.top, 80));
            t.setAttribute('data-home-z', parseInt(t.style.zIndex, 10) || 10000);
        });
    }

    const tiles = serializeTilesInLayer(layerId, true);
    presets[slot] = { name: newName, tiles };
    saveCustomBoardPresets(presets);

    updateCustomBoardTabLabel(slot, newName);
    syncCustomBoardSettingsUI();

    if (socket) {
        socket.emit('updateCustomBoardName', { slot, name: newName });
        socket.emit('openCustomBoard', { slot, name: newName, tiles });
    }
    if (typeof showToast === 'function') {
        showToast(`Saved "${newName}" (${tiles.length} tiles)!`, 'success');
    }
}

window.resetCustomBoardLocal = function(slot) {
    const layer = document.getElementById(`custom-board-layer-${slot}`);
    if (!layer) return;
    layer.querySelectorAll('.tile').forEach(tile => {
        if (tile.hasAttribute('data-home-x') && tile.hasAttribute('data-home-y')) {
            tile.style.left = tile.getAttribute('data-home-x') + 'px';
            tile.style.top = tile.getAttribute('data-home-y') + 'px';
            const hz = tile.getAttribute('data-home-z');
            if (hz) tile.style.zIndex = hz;
            tile.classList.remove('blind');
        } else {
            // Remove unsaved temporary/duplicated tiles on reset
            tile.remove();
        }
    });
};

window.resetCustomBoard = function(slot) {
    if (myRole === 'student' && !studentPerms.move) return;
    window.resetCustomBoardLocal(slot);
    if (socket) socket.emit('resetCustomBoard', slot);
};

function clearCustomBoardLocal(slot) {
    const layer = document.getElementById(`custom-board-layer-${slot}`);
    if (layer) layer.innerHTML = '';
}

async function clearCustomBoard(slot) {
    if (myRole !== 'tutor') return;
    const message = `Clear all tiles on "${customBoardNames[slot]}"? (Save Preset first if you want to keep changes.)`;
    const ok = (typeof showConfirmModal === 'function')
        ? await showConfirmModal(message, { title: 'Clear Custom Board', confirmText: 'Clear Tiles', danger: true })
        : confirm(message);
    if (!ok) return;
    clearCustomBoardLocal(slot);
    if (socket) socket.emit('clearCustomBoard', slot);
}

function removeCustomBoardLocal(slot) {
    const container = document.getElementById(`custom-board-${slot}`);
    if (container) container.remove();
    const tabBtn = document.getElementById(`tab-custom${slot}`);
    if (tabBtn) tabBtn.remove();
    customBoardOpenState[slot] = false;
    syncCustomBoardSettingsUI();
    if (typeof currentTab !== 'undefined' && currentTab === `custom${slot}`) {
        applyTabSwitch('main');
    }
}

window.toggleCustomBoard = function(slot) {
    if (myRole !== 'tutor') return;
    if (customBoardOpenState[slot]) {
        closeCustomBoard(slot);
    } else {
        openCustomBoard(slot);
    }
};

window.openCustomBoard = function(slot) {
    if (myRole !== 'tutor') return;
    const presets = loadCustomBoardPresets();
    const nameInput = document.getElementById(`custom-board-name-${slot}`);
    const name = (nameInput && nameInput.value.trim()) ? nameInput.value.trim().slice(0, 32) : presets[slot].name;
    const tiles = presets[slot].tiles;

    // Ensure unique IDs and mark saved positions as each tile's home position
    const freshTiles = tiles.map(t => ({
        ...t,
        id: 'dup-' + Math.random().toString(36).substr(2, 9),
        homeX: typeof t.homeX === 'number' ? t.homeX : (typeof t.x === 'number' ? t.x : 80),
        homeY: typeof t.homeY === 'number' ? t.homeY : (typeof t.y === 'number' ? t.y : 80),
        homeZ: typeof t.homeZ === 'number' ? t.homeZ : (parseInt(t.zIndex, 10) || 10000)
    }));

    buildCustomBoardDOM(slot, name, freshTiles);
    if (socket) {
        socket.emit('openCustomBoard', { slot, name, tiles: freshTiles });
    }
    requestTabSwitch(`custom${slot}`);
};

window.closeCustomBoard = function(slot) {
    if (myRole !== 'tutor') return;
    removeCustomBoardLocal(slot);
    if (socket) socket.emit('closeCustomBoard', slot);
    if (typeof lastPublicTab !== 'undefined' && lastPublicTab === `custom${slot}`) {
        lastPublicTab = 'main';
    }
    requestTabSwitch('main');
};

window.renameCustomBoard = function(slot) {
    if (myRole !== 'tutor') return;
    const nameInput = document.getElementById(`custom-board-name-${slot}`);
    if (!nameInput) return;
    const newName = nameInput.value.trim().slice(0, 32) || `Custom ${slot}`;
    const presets = loadCustomBoardPresets();
    presets[slot].name = newName;
    saveCustomBoardPresets(presets);
    updateCustomBoardTabLabel(slot, newName);
    if (customBoardOpenState[slot] && socket) {
        socket.emit('updateCustomBoardName', { slot, name: newName });
    }
};

window.getCustomBoardsState = function() {
    const result = {};
    CUSTOM_BOARD_SLOTS.forEach(slot => {
        if (customBoardOpenState[slot]) {
            result[slot] = {
                isOpen: true,
                name: customBoardNames[slot],
                tiles: serializeTilesInLayer(`custom-board-layer-${slot}`, false)
            };
        }
    });
    return result;
};

window.restoreCustomBoardsState = function(state) {
    if (!state || typeof state !== 'object') return;
    CUSTOM_BOARD_SLOTS.forEach(slot => {
        const entry = state[slot];
        if (entry && entry.isOpen) {
            buildCustomBoardDOM(slot, entry.name || `Custom ${slot}`, entry.tiles || []);
        }
    });
};

window.registerCustomBoardsSocket = function(targetSocket) {
    if (!targetSocket || targetSocket._customBoardsHooked) return;
    targetSocket._customBoardsHooked = true;

    targetSocket.on('openCustomBoard', (data) => {
        if (!data || !CUSTOM_BOARD_SLOTS.includes(data.slot)) return;
        buildCustomBoardDOM(data.slot, data.name, data.tiles || []);
    });

    targetSocket.on('closeCustomBoard', (slot) => {
        if (!CUSTOM_BOARD_SLOTS.includes(slot)) return;
        removeCustomBoardLocal(slot);
    });

    targetSocket.on('clearCustomBoard', (slot) => {
        if (!CUSTOM_BOARD_SLOTS.includes(slot)) return;
        clearCustomBoardLocal(slot);
    });

    targetSocket.on('resetCustomBoard', (slot) => {
        if (!CUSTOM_BOARD_SLOTS.includes(slot)) return;
        window.resetCustomBoardLocal(slot);
    });

    targetSocket.on('updateCustomTile', (data) => {
        applyTileEditLocal(data);
    });

    targetSocket.on('updateCustomBoardName', (data) => {
        if (!data || !CUSTOM_BOARD_SLOTS.includes(data.slot)) return;
        updateCustomBoardTabLabel(data.slot, data.name);
    });
};

document.addEventListener('DOMContentLoaded', () => {
    syncCustomBoardSettingsUI();
});
