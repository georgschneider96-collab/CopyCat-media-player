// src/renderer/renderer-helpers.js
// Pure Helper Functions, Subtitle Engines & State Guards for CopyCat Media Player
// Universal Module Definition: Runs in both Node.js test runner and Browser / Electron Renderer

(() => {
  'use strict';

  /**
   * Natural alphanumeric string comparator for folders, playlists and episode names
   * @param {string} a
   * @param {string} b
   * @returns {number}
   */
  function naturalCompare(a, b) {
    return String(a || '').localeCompare(String(b || ''), undefined, { numeric: true, sensitivity: 'base' });
  }

  /**
   * Strip language, dubbing and subtitle tags from episode, series and folder names
   * @param {string} str
   * @returns {string}
   */
  function stripLanguageTags(str) {
    if (!str || typeof str !== 'string') return '';
    return str
      .replace(/\s*[\(\[]\s*(?:English(?:\s*(?:Dub|Sub))?|Japanese(?:\s*(?:Original|Sub))?|Dual(?:\s*Audio)?|Dub|Sub|Eng|Jpn|Jap|Original)\s*[\)\]]/gi, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
  }

  /**
   * Format single-digit episode numbers with leading zero (e.g. Episode 1 -> Episode 01)
   * @param {string} str
   * @returns {string}
   */
  function formatDoubleDigitEpisode(str) {
    if (!str || typeof str !== 'string') return '';
    let result = str.replace(/(\b(?:Episode|Ep\.?|E)\s*[-_]?\s*)(\d+)\b/gi, (match, prefix, num) => {
      return prefix + (num.length === 1 ? `0${num}` : num);
    });
    result = result.replace(/(\s*[-–—]\s*)(\d+)(\s*)$/, (match, prefix, num, suffix) => {
      return prefix + (num.length === 1 ? `0${num}` : num) + suffix;
    });
    return result;
  }

  /**
   * Binary-search accelerated subtitle cue locator for timeline playback
   * @param {Array<{start: number, end: number, text: string}>} cues
   * @param {number} t Time in seconds
   * @returns {{start: number, end: number, text: string}|null}
   */
  function findSubtitleCueAtTime(cues, t) {
    if (!cues || !cues.length) return null;
    let low = 0;
    let high = cues.length - 1;
    let idx = -1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (cues[mid].start <= t) {
        idx = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    if (idx !== -1 && t <= cues[idx].end) {
      return cues[idx];
    }
    // Fallback for overlapping or unordered cue arrays
    return cues.find((c) => t >= c.start && t <= c.end) || null;
  }

  /**
   * Resolve active subtitle cue based on standard dialogue and forced/insert subtitles state
   * @param {Object} state
   * @param {number} t Current playback time in seconds
   * @returns {{start: number, end: number, text: string}|null}
   */
  function resolveActiveCue(state, t) {
    if (!state) return null;
    let active = null;
    // 1. If standard dialogue subtitles are enabled, check subCues
    if (state.subEnabled && Array.isArray(state.subCues) && state.subCues.length > 0) {
      active = findSubtitleCueAtTime(state.subCues, t);
    }
    // 2. If dialogue subtitles are disabled (or no dialogue cue active) and forced subtitles are enabled
    if (!active && state.settings?.showForcedSubtitles !== false && Array.isArray(state.forcedSubCues) && state.forcedSubCues.length > 0) {
      active = findSubtitleCueAtTime(state.forcedSubCues, t);
    }
    return active;
  }

  /**
   * Filter out forced/insert subtitle tracks from the manual dialogue selection dropdown
   * @param {Array<Object>} tracks
   * @returns {Array<Object>}
   */
  function filterDialogueSubtitleTracks(tracks) {
    if (!Array.isArray(tracks)) return [];
    return tracks.filter((st) => !st.isForced);
  }

  /**
   * Multi-candidate studio detection fallback chain
   * Resolves: 'studio', 'network', 'publisher', 'organization', 'copyright', 'artist' (QuickTime ©ART atom), 'author'
   * @param {Object} tags Metadata tag dictionary
   * @returns {string}
   */
  function resolveStudioTag(tags) {
    if (!tags || typeof tags !== 'object') return '';
    const candidates = ['studio', 'network', 'publisher', 'organization', 'copyright', 'artist', 'author'];
    for (const candidate of candidates) {
      const lower = candidate.toLowerCase();
      for (const [k, v] of Object.entries(tags)) {
        if (k.toLowerCase() === lower && v !== undefined && String(v).trim()) {
          return String(v).trim();
        }
      }
    }
    return '';
  }

  /**
   * State guard for Folder Library rendering: evaluates if list should render or be marked dirty
   * @param {boolean} isSidebarCollapsed
   * @param {Object} options
   * @returns {{shouldRender: boolean, markDirty: boolean}}
   */
  function shouldRenderLibraryList(isSidebarCollapsed, options = {}) {
    if (isSidebarCollapsed && !options.force) {
      return { shouldRender: false, markDirty: true };
    }
    return { shouldRender: true, markDirty: false };
  }

  /**
   * Evaluate sidebar tab transition and check whether the folder library requires immediate rendering
   * @param {string} tab 'library' or 'details'
   * @param {Object} state
   * @param {number} childCount
   * @returns {{targetTab: string, shouldRender: boolean}}
   */
  function evaluateSidebarTabSwitch(tab, state, childCount = 0) {
    const targetTab = tab === 'details' ? 'details' : 'library';
    let shouldRender = false;
    if (targetTab === 'library') {
      if (state && (state.libraryDirty || childCount === 0)) {
        shouldRender = true;
      }
    }
    return { targetTab, shouldRender };
  }

  /**
   * Sanitize folder reference for lightweight localStorage persistence (avoids storing heavy items array)
   * @param {Object} folder
   * @returns {{folderPath: string, folderName: string}|null}
   */
  function sanitizeFolderForStorage(folder) {
    if (!folder || typeof folder !== 'object' || !folder.folderPath) return null;
    return {
      folderPath: String(folder.folderPath),
      folderName: String(folder.folderName || '')
    };
  }

  /**
   * Sanitize single media item for lightweight localStorage persistence
   * @param {Object} item
   * @returns {{filePath: string, name: string, title: string, duration: number, isAudio: boolean}|null}
   */
  function sanitizeMediaItemForStorage(item) {
    if (!item || typeof item !== 'object') return null;
    const filePath = item.filePath || item.path;
    if (!filePath || typeof filePath !== 'string') return null;
    return {
      filePath,
      name: String(item.name || ''),
      title: String(item.title || item.name || ''),
      duration: typeof item.duration === 'number' && !isNaN(item.duration) ? item.duration : 0,
      isAudio: Boolean(item.isAudio)
    };
  }

  /**
   * Sanitize queue items for lightweight localStorage persistence (essential playback descriptors only)
   * @param {Array<Object>} queue
   * @param {number} maxEntries
   * @returns {Array<Object>|null}
   */
  function sanitizeQueueForStorage(queue, maxEntries = 200) {
    if (!Array.isArray(queue)) return null;
    return queue.slice(0, maxEntries).map((item) => sanitizeMediaItemForStorage(item)).filter(Boolean);
  }

  /**
   * Sanitize history array for localStorage persistence (capped to prevent quota exhaustion)
   * @param {Array<Object>} history
   * @param {number} maxEntries
   * @returns {Array<Object>}
   */
  function sanitizeHistoryForStorage(history, maxEntries = 100) {
    if (!Array.isArray(history)) return [];
    return history.slice(0, maxEntries).map((h) => {
      if (!h || typeof h !== 'object' || !h.filePath) return null;
      return {
        filePath: String(h.filePath),
        name: String(h.name || ''),
        title: String(h.title || h.name || 'Untitled'),
        duration: typeof h.duration === 'number' && !isNaN(h.duration) ? h.duration : 0,
        lastPlayedAt: typeof h.lastPlayedAt === 'number' ? h.lastPlayedAt : Date.now()
      };
    }).filter(Boolean);
  }

  /**
   * Escape text for safe insertion into HTML.
   * @param {*} str
   * @returns {string}
   */
  function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  /**
   * Player clock format: "MM:SS", or "H:MM:SS" from one hour on (or when forceHours is set).
   * @param {number} sec
   * @param {boolean} [forceHours]
   * @returns {string}
   */
  function formatTime(sec, forceHours = false) {
    if (!Number.isFinite(sec) || sec < 0) sec = 0;
    const total = Math.floor(sec);
    const hrs = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    const mm = String(mins).padStart(2, '0');
    const ss = String(secs).padStart(2, '0');
    if (hrs > 0 || forceHours) {
      return `${hrs}:${mm}:${ss}`;
    }
    return `${mm}:${ss}`;
  }

  /**
   * Compact list format: "M:SS", or "H:MM:SS" from one hour on.
   * @param {number} sec
   * @returns {string}
   */
  function formatTimeCompact(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '0:00';
    const s = Math.floor(sec);
    const h = Math.floor(s / 3600);
    const remMin = Math.floor((s % 3600) / 60);
    const secStr = String(s % 60).padStart(2, '0');
    if (h > 0) {
      return `${h}:${String(remMin).padStart(2, '0')}:${secStr}`;
    }
    return `${remMin}:${secStr}`;
  }

  const CopyCatHelpers = {
    escapeHtml,
    formatTime,
    formatTimeCompact,
    naturalCompare,
    stripLanguageTags,
    formatDoubleDigitEpisode,
    findSubtitleCueAtTime,
    resolveActiveCue,
    filterDialogueSubtitleTracks,
    resolveStudioTag,
    shouldRenderLibraryList,
    evaluateSidebarTabSwitch,
    sanitizeFolderForStorage,
    sanitizeQueueForStorage,
    sanitizeMediaItemForStorage,
    sanitizeHistoryForStorage
  };

  // Node.js CommonJS export
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = CopyCatHelpers;
  }

  // Browser global export
  if (typeof window !== 'undefined') {
    window.CopyCatHelpers = CopyCatHelpers;
  }
})();
