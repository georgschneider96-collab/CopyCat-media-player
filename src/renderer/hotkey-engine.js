// src/renderer/hotkey-engine.js
// Keyboard Shortcuts, Action Definitions, Tuning Settings & Keybinding Configurator for CopyCat Media Player
// Universal Module Definition: Runs in Browser / Electron Renderer and Node.js Test Runner

(() => {
  'use strict';

  const DEFAULT_HOTKEY_SETTINGS = {
    volumeStep: 5,        // 1% to 25%
    seekSmallSec: 5,      // 1s to 60s
    seekLargeSec: 15,     // 5s to 300s
    speedStep: 0.10       // 0.01x to 0.50x
  };

  const ACTION_DEFINITIONS = [
    { id: 'togglePlay', label: 'Play / Pause', category: 'Playback', defaults: ['Space', 'KeyK'] },
    { id: 'toggleFullscreen', label: 'Toggle Fullscreen', category: 'Playback', defaults: ['KeyF'] },
    { id: 'seekBackward', label: 'Seek Backward (Small)', category: 'Seek', defaults: ['ArrowLeft'] },
    { id: 'seekForward', label: 'Seek Forward (Small)', category: 'Seek', defaults: ['ArrowRight'] },
    { id: 'seekBackwardLarge', label: 'Seek Backward (Large)', category: 'Seek', defaults: ['Shift+ArrowLeft'] },
    { id: 'seekForwardLarge', label: 'Seek Forward (Large)', category: 'Seek', defaults: ['Shift+ArrowRight'] },
    { id: 'volumeUp', label: 'Volume Up', category: 'Audio', defaults: ['ArrowUp'] },
    { id: 'volumeDown', label: 'Volume Down', category: 'Audio', defaults: ['ArrowDown'] },
    { id: 'mute', label: 'Mute / Unmute', category: 'Audio', defaults: ['KeyM'] },
    { id: 'speedDown', label: 'Speed Down', category: 'Playback', defaults: ['BracketLeft'] },
    { id: 'speedUp', label: 'Speed Up', category: 'Playback', defaults: ['BracketRight'] },
    { id: 'speedReset', label: 'Reset Speed (1.0x)', category: 'Playback', defaults: ['Backspace'] },
    { id: 'nextTrack', label: 'Next Video', category: 'Navigation', defaults: ['KeyN'] },
    { id: 'prevTrack', label: 'Previous Video', category: 'Navigation', defaults: ['KeyP'] },
    { id: 'toggleSub', label: 'Toggle Subtitles', category: 'Subtitles', defaults: ['KeyC'] },
    { id: 'cycleAudioTrack', label: 'Cycle Audio Track (Dual Audio)', category: 'Audio', defaults: ['KeyB'] },
    { id: 'addBookmark', label: 'Add Bookmark', category: 'Bookmarks', defaults: ['Ctrl+KeyB', 'Shift+KeyB'] },
    { id: 'snapshot', label: 'Save Snapshot (PNG)', category: 'Tools', defaults: ['Shift+KeyS'] },
    { id: 'cycleAspect', label: 'Cycle Aspect Ratio', category: 'Playback', defaults: ['KeyZ', 'KeyA'] },
    { id: 'openFile', label: 'Open File', category: 'File', defaults: ['Ctrl+KeyO'] },
    { id: 'openFolder', label: 'Open Folder', category: 'File', defaults: ['Ctrl+KeyF'] },
    { id: 'queueFiles', label: 'Enqueue Files', category: 'File', defaults: ['Ctrl+Shift+KeyO'] },
    { id: 'openStream', label: 'Open Network Stream', category: 'File', defaults: ['Ctrl+KeyN'] },
    { id: 'toggleSettings', label: 'Open Settings', category: 'System', defaults: ['Ctrl+KeyP'] },
    { id: 'toggleTheme', label: 'Toggle Dark / Light Theme', category: 'Interface', defaults: ['KeyT'] },
    { id: 'stepFrameForward', label: 'Step 1 Frame Forward', category: 'Playback', defaults: ['Period'] },
    { id: 'stepFrameBackward', label: 'Step 1 Frame Backward', category: 'Playback', defaults: ['Comma'] },
    { id: 'toggleAbLoop', label: 'Set / Clear A-B Loop Point', category: 'Playback', defaults: ['KeyL'] },
    { id: 'clearAbLoop', label: 'Clear A-B Loop', category: 'Playback', defaults: ['Shift+KeyL'] },
    { id: 'cycleRepeat', label: 'Cycle Repeat (Off / All / One)', category: 'Navigation', defaults: ['KeyR'] },
    { id: 'toggleShuffle', label: 'Toggle Shuffle Queue', category: 'Navigation', defaults: ['KeyS'] },
    { id: 'toggleNightMode', label: 'Toggle Night Mode (DRC)', category: 'Audio', defaults: ['KeyH'] },
    { id: 'toggleGhostMode', label: 'Toggle Ghost Window Mode', category: 'Interface', defaults: ['KeyG'] },
    { id: 'snapshotClipboard', label: 'Copy Snapshot to Clipboard', category: 'Tools', defaults: ['Alt+KeyS'] },
    { id: 'skipIntroCredits', label: 'Skip Intro / Outro / Segment', category: 'Playback', defaults: ['Tab'] },
    { id: 'nextChapter', label: 'Next Chapter', category: 'Navigation', defaults: ['PageDown', 'Ctrl+ArrowRight'] },
    { id: 'prevChapter', label: 'Previous Chapter', category: 'Navigation', defaults: ['PageUp', 'Ctrl+ArrowLeft'] },
    { id: 'toggleStopAfterCurrent', label: 'Stop After Current Episode', category: 'Playback', defaults: ['KeyE'] },
    { id: 'bossKey', label: 'Boss Key (Mute & Minimize)', category: 'System', defaults: ['F12'] }
  ];

  let currentRecordingState = null; // { actionId, index }

  /**
   * Retrieves definition for a given action ID
   * @param {string} actionId
   * @returns {object|null}
   */
  function getActionDefinition(actionId) {
    if (!actionId) return null;
    return ACTION_DEFINITIONS.find((def) => def.id === actionId) || null;
  }

  /**
   * Deep clones the default keybinding dictionary
   * @returns {Object<string, Array<string>>}
   */
  function cloneDefaultKeybindings() {
    const kb = {};
    for (const def of ACTION_DEFINITIONS) {
      kb[def.id] = [...def.defaults];
    }
    return kb;
  }

  /**
   * Normalizes a KeyboardEvent into a canonical combo string or null if modifier-only
   * @param {KeyboardEvent|object} e
   * @returns {string|null}
   */
  function normalizeKeyCombo(e) {
    if (!e || typeof e !== 'object') return null;
    if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) {
      return null;
    }
    const parts = [];
    if (e.ctrlKey) parts.push('Ctrl');
    if (e.altKey) parts.push('Alt');
    if (e.shiftKey) parts.push('Shift');
    if (e.code) {
      parts.push(e.code);
    } else if (e.key) {
      parts.push(e.key);
    }
    return parts.join('+');
  }

  /**
   * Formats a raw combo string into a human-friendly label
   * @param {string} combo
   * @returns {string}
   */
  function formatKeyCombo(combo) {
    if (!combo) return '';
    return String(combo)
      .replace(/Key([A-Z0-9])/g, '$1')
      .replace(/Digit([0-9])/g, '$1')
      .replace(/ArrowLeft/g, 'Left')
      .replace(/ArrowRight/g, 'Right')
      .replace(/ArrowUp/g, 'Up')
      .replace(/ArrowDown/g, 'Down')
      .replace(/BracketLeft/g, '[')
      .replace(/BracketRight/g, ']')
      .replace(/Backslash/g, '\\')
      .replace(/Slash/g, '/')
      .replace(/Period/g, '.')
      .replace(/Comma/g, ',')
      .replace(/Semicolon/g, ';')
      .replace(/Quote/g, "'")
      .replace(/Minus/g, '-')
      .replace(/Equal/g, '=');
  }

  /**
   * Finds the actionId mapped to a key combination
   * @param {Object<string, Array<string>>} keybindings
   * @param {string} combo
   * @returns {string|null}
   */
  function findActionForCombo(keybindings, combo) {
    if (!keybindings || typeof keybindings !== 'object' || !combo) return null;
    for (const [actionId, keys] of Object.entries(keybindings)) {
      if (Array.isArray(keys) && keys.includes(combo)) {
        return actionId;
      }
    }
    return null;
  }

  /**
   * Binds a key combo to an action while preventing collisions across keybindings
   * @param {Object<string, Array<string>>} keybindings
   * @param {string} actionId
   * @param {number} index
   * @param {string} combo
   * @returns {{success: boolean, displacedActionId: string|null, combo: string}}
   */
  function bindKeyCombo(keybindings, actionId, index, combo) {
    if (!keybindings || typeof keybindings !== 'object' || !actionId || !combo) {
      return { success: false, displacedActionId: null, combo: '' };
    }

    let displacedActionId = null;
    // Prevent collisions: remove this combo if mapped to another action
    for (const act of Object.keys(keybindings)) {
      if (Array.isArray(keybindings[act]) && keybindings[act].includes(combo)) {
        if (act !== actionId) {
          displacedActionId = act;
        }
        keybindings[act] = keybindings[act].filter((c) => c !== combo);
      }
    }

    if (!Array.isArray(keybindings[actionId])) {
      keybindings[actionId] = [];
    }

    const idx = Number.isInteger(index) ? index : keybindings[actionId].length;
    if (idx >= 0 && idx < keybindings[actionId].length) {
      keybindings[actionId][idx] = combo;
    } else {
      keybindings[actionId].push(combo);
    }

    return { success: true, displacedActionId, combo };
  }

  /**
   * Unbinds a key combo at a specified index for an action
   * @param {Object<string, Array<string>>} keybindings
   * @param {string} actionId
   * @param {number} index
   * @returns {boolean}
   */
  function unbindKeyCombo(keybindings, actionId, index) {
    if (!keybindings || !Array.isArray(keybindings[actionId])) return false;
    if (index >= 0 && index < keybindings[actionId].length) {
      keybindings[actionId].splice(index, 1);
      return true;
    }
    return false;
  }

  /**
   * Gets active shortcut recording state
   * @returns {object|null}
   */
  function getRecordingState() {
    return currentRecordingState;
  }

  /**
   * Sets active shortcut recording state
   * @param {object|null} state
   */
  function setRecordingState(state) {
    currentRecordingState = (state && typeof state === 'object' && state.actionId)
      ? { actionId: state.actionId, index: Number.isInteger(state.index) ? state.index : 0 }
      : null;
  }

  /**
   * Cancels active shortcut recording
   */
  function cancelRecording() {
    currentRecordingState = null;
  }

  /**
   * Populates tuning input fields from state.hotkeySettings
   * @param {object} elements
   * @param {object} state
   */
  function syncHotkeyInputsUI(elements, state) {
    if (!state) return;
    if (!state.hotkeySettings) state.hotkeySettings = { ...DEFAULT_HOTKEY_SETTINGS };
    const el = elements || {};
    if (el.inpTuneVol) el.inpTuneVol.value = state.hotkeySettings.volumeStep;
    if (el.inpTuneSeekSmall) el.inpTuneSeekSmall.value = state.hotkeySettings.seekSmallSec;
    if (el.inpTuneSeekLarge) el.inpTuneSeekLarge.value = state.hotkeySettings.seekLargeSec;
    if (el.inpTuneSpeed) el.inpTuneSpeed.value = Number(state.hotkeySettings.speedStep).toFixed(2);
  }

  /**
   * Renders the interactive hotkeys configuration table into hotkeysTableContainer
   * @param {object|HTMLElement} elements
   * @param {object} state
   * @param {object} [callbacks={}]
   */
  function renderHotkeysTable(elements, state, callbacks = {}) {
    const container = (elements && elements.hotkeysTableContainer)
      ? elements.hotkeysTableContainer
      : elements;

    if (!container || typeof document === 'undefined') return;
    container.innerHTML = '';

    if (!state) return;
    if (!state.keybindings) {
      state.keybindings = cloneDefaultKeybindings();
    }

    const recState = currentRecordingState;

    function triggerRender() {
      if (typeof callbacks.onRender === 'function') {
        callbacks.onRender();
      } else {
        renderHotkeysTable(elements, state, callbacks);
      }
    }

    ACTION_DEFINITIONS.forEach((def) => {
      const row = document.createElement('div');
      row.className = 'hotkey-row';

      const labelWrap = document.createElement('div');
      labelWrap.className = 'hotkey-label';

      const catBadge = document.createElement('span');
      catBadge.className = 'hotkey-cat-badge';
      catBadge.textContent = def.category;

      const titleSpan = document.createElement('span');
      titleSpan.textContent = def.label;

      labelWrap.appendChild(catBadge);
      labelWrap.appendChild(titleSpan);

      const badgeList = document.createElement('div');
      badgeList.className = 'hotkey-badge-list';

      const keys = state.keybindings[def.id] || [];

      keys.forEach((keyCombo, idx) => {
        const badgeWrap = document.createElement('div');
        badgeWrap.style.display = 'inline-flex';
        badgeWrap.style.alignItems = 'center';

        const badge = document.createElement('span');
        badge.className = 'hotkey-badge';
        const isThisRecording = recState && recState.actionId === def.id && recState.index === idx;
        if (isThisRecording) {
          badge.classList.add('recording');
          badge.textContent = 'Press key...';
        } else {
          badge.textContent = formatKeyCombo(keyCombo);
        }

        badge.title = 'Click to record a new key combination';
        badge.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (currentRecordingState && currentRecordingState.actionId === def.id && currentRecordingState.index === idx) {
            currentRecordingState = null;
          } else {
            currentRecordingState = { actionId: def.id, index: idx };
          }
          if (typeof callbacks.onRecordingChange === 'function') {
            callbacks.onRecordingChange(currentRecordingState);
          }
          triggerRender();
        });

        const clearBtn = document.createElement('button');
        clearBtn.type = 'button';
        clearBtn.className = 'hotkey-clear-btn';
        clearBtn.title = 'Remove shortcut';
        clearBtn.innerHTML = '&#215;';
        clearBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          unbindKeyCombo(state.keybindings, def.id, idx);
          if (currentRecordingState && currentRecordingState.actionId === def.id) {
            currentRecordingState = null;
            if (typeof callbacks.onRecordingChange === 'function') {
              callbacks.onRecordingChange(null);
            }
          }
          if (typeof callbacks.onSave === 'function') callbacks.onSave();
          triggerRender();
        });

        badgeWrap.appendChild(badge);
        badgeWrap.appendChild(clearBtn);
        badgeList.appendChild(badgeWrap);
      });

      // If less than 2 shortcuts assigned, allow adding an alternate key
      if (keys.length < 2) {
        const isAdding = recState && recState.actionId === def.id && recState.index === keys.length;
        const addBadge = document.createElement('span');
        addBadge.className = 'hotkey-badge add-btn';
        if (isAdding) {
          addBadge.classList.add('recording');
          addBadge.textContent = 'Press key...';
        } else {
          addBadge.textContent = '+ Key';
        }
        addBadge.title = 'Click to add a keybind';
        addBadge.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (isAdding) {
            currentRecordingState = null;
          } else {
            currentRecordingState = { actionId: def.id, index: keys.length };
          }
          if (typeof callbacks.onRecordingChange === 'function') {
            callbacks.onRecordingChange(currentRecordingState);
          }
          triggerRender();
        });
        badgeList.appendChild(addBadge);
      }

      row.appendChild(labelWrap);
      row.appendChild(badgeList);
      container.appendChild(row);
    });
  }

  const CopyCatHotkeyEngine = {
    DEFAULT_HOTKEY_SETTINGS,
    ACTION_DEFINITIONS,
    getActionDefinition,
    cloneDefaultKeybindings,
    normalizeKeyCombo,
    formatKeyCombo,
    findActionForCombo,
    bindKeyCombo,
    unbindKeyCombo,
    getRecordingState,
    setRecordingState,
    cancelRecording,
    syncHotkeyInputsUI,
    renderHotkeysTable
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = CopyCatHotkeyEngine;
  }
  if (typeof window !== 'undefined') {
    window.CopyCatHotkeyEngine = CopyCatHotkeyEngine;
  }
})();
