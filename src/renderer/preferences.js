// src/renderer/preferences.js
// Saved-preferences mapping for CopyCat: player state <-> the JSON kept in localStorage.
// Pure functions (no DOM, no storage access): app.js reads/writes localStorage and applies
// the returned theme/accent to the page.
// Universal Module Definition: runs in the Node.js test runner and in the Electron renderer.

(() => {
  'use strict';

  const STORAGE_KEY = 'copycat_media_player_prefs_v1';
  const LEGACY_STORAGE_KEY = 'vlcopycat_prefs_v1';

  // Plain on/off settings restored as-is when the stored value is a boolean.
  const BOOLEAN_KEYS = [
    'showHoverThumb', 'autoHideFs', 'dismissShortcutPrompt', 'autoLoadFolder', 'autoLoadSub',
    'autoPlaySubtitles', 'fallbackSubtitles', 'rememberState', 'resumeLastVideo', 'autoPauseOnMinimize',
    'subTimelineBlocks', 'subEnabled', 'visualizerEnabled', 'alwaysOnTop', 'showRemainingTime',
    'loop', 'shuffle', 'nightMode'
  ];
  // Numbers restored when finite (a hand-edited or corrupt file must not put NaN/Infinity into the player).
  const NUMBER_KEYS = ['volume', 'subSizePx', 'brightness', 'contrast', 'saturation', 'audioDelayMs', 'ghostOpacity'];
  const STRING_KEYS = ['ignoredUpdateVersion', 'preferredAudioLang', 'videoFit', 'eqPreset', 'subFont', 'subColor'];

  // Settings limited to a fixed set of values: [key, allowed values, default when invalid or missing
  // (undefined = keep the current value)].
  const ENUM_KEYS = [
    ['repeatMode', ['off', 'all', 'one'], undefined],
    ['seekbarThumbStyle', ['cone', 'paw', 'pill'], 'pill'],
    ['visualizerStyle', ['bars', 'waveform', 'aura'], undefined],
    ['subBgStyle', ['shadow', 'box-translucent', 'box-solid'], undefined],
    ['skipMode', ['prompt', 'never', 'skip_ending', 'skip_all'], 'prompt']
  ];

  const HOTKEY_NUMBER_KEYS = ['volumeStep', 'seekSmallSec', 'seekLargeSec', 'speedStep'];

  function isFiniteNumber(v) {
    return typeof v === 'number' && Number.isFinite(v);
  }

  function identity(x) { return x; }

  function getHelpers(helpers = {}) {
    return {
      sanitizeHistory: helpers.sanitizeHistoryForStorage || ((h, max = 100) => (Array.isArray(h) ? h.slice(0, max) : [])),
      sanitizeItem: helpers.sanitizeMediaItemForStorage || identity,
      sanitizeFolder: helpers.sanitizeFolderForStorage || identity,
      sanitizeQueue: helpers.sanitizeQueueForStorage || ((q, max = 200) => (Array.isArray(q) ? q.slice(0, max) : []))
    };
  }

  /**
   * Build the object that is saved to localStorage.
   * @param {object} state the renderer state
   * @param {{currentTime?: number, helpers?: object}} options
   */
  function serializePreferences(state, { currentTime = 0, helpers = {} } = {}) {
    const h = getHelpers(helpers);
    const hasQueue = Boolean(state.queue && state.queue.length > 0);
    const curFolder = state.libraryFolder || state.savedLastFolder || null;
    const curItem = state.currentItem || state.savedLastItem || null;
    const curQueue = hasQueue ? state.queue : (state.savedLastQueue || null);

    const data = {};
    for (const key of BOOLEAN_KEYS) data[key] = state[key];
    for (const key of NUMBER_KEYS) data[key] = state[key];
    for (const key of STRING_KEYS) data[key] = state[key];
    for (const [key] of ENUM_KEYS) data[key] = state[key];

    Object.assign(data, {
      themeMode: state.themeMode,
      accentKey: state.accentKey,
      customAccentHex: state.customAccentHex,
      showForcedSubtitles: state.settings?.showForcedSubtitles !== false,
      sidebarShortcuts: state.sidebarShortcuts,
      sidebarTab: state.sidebarTab,
      keybindings: state.keybindings,
      hotkeySettings: state.hotkeySettings,
      history: h.sanitizeHistory(state.history, 100),
      bottomBarIcons: state.bottomBarIcons,
      speedChipsVisible: state.speedChipsVisible,
      aniSkipEnabled: state.aniSkipEnabled,
      watchedQueuePaths: hasQueue ? (state.watchedQueuePaths || []) : (state.savedLastQueueWatched || []),
      lastMediaItem: h.sanitizeItem(curItem),
      lastFolder: h.sanitizeFolder(curFolder),
      lastPositionSec: currentTime > 3 ? currentTime : (state.savedLastPosition || 0),
      lastQueue: h.sanitizeQueue(curQueue, 200),
      lastQueueIndex: hasQueue ? state.queueIndex : (state.savedLastQueueIndex ?? -1)
    });
    return data;
  }

  /**
   * Restore saved preferences into the state object.
   * Returns what app.js must apply to the page: the theme and the accent.
   * @param {object} state the renderer state (mutated)
   * @param {object} d the parsed saved JSON
   * @param {{helpers?: object, defaultHotkeySettings?: object, defaultKeybindings?: function(): object, accentPresets?: object}} options
   * @returns {{themeMode: string, accent: string|null}}
   */
  function applyStoredPreferences(state, d, options = {}) {
    const h = getHelpers(options.helpers);
    const defaultHotkeySettings = options.defaultHotkeySettings || {};
    const defaultKeybindings = options.defaultKeybindings || (() => ({}));
    const accentPresets = options.accentPresets || {};
    if (!d || typeof d !== 'object') d = {};

    state.themeMode = (d.themeMode === 'light' || d.themeMode === 'dark') ? d.themeMode : 'dark';

    for (const key of BOOLEAN_KEYS) {
      if (typeof d[key] === 'boolean') state[key] = d[key];
    }
    for (const key of NUMBER_KEYS) {
      if (isFiniteNumber(d[key])) state[key] = d[key];
    }
    for (const key of STRING_KEYS) {
      if (typeof d[key] === 'string') state[key] = d[key];
    }
    for (const [key, allowed, fallback] of ENUM_KEYS) {
      if (allowed.includes(d[key])) state[key] = d[key];
      else if (fallback !== undefined) state[key] = fallback;
    }

    if (typeof d.showForcedSubtitles === 'boolean') {
      if (!state.settings) state.settings = {};
      state.settings.showForcedSubtitles = d.showForcedSubtitles;
    }
    if (Array.isArray(d.sidebarShortcuts)) state.sidebarShortcuts = d.sidebarShortcuts;
    // The sidebar always opens on the folder library.
    state.sidebarTab = 'library';
    if (Array.isArray(d.history)) state.history = h.sanitizeHistory(d.history, 100);
    if (d.bottomBarIcons && typeof d.bottomBarIcons === 'object') {
      state.bottomBarIcons = { ...state.bottomBarIcons, ...d.bottomBarIcons };
    }
    if (Array.isArray(d.speedChipsVisible)) state.speedChipsVisible = d.speedChipsVisible;
    // Online AniSkip sends titles to AniList: off unless the user turned it on.
    state.aniSkipEnabled = typeof d.aniSkipEnabled === 'boolean' ? d.aniSkipEnabled : false;

    state.watchedQueuePaths = [];
    if (Array.isArray(d.watchedQueuePaths)) {
      state.savedLastQueueWatched = d.watchedQueuePaths.slice(0, 300);
    }

    // Playback speed always starts at 1.0.
    state.speed = 1.0;

    if (d.hotkeySettings && typeof d.hotkeySettings === 'object') {
      const hs = {};
      for (const key of HOTKEY_NUMBER_KEYS) {
        hs[key] = isFiniteNumber(d.hotkeySettings[key]) ? d.hotkeySettings[key] : defaultHotkeySettings[key];
      }
      state.hotkeySettings = hs;
    } else {
      state.hotkeySettings = { ...defaultHotkeySettings };
    }

    state.keybindings = (d.keybindings && typeof d.keybindings === 'object')
      ? { ...defaultKeybindings(), ...d.keybindings }
      : defaultKeybindings();

    if (d.rememberState) {
      if (d.lastMediaItem) state.savedLastItem = h.sanitizeItem(d.lastMediaItem);
      if (d.lastFolder && d.lastFolder.folderPath) state.savedLastFolder = h.sanitizeFolder(d.lastFolder);
      if (isFiniteNumber(d.lastPositionSec)) state.savedLastPosition = d.lastPositionSec;
      if (Array.isArray(d.lastQueue) && d.lastQueue.length > 0) {
        state.savedLastQueue = h.sanitizeQueue(d.lastQueue, 200);
        state.savedLastQueueIndex = isFiniteNumber(d.lastQueueIndex) ? d.lastQueueIndex : -1;
      }
    }

    let accent = null;
    if (d.accentKey === 'custom' && typeof d.customAccentHex === 'string' && d.customAccentHex) {
      accent = d.customAccentHex;
    } else if (typeof d.accentKey === 'string' && Object.prototype.hasOwnProperty.call(accentPresets, d.accentKey)) {
      accent = d.accentKey;
    }
    return { themeMode: state.themeMode, accent };
  }

  const CopyCatPreferences = {
    STORAGE_KEY,
    LEGACY_STORAGE_KEY,
    serializePreferences,
    applyStoredPreferences
  };

  // Node.js CommonJS export
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = CopyCatPreferences;
  }

  // Browser global export
  if (typeof window !== 'undefined') {
    window.CopyCatPreferences = CopyCatPreferences;
  }
})();
