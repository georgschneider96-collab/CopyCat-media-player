// CopyCat media player — Renderer Application
// Modern Desktop Media Player with 200% Cone Boost, Universal FFmpeg Stream Engine & Local AI Bridge

(() => {
  'use strict';

  const api = window.copycat;
  const ICONS = window.VLC_ICONS;
  const HELPERS = window.CopyCatHelpers || {};
  const AUDIO_MODULE = window.CopyCatAudioEngine || {};
  const SUBTITLE_MODULE = window.CopyCatSubtitleEngine || {};
  const SIDEBAR_LIB = window.CopyCatSidebarLibrary || {};
  const SIDEBAR_DETAILS = window.CopyCatSidebarDetails || {};
  const DRAWER_QUEUE = window.CopyCatDrawerQueue || {};
  const CHAPTER_ENGINE = window.CopyCatChapterEngine || {};
  const HOTKEY_ENGINE = window.CopyCatHotkeyEngine || {};

  const filterDialogueSubtitleTracks = HELPERS.filterDialogueSubtitleTracks || ((tracks) => (tracks || []).filter((st) => !st.isForced));
  const resolveStudioTag = HELPERS.resolveStudioTag || ((tags) => '');
  const shouldRenderLibraryList = HELPERS.shouldRenderLibraryList || ((isCollapsed, options) => ({ shouldRender: !isCollapsed || options?.force, markDirty: isCollapsed && !options?.force }));
  const evaluateSidebarTabSwitch = HELPERS.evaluateSidebarTabSwitch || ((tab, st, count) => ({ targetTab: tab === 'details' ? 'details' : 'library', shouldRender: tab !== 'details' && Boolean(st?.libraryDirty || count === 0) }));
  const sanitizeFolderForStorage = HELPERS.sanitizeFolderForStorage || ((f) => (f && f.folderPath ? { folderPath: String(f.folderPath), folderName: String(f.folderName || '') } : null));
  const sanitizeMediaItemForStorage = HELPERS.sanitizeMediaItemForStorage || ((m) => (m && (m.filePath || m.path) ? { filePath: m.filePath || m.path, name: String(m.name || ''), title: String(m.title || m.name || ''), duration: typeof m.duration === 'number' ? m.duration : 0, isAudio: Boolean(m.isAudio) } : null));
  const sanitizeQueueForStorage = HELPERS.sanitizeQueueForStorage || ((q, max = 200) => (Array.isArray(q) ? q.slice(0, max).map((x) => sanitizeMediaItemForStorage(x)).filter(Boolean) : null));
  const sanitizeHistoryForStorage = HELPERS.sanitizeHistoryForStorage || ((h, max = 100) => (Array.isArray(h) ? h.slice(0, max) : []));

  // Juxtopposed's 9 Cone Accent Palettes (from 01_cone_palette.png & 12_accent_colors.png)
  const ACCENT_PRESETS = {
    orange:  { label: 'VLC Cone Orange', hex: '#E07A16', hover: '#F59223', rgb: '224, 122, 22' },
    amber:   { label: 'Solar Amber',     hex: '#EAB308', hover: '#FACC15', rgb: '234, 179, 8' },
    lime:    { label: 'Electric Lime',   hex: '#84CC16', hover: '#A3E635', rgb: '132, 204, 22' },
    emerald: { label: 'Emerald Mint',    hex: '#10B981', hover: '#34D399', rgb: '16, 185, 129' },
    cyan:    { label: 'Cyber Cyan',      hex: '#06B6D4', hover: '#22D3EE', rgb: '6, 182, 212' },
    blue:    { label: 'Cobalt Blue',     hex: '#3B82F6', hover: '#60A5FA', rgb: '59, 130, 246' },
    purple:  { label: 'Royal Violet',    hex: '#8B5CF6', hover: '#A78BFA', rgb: '139, 92, 246' },
    magenta: { label: 'Neon Magenta',    hex: '#D946EF', hover: '#E879F9', rgb: '217, 70, 239' },
    rose:    { label: 'Crimson Rose',    hex: '#F43F5E', hover: '#FB7185', rgb: '244, 63, 94' }
  };

  const DEFAULT_HOTKEY_SETTINGS = HOTKEY_ENGINE.DEFAULT_HOTKEY_SETTINGS || {
    volumeStep: 5,        // 1% to 25%
    seekSmallSec: 5,      // 1s to 60s
    seekLargeSec: 15,     // 5s to 300s
    speedStep: 0.10       // 0.01x to 0.50x
  };

  function escapeHtml(str) {
    return HELPERS.escapeHtml(str);
  }

  const ACTION_DEFINITIONS = HOTKEY_ENGINE.ACTION_DEFINITIONS || [];
  const cloneDefaultKeybindings = HOTKEY_ENGINE.cloneDefaultKeybindings || (() => ({}));

  const STORAGE_KEY = 'copycat_media_player_prefs_v1';

  // ==================== STATE ====================
  const state = {
    keybindings: null,
    hotkeySettings: { ...DEFAULT_HOTKEY_SETTINGS },
    currentItem: null,       // Active media item (from folder, queue, or single file)
    playbackSource: null,    // 'folder' | 'queue' | 'single' | null
    folderPlaylist: [],      // Ordered media items for active left-sidebar folder playback
    folderPlayIndex: -1,
    queue: [],               // Explicit user-built right-sidebar Queue (only via + / Add Files)
    queueIndex: -1,
    queuedNextIndex: -1,     // Armed Queue index to play automatically next after current folder/single video
    libraryFolder: null,     // { folderPath, parentPath, folderName, subfolders, items }
    libraryFilter: '',
    sidebarShortcuts: null,  // [{ label, path }] — customizable user shortcuts
    bookmarks: [],           // { id, title, filePath, time }
    history: [],             // [{ filePath, name, title, duration, lastPlayedAt }]
    drawerTab: 'queue',      // 'queue' | 'bookmarks' | 'history'
    sidebarTab: 'library',   // 'library' | 'details' (Folder Library vs Video Details)
    currentMediaProbe: null, // Deep embedded metadata for current media item
    dismissShortcutPrompt: false,
    ignoredUpdateVersion: null,
    availableUpdate: null,

    playing: false,
    volume: 100,             // 0..200 (200% cone boost)
    muted: false,
    speed: 1.0,
    loop: false,
    repeatMode: 'off',       // 'off' | 'all' | 'one'
    shuffle: false,
    abLoop: { a: null, b: null, active: false },
    nightMode: false,
    audioDelayMs: 0,
    showRemainingTime: true,
    stopAfterCurrent: false,
    sleepTimer: { minutes: 0, targetTime: 0, timerId: null, intervalId: null },

    // Universal FFmpeg Live Stream state (for MPEG-TS .mp4, MKV, AVI, AC3, Hi10P, etc.)
    hasFfmpeg: true,
    streamMode: false,
    streamOffset: 0,
    streamDuration: 0,
    streamVideoCodec: '',
    streamForceTranscode: false,
    fallbackAttempted: false,
    scrubPreviewTime: null,

    // Video filters & aspect
    videoFit: 'contain',
    brightness: 100,
    contrast: 100,
    saturation: 100,

    // Audio & Visualizer
    eqPreset: 'flat',
    visualizerEnabled: false,

    // Subtitles
    subEnabled: true,
    subTimelineBlocks: true,
    subTrackName: null,
    subCues: [],             // [{ start, end, text }]
    forcedSubCues: [],       // [{ start, end, text }] (Background Insert/Forced subtitle cues)
    subSizePx: 22,
    subOffsetMs: 0,
    settings: {
      showForcedSubtitles: true
    },

    // Preferences
    themeMode: 'dark', // 'dark' (default) | 'light'
    accentKey: 'orange',
    customAccentHex: null,
    showHoverThumb: true,
    autoHideFs: true,
    alwaysOnTop: false,
    autoLoadFolder: true,
    autoLoadSub: true,
    autoPlaySubtitles: true,
    rememberState: true,
    resumeLastVideo: false,
    autoPauseOnMinimize: true,
    seekbarThumbStyle: 'pill', // 'cone' | 'paw' | 'pill'
    visualizerStyle: 'bars',   // 'bars' | 'waveform' | 'aura'
    isGhostMode: false,
    ghostOpacity: 75,
    bottomBarIcons: {
      step: false,
      shuffle: false,
      repeat: false,
      ab: false,
      night: false,
      snapshot: false
    },
    subFont: "'Segoe UI Variable Text', system-ui, sans-serif",
    subColor: '#FFFFFF',
    subBgStyle: 'shadow',      // 'shadow' | 'box-translucent' | 'box-solid'
    speedChipsVisible: ['0.5', '0.75', '1', '1.25', '1.5', '2'],
    skipMode: 'prompt',        // 'prompt' | 'never' | 'skip_ending' | 'skip_all'
    aniSkipEnabled: false,     // Opt-in: auto-query AniSkip when local videos lack embedded chapters
    chaptersSource: 'none',    // 'none' | 'embedded' | 'aniskip'
    watchedQueuePaths: [],     // File paths of items watched in Queue
    currentChapters: [],
    currentSegments: [],
    probedAudioTracks: [],
    probedSubtitleTracks: [],
    activeEmbeddedSubTrackIndex: -1,
    activeSessionAudioLang: null,      // Tracks user-selected audio language code (e.g. 'ja', 'en', 'de')
    activeSessionAudioTrackName: null, // Tracks user-selected audio track label/name
    activeSessionSubLang: null,        // Tracks user-selected subtitle language code (e.g. 'en', 'de', 'ja')
    userExplicitSubState: null,        // null (follow autoPlaySubtitles) | true (user forced ON) | false (user forced OFF)
    preferredAudioLang: 'en',
    fallbackSubtitles: true,
    activeSkipSegment: null,
    upNextDismissed: false,
    lastSkippedSegmentId: null,
    savedLastItem: null,
    savedLastPosition: 0,
    savedLastFolder: null,
    savedLastQueue: null,
    savedLastQueueIndex: -1,
    savedLastQueueWatched: [],

    // Window & chrome interaction state
    isFullscreen: false,
    isMaximized: false,
    isMinimized: false,
    wasPlayingBeforeMinimize: false,
    bossKeySuppressedResume: false,
    aiPort: 4500,
    mediaToken: '',
    hoveringTopBar: false,
    hoveringBottomBar: false,
    hoveringLeftSidebar: false,
    hoveringRightDrawer: false,
    hoveringBottomPopover: false,
    interactingBottomPopover: false,
    bottomPopoverSelectOpen: false,
    leftOpenedByEdge: false,
    rightOpenedByEdge: false,
    leftEdgeCooldownUntil: 0,
    rightEdgeCooldownUntil: 0,
    draggingQueueItem: false,
    externalFileDragActive: false,
    dialogOpen: false,
    lastPauseAt: 0
  };

  // ==================== DOM ELEMENTS ====================
  const $ = (id) => document.getElementById(id);

  const el = {
    app: $('app'),
    topBar: $('top-bar'),
    btnCone: $('btn-cone'),
    btnMenu: $('btn-menu'),
    btnSidebar: $('btn-sidebar'),
    btnFolderCrumb: $('btn-folder-crumb'),
    iconFolderCrumb: $('icon-folder-crumb'),
    folderCrumbText: $('folder-crumb-text'),
    btnHeaderStream: $('btn-header-stream'),
    iconHeaderStream: $('icon-header-stream'),
    mediaTitle: $('media-title'),
    btnPip: $('btn-pip'),
    btnMinimize: $('btn-minimize'),
    btnMaximize: $('btn-maximize'),
    btnFullscreen: $('btn-fullscreen'),
    btnClose: $('btn-close'),

    headerMenu: $('header-menu'),
    menuOpenFile: $('menu-open-file'),
    menuOpenMulti: $('menu-open-multi'),
    menuOpenFolder: $('menu-open-folder'),
    menuOpenSub: $('menu-open-sub'),
    menuCycleAudio: $('menu-cycle-audio'),
    menuSnapshot: $('menu-snapshot'),
    menuCycleAspect: $('menu-cycle-aspect'),
    menuReveal: $('menu-reveal'),
    menuAlwaysTop: $('menu-always-top'),
    menuAlwaysTopLabel: $('menu-always-top-label'),
    menuSettings: $('menu-settings'),

    librarySidebar: $('library-sidebar'),
    tabSidebarLibrary: $('tab-sidebar-library'),
    tabSidebarDetails: $('tab-sidebar-details'),
    sidebarViewLibrary: $('sidebar-view-library'),
    sidebarViewDetails: $('sidebar-view-details'),
    metaDetailsBody: $('meta-details-body'),
    btnPinShortcut: $('btn-pin-shortcut'),
    btnResetShortcuts: $('btn-reset-shortcuts'),
    libQuickTabs: $('lib-quick-tabs'),
    libSearchIcon: $('lib-search-icon'),
    libSearchInput: $('lib-search-input'),
    btnLibSearchClear: $('btn-lib-search-clear'),
    libFolderHeader: $('lib-folder-header'),
    libFolderLabel: $('lib-folder-label'),
    libFolderHeaderIcon: $('lib-folder-header-icon'),
    btnLibOpenFolder: $('btn-lib-open-folder'),
    btnLibOpenFiles: $('btn-lib-open-files'),
    libList: $('lib-list'),

    videoStage: $('video-stage'),
    video: $('main-video'),
    visualizerCanvas: $('visualizer-canvas'),
    emptyState: $('empty-state'),
    emptyCone: $('empty-cone'),
    btnEmptyOpenFile: $('btn-empty-open-file'),
    btnEmptyOpenFolder: $('btn-empty-open-folder'),
    subtitleOverlay: $('subtitle-overlay'),
    osdToast: $('osd-toast'),
    dropOverlay: $('drop-overlay'),
    shortcutBanner: $('shortcut-banner'),
    shortcutBannerIcon: $('shortcut-banner-icon'),
    btnBannerCreateShortcut: $('btn-banner-create-shortcut'),
    btnBannerDismissShortcut: $('btn-banner-dismiss-shortcut'),

    updatePromptBanner: $('update-prompt-banner'),
    updatePromptTitle: $('update-prompt-title'),
    updatePromptDesc: $('update-prompt-desc'),
    updateBannerProgressWrap: $('update-banner-progress-wrap'),
    updateBannerProgressFill: $('update-banner-progress-fill'),
    updateBannerProgressText: $('update-banner-progress-text'),
    updatePromptActions: $('update-prompt-actions'),
    btnUpdateNow: $('btn-update-now'),
    btnUpdateLater: $('btn-update-later'),
    btnUpdateSkip: $('btn-update-skip'),

    resumePromptBanner: $('resume-prompt-banner'),
    resumePromptIcon: $('resume-prompt-icon'),
    resumePromptDesc: $('resume-prompt-desc'),
    btnResumeContinue: $('btn-resume-continue'),

    queuePromptBanner: $('queue-prompt-banner'),
    queuePromptIcon: $('queue-prompt-icon'),
    queuePromptDesc: $('queue-prompt-desc'),
    btnRestoreQueueConfirm: $('btn-restore-queue-confirm'),

    rightDrawer: $('right-drawer'),
    tabDrawerQueue: $('tab-drawer-queue'),
    tabDrawerBookmarks: $('tab-drawer-bookmarks'),
    tabDrawerHistory: $('tab-drawer-history'),
    drawerBody: $('drawer-body'),
    btnDrawerAdd: $('btn-drawer-add'),
    btnDrawerBookmark: $('btn-drawer-bookmark'),
    btnDrawerClear: $('btn-drawer-clear'),

    bottomBar: $('bottom-bar'),
    btnBottomStepBack: $('btn-bottom-step-back'),
    btnPrev: $('btn-prev'),
    btnPlay: $('btn-play'),
    btnNext: $('btn-next'),
    btnBottomStepFwd: $('btn-bottom-step-fwd'),
    timeElapsed: $('time-elapsed'),
    timeTotal: $('time-total'),
    bottomSpeedBadge: $('bottom-speed-badge'),
    seekbarTrack: $('seekbar-track'),
    seekbarFill: $('seekbar-fill'),
    seekbarAbRange: $('seekbar-ab-range'),
    seekbarSubBlocks: $('seekbar-sub-blocks'),
    seekbarThumb: $('seekbar-thumb'),
    seekHoverCard: $('seek-hover-card'),
    hoverPreviewCanvas: $('hover-preview-canvas'),
    hoverTimeText: $('hover-time-text'),

    btnMute: $('btn-mute'),
    volConeSlider: $('vol-cone-slider'),
    volConeFill: $('vol-cone-fill'),

    btnBottomShuffle: $('btn-bottom-shuffle'),
    btnBottomRepeat: $('btn-bottom-repeat'),
    btnBottomAb: $('btn-bottom-ab'),
    btnBottomNight: $('btn-bottom-night'),
    btnBottomSnapshot: $('btn-bottom-snapshot'),
    btnAudioPop: $('btn-audio-pop'),
    btnSubPop: $('btn-sub-pop'),
    btnGearPop: $('btn-gear-pop'),
    btnQueueDrawer: $('btn-queue-drawer'),

    bottomPopover: $('bottom-popover'),
    lblSpeed: $('lbl-speed'),
    rngSpeed: $('rng-speed'),
    quickSpeedChipsWrap: $('quick-speed-chips-wrap'),
    btnRepeatModeCycle: $('btn-repeat-mode-cycle'),
    swShuffle: $('sw-shuffle'),
    lblAbStatus: $('lbl-ab-status'),
    btnAbSetA: $('btn-ab-set-a'),
    btnAbSetB: $('btn-ab-set-b'),
    btnAbClear: $('btn-ab-clear'),
    btnPopSnapshot: $('btn-pop-snapshot'),

    selVideoFit: $('sel-video-fit'),
    lblBrightness: $('lbl-brightness'),
    rngBrightness: $('rng-brightness'),
    lblContrast: $('lbl-contrast'),
    rngContrast: $('rng-contrast'),
    lblSaturation: $('lbl-saturation'),
    rngSaturation: $('rng-saturation'),
    btnResetVideo: $('btn-reset-video'),

    lblVolumePop: $('lbl-volume-pop'),
    rngVolumePop: $('rng-volume-pop'),
    selAudioTrack: $('sel-audio-track'),
    lblAudioTrackSub: $('lbl-audio-track-sub'),
    swNightMode: $('sw-night-mode'),
    selEqPreset: $('sel-eq-preset'),
    swVisualizer: $('sw-visualizer'),

    swSubEnabled: $('sw-sub-enabled'),
    swForcedSubEnabled: $('sw-forced-sub-enabled'),
    rowSubTrack: $('row-sub-track'),
    selSubTrack: $('sel-sub-track'),
    lblSubTrackSub: $('lbl-sub-track-sub'),
    lblSubTrack: $('lbl-sub-track'),
    btnLoadSub: $('btn-load-sub'),
    lblSubSize: $('lbl-sub-size'),
    rngSubSize: $('rng-sub-size'),
    selSubFont: $('sel-sub-font'),
    subColorSwatches: $('sub-color-swatches'),
    selSubBg: $('sel-sub-bg'),
    btnOpenGlobalPrefs: $('btn-open-global-prefs'),

    settingsBackdrop: $('settings-backdrop'),
    settingsTitle: $('settings-title'),
    btnCloseSettings: $('btn-close-settings'),
    accentSwatches: $('accent-swatches'),
    inpCustomAccent: $('inp-custom-accent'),
    lblActiveAccent: $('lbl-active-accent'),
    swHoverThumb: $('sw-hover-thumb'),
    swAutohideFs: $('sw-autohide-fs'),
    swAlwaysOnTop: $('sw-always-on-top'),
    swAutoloadFolder: $('sw-autoload-folder'),
    swAutoloadSub: $('sw-autoload-sub'),
    swAutoplaySubtitles: $('sw-autoplay-subtitles'),
    selPreferredAudioLang: $('sel-preferred-audio-lang'),
    swFallbackSubtitles: $('sw-fallback-subtitles'),
    swRememberState: $('sw-remember-state'),
    swResumePlayback: $('sw-resume-playback'),
    swAutoPauseMinimize: $('sw-auto-pause-minimize'),
    btnCreateDesktopShortcut: $('btn-create-desktop-shortcut'),
    aiEndpointBox: $('ai-endpoint-box'),
    aiSampleCmd: $('ai-sample-cmd'),
    btnCopyAiCmd: $('btn-copy-ai-cmd'),
    btnCopyFullAiPrompt: $('btn-copy-full-ai-prompt'),
    btnInstallAiSkill: $('btn-install-ai-skill'),

    navBtnUpdates: $('nav-btn-updates'),
    settingsGroupUpdatesLbl: $('settings-group-updates-lbl'),
    settingsUpdateBadge: $('settings-update-badge'),
    updateCardTitle: $('update-card-title'),
    updateCardVersions: $('update-card-versions'),
    updateStatusPill: $('update-status-pill'),
    updateCardNotesWrap: $('update-card-notes-wrap'),
    updateCardNotes: $('update-card-notes'),
    updateCardProgressWrap: $('update-card-progress-wrap'),
    updateCardProgressFill: $('update-card-progress-fill'),
    updateCardProgressText: $('update-card-progress-text'),
    updateCardProgressBytes: $('update-card-progress-bytes'),
    btnSettingsUpdateNow: $('btn-settings-update-now'),
    btnSettingsCheckUpdates: $('btn-settings-check-updates'),

    inpTuneVol: $('inp-tune-vol'),
    inpTuneSeekSmall: $('inp-tune-seek-small'),
    inpTuneSeekLarge: $('inp-tune-seek-large'),
    inpTuneSpeed: $('inp-tune-speed'),
    btnResetHotkeys: $('btn-reset-hotkeys'),
    btnResetAllSettings: $('btn-reset-all-settings'),
    hotkeysTableContainer: $('hotkeys-table-container'),

    btnThemeDark: $('btn-theme-dark'),
    btnThemeLight: $('btn-theme-light'),
    menuToggleTheme: $('menu-toggle-theme'),
    menuThemeLabel: $('menu-theme-label'),
    menuOpenStream: $('menu-open-stream'),

    streamUrlInput: $('stream-url-input'),
    btnStreamPaste: $('btn-stream-paste'),
    btnStreamProbe: $('btn-stream-probe'),
    btnStreamNextEp: $('btn-stream-next-ep'),
    streamProbeResult: $('stream-probe-result'),
    btnStreamPlay: $('btn-stream-play'),
    btnStreamPlayIcon: $('btn-stream-play-icon'),
    streamIconBadge: $('stream-icon-badge'),

    btnThumbCone: $('btn-thumb-cone'),
    btnThumbPaw: $('btn-thumb-paw'),
    btnThumbPill: $('btn-thumb-pill'),
    previewThumbCone: $('preview-thumb-cone'),
    previewThumbPaw: $('preview-thumb-paw'),
    selVisualizerStyle: $('sel-visualizer-style'),
    swGhostMode: $('sw-ghost-mode'),
    lblGhostOpacity: $('lbl-ghost-opacity'),
    rngGhostOpacity: $('rng-ghost-opacity'),

    chkBarStep: $('chk-bar-step'),
    chkBarShuffle: $('chk-bar-shuffle'),
    chkBarRepeat: $('chk-bar-repeat'),
    chkBarAb: $('chk-bar-ab'),
    chkBarNight: $('chk-bar-night'),
    chkBarSnapshot: $('chk-bar-snapshot'),
    btnSpeedChipsAll: $('btn-speed-chips-all'),
    btnSpeedChipsNone: $('btn-speed-chips-none'),

    btnSkipSegment: $('btn-skip-segment'),
    skipSegmentLabel: $('skip-segment-label'),
    upNextBanner: $('up-next-banner'),
    upNextCountdownNum: $('up-next-countdown-num'),
    upNextTitle: $('up-next-title'),
    upNextProgressFill: $('up-next-progress-fill'),
    btnUpNextPlay: $('btn-up-next-play'),
    btnUpNextDismiss: $('btn-up-next-dismiss'),
    selSkipMode: $('sel-skip-mode'),
    selPopSkipMode: $('sel-pop-skip-mode'),
    swAniSkipEnabled: $('sw-aniskip-enabled'),
    seekbarChapters: $('seekbar-chapters'),
    holdSpeedBadge: $('hold-speed-badge'),
    selSleepTimer: $('sel-sleep-timer'),
    sleepTimerDesc: $('sleep-timer-desc')
  };

  // ==================== UNIFIED TIME HELPERS ====================
  function getDuration() {
    if (state.streamMode) {
      return state.streamDuration > 0 ? state.streamDuration : 0;
    }
    return Number.isFinite(el.video.duration) && el.video.duration > 0 ? el.video.duration : 0;
  }

  function getCurrentTime() {
    if (state.scrubPreviewTime !== null) {
      return state.scrubPreviewTime;
    }
    if (state.streamMode) {
      const t = state.streamOffset + (el.video.currentTime || 0);
      return state.streamDuration > 0 ? Math.min(state.streamDuration, t) : t;
    }
    return el.video.currentTime || 0;
  }

  // ==================== AUDIO & SUBTITLE ENGINES ====================
  let audioEngine = null;
  let subtitleEngine = null;

  let audioCtx = null;
  let gainNode = null;
  let visualizerRaf = null;

  function ensureAudioGraph() {
    if (!audioEngine && AUDIO_MODULE.createAudioEngine) {
      audioEngine = AUDIO_MODULE.createAudioEngine({ video: el.video, canvas: el.visualizerCanvas, accentRgb: cachedAccentRgb });
    }
    if (audioEngine) {
      audioEngine.setElements(el.video, el.visualizerCanvas);
      audioEngine.setAccentRgb(cachedAccentRgb);
      const ctx = audioEngine.ensureAudioGraph();
      audioCtx = audioEngine.audioCtx;
      gainNode = audioEngine.gainNode;
      applyEqualizer();
      applyNightModeAndDelay();
      applyVolumeToEngine();
      return ctx;
    }
    if (audioCtx) {
      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }
      return audioCtx;
    }
    return null;
  }

  function applyNightModeAndDelay() {
    if (audioEngine) {
      audioEngine.applyNightModeAndDelay(state.nightMode, state.audioDelayMs);
    }
  }

  function applyEqualizer() {
    if (audioEngine) {
      audioEngine.applyEqualizer(state.eqPreset);
    }
  }

  let lastMutedIconState = null;

  function applyVolumeToEngine() {
    const clamped = Math.max(0, Math.min(200, Math.round(state.volume)));
    state.volume = clamped;

    if (audioEngine) {
      audioEngine.applyVolume(clamped, state.muted);
    } else if (gainNode && audioCtx) {
      el.video.muted = false;
      el.video.volume = 1.0;
      try {
        gainNode.gain.cancelScheduledValues(0);
      } catch {}
      gainNode.gain.value = state.muted ? 0 : clamped / 100;
    } else {
      el.video.muted = state.muted;
      el.video.volume = Math.min(1, clamped / 100);
    }

    // Update cone slider UI (0..200% maps to 0..100% width; 100% sits at 50% tick)
    const fillPct = state.muted ? 0 : clamped / 2;
    el.volConeFill.style.width = `${fillPct}%`;
    const isMuted = state.muted || clamped === 0;
    el.volConeSlider.classList.toggle('muted', isMuted);
    el.volConeSlider.title = `Cone Volume Boost: ${state.muted ? 'Muted' : clamped + '%'} (Up to 200%)`;
    if (isMuted !== lastMutedIconState) {
      el.btnMute.innerHTML = isMuted ? ICONS.speakerMute : ICONS.speaker;
      lastMutedIconState = isMuted;
    }

    el.rngVolumePop.value = String(clamped);
    el.lblVolumePop.textContent = state.muted ? `Muted (${clamped}%)` : `${clamped}%`;
  }

  // ==================== MULTI-TRACK AUDIO & DUAL AUDIO SWITCHER ====================
  const LANG_PATTERNS = {
    en: /\b(en|eng|english)\b/i,
    ja: /\b(ja|jpn|japanese)\b/i,
    de: /\b(de|deu|ger|german|deutsch)\b/i,
    hu: /\b(hu|hun|hungarian|magyar)\b/i,
    es: /\b(es|spa|spanish|español)\b/i,
    fr: /\b(fr|fre|fra|french|français)\b/i,
    it: /\b(it|ita|italian|italiano)\b/i,
    pt: /\b(pt|por|portuguese|português)\b/i,
    ru: /\b(ru|rus|russian)\b/i,
    zh: /\b(zh|zho|chi|chinese)\b/i,
    ko: /\b(ko|kor|korean)\b/i,
    in: /\b(in|id|ind|indonesian)\b/i,
    th: /\b(th|tha|thai)\b/i
  };

  const ISO_LANG_TAGS = {
    en: 'ENG', eng: 'ENG',
    ja: 'JPN', jpn: 'JPN',
    de: 'DEU', deu: 'DEU', ger: 'DEU',
    hu: 'HUN', hun: 'HUN',
    es: 'SPA', spa: 'SPA',
    fr: 'FRA', fra: 'FRA', fre: 'FRA',
    it: 'ITA', ita: 'ITA',
    pt: 'POR', por: 'POR',
    ru: 'RUS', rus: 'RUS',
    zh: 'ZHO', zho: 'ZHO', chi: 'ZHO',
    ko: 'KOR', kor: 'KOR',
    th: 'THA', tha: 'THA',
    id: 'IND', ind: 'IND', in: 'IND',
    tr: 'TUR', tur: 'TUR',
    pl: 'POL', pol: 'POL',
    nl: 'NLD', nld: 'NLD', dut: 'NLD',
    uk: 'UKR', ukr: 'UKR',
    cs: 'CES', cze: 'CES', ces: 'CES',
    ro: 'RON', rum: 'RON', ron: 'RON',
    el: 'ELL', ell: 'ELL', gre: 'ELL',
    sv: 'SWE', swe: 'SWE',
    ar: 'ARA', ara: 'ARA',
    vi: 'VIE', vie: 'VIE',
    hi: 'HIN', hin: 'HIN'
  };

  function formatLanguageTag(langCode) {
    if (!langCode || typeof langCode !== 'string') return '';
    const clean = langCode.trim().toLowerCase();
    if (!clean || clean === 'und') return '';
    return ISO_LANG_TAGS[clean] || (clean.length <= 4 ? clean.toUpperCase() : '');
  }

  function formatLabelWithTag(baseName, langCode) {
    let label = (baseName || '').trim();
    const tag = formatLanguageTag(langCode);
    if (!tag) return label;
    if (new RegExp(`\\[\\s*${tag}\\s*\\]`, 'i').test(label) || /\[[A-Z0-9_-]{2,4}\]/i.test(label)) {
      return label;
    }
    return `${label} [${tag}]`;
  }

  function detectLanguageCodeFromTrack(trackOrObj) {
    if (!trackOrObj) return null;
    const str = typeof trackOrObj === 'string'
      ? trackOrObj
      : `${trackOrObj.lang || ''} ${trackOrObj.language || ''} ${trackOrObj.name || ''} ${trackOrObj.label || ''} ${trackOrObj.title || ''}`;
    for (const [code, pattern] of Object.entries(LANG_PATTERNS)) {
      if (pattern.test(str)) return code;
    }
    const rawLang = (typeof trackOrObj === 'object' ? (trackOrObj.lang || trackOrObj.language) : null);
    if (rawLang && typeof rawLang === 'string' && rawLang.trim().length >= 2 && rawLang.trim().toLowerCase() !== 'und') {
      return rawLang.trim().toLowerCase();
    }
    return null;
  }

  function normalizeLangCode(codeOrName) {
    if (!codeOrName || typeof codeOrName !== 'string') return null;
    const trimmed = codeOrName.trim().toLowerCase();
    for (const [code, pattern] of Object.entries(LANG_PATTERNS)) {
      if (pattern.test(trimmed)) return code;
    }
    return trimmed;
  }

  function matchesLanguage(track, langCode) {
    if (!track || !langCode || langCode === 'none') return false;
    const pattern = LANG_PATTERNS[langCode];
    const lang = (track.lang || track.language || '').toLowerCase();
    const name = (track.name || track.label || track.title || '').toLowerCase();
    if (pattern) {
      return pattern.test(lang) || pattern.test(name);
    }
    const target = langCode.toLowerCase();
    return lang.includes(target) || name.includes(target);
  }

  function getAudioTracksList() {
    const hls = activeHls || state.hls;
    if (hls && Array.isArray(hls.audioTracks) && hls.audioTracks.length > 0) {
      return hls.audioTracks.map((t, idx) => ({
        index: idx,
        name: t.name || (t.lang ? t.lang.toUpperCase() : `Audio Track ${idx + 1}`),
        lang: t.lang || '',
        enabled: hls.audioTrack === idx
      }));
    }

    const currentItem = getCurrentItem();
    const itemTitle = currentItem?.title || currentItem?.name || currentItem?.filePath || '';
    const isDub = /dub/i.test(itemTitle);
    const isAnime = /(?:\[.*?\]|\b(?:ep(?:isode)?\.?\s*\d+|s\d+\s*e\d+|season\s*\d+|owarimonogatari|monogatari|naruto|piece|bleach|jujutsu|frieren|knight|elaina|witch|slime|re:zero|titan|hero|dungeon|isekai|danmachi|sword|art|online|shield|solo|leveling)\b)/i.test(itemTitle)
      || (state.currentChapters && state.currentChapters.length > 0)
      || (state.currentSegments && state.currentSegments.length > 0)
      || (state.subCues && state.subCues.length > 0)
      || /copycat/i.test(itemTitle);

    const resolveTrackLabel = (rawName, langCode, idx, totalTracks) => {
      let name = rawName || '';
      let lang = (langCode || '').toLowerCase().trim();
      if (!lang || lang === 'und') {
        const inferred = detectLanguageCodeFromTrack(name);
        if (inferred) lang = inferred;
      }
      if (/jpn|ja/i.test(lang)) {
        return 'Japanese (Original)';
      } else if (/eng|en/i.test(lang)) {
        return isAnime ? 'English (Dub)' : (isDub ? 'English (Dub)' : 'English');
      } else if (/ger|deu|de/i.test(lang)) {
        return 'German';
      } else if (/hungarian|magyar|hun|hu/i.test(lang)) {
        return 'Hungarian';
      } else if (/fra|fre|fr/i.test(lang)) {
        return 'French';
      } else if (/spa|es/i.test(lang)) {
        return 'Spanish';
      } else if (/ita|it/i.test(lang)) {
        return 'Italian';
      } else if (/rus|ru/i.test(lang)) {
        return 'Russian';
      } else if (/por|pt/i.test(lang)) {
        return 'Portuguese';
      } else if (/pol|pl/i.test(lang)) {
        return 'Polish';
      } else if (/tur|tr/i.test(lang)) {
        return 'Turkish';
      } else if (/chi|zho|zh/i.test(lang)) {
        return 'Chinese';
      } else if (/kor|ko/i.test(lang)) {
        return 'Korean';
      }

      if (/japanese|ja-jp|jpn/i.test(name)) return 'Japanese (Original)';
      if (/english|en-us|eng/i.test(name)) return isAnime ? 'English (Dub)' : (isDub ? 'English (Dub)' : 'English');
      if (/hungarian|magyar|hun/i.test(name)) return 'Hungarian';
      if (/german|deutsch|ger|deu/i.test(name)) return 'German';
      if (/french|français|fre|fra/i.test(name)) return 'French';
      if (/spanish|español|spa/i.test(name)) return 'Spanish';

      if (!name || name === 'SoundHandler' || /^audio\s*track/i.test(name) || /^track\s*\d+/i.test(name) || /^default/i.test(name)) {
        if (isAnime) {
          if (totalTracks > 1) {
            return idx === 0 ? (isDub ? 'English (Dub)' : 'Japanese (Original)') : (isDub ? 'Japanese (Original)' : 'English (Dub)');
          }
          return isDub ? 'English (Dub)' : 'Japanese (Original)';
        }
        return `Audio Track ${idx + 1}${lang ? ` [${lang.toUpperCase()}]` : ''}`;
      }
      return name;
    };

    if (el.video && el.video.audioTracks && el.video.audioTracks.length > 0) {
      const list = [];
      const totalTracks = el.video.audioTracks.length;
      for (let i = 0; i < totalTracks; i++) {
        const t = el.video.audioTracks[i];
        const probed = state.probedAudioTracks?.[i];
        const rawName = (probed?.name && !/^audio\s*track/i.test(probed.name))
          ? probed.name
          : (t.label || probed?.name || '');
        const probedLang = (probed?.lang && probed.lang !== 'und') ? probed.lang : '';
        const trackLang = (t.language && t.language !== 'und') ? t.language : '';
        const inferredLang = detectLanguageCodeFromTrack(rawName) || '';
        const langCode = probedLang || trackLang || inferredLang || (isAnime ? (isDub ? (i === 0 ? 'eng' : 'jpn') : (i === 0 ? 'jpn' : 'eng')) : '');
        const name = resolveTrackLabel(rawName, langCode, i, totalTracks);
        list.push({
          index: i,
          name,
          lang: langCode,
          enabled: Boolean(t.enabled)
        });
      }
      return list;
    }

    if (Array.isArray(state.probedAudioTracks) && state.probedAudioTracks.length > 0) {
      const totalTracks = state.probedAudioTracks.length;
      return state.probedAudioTracks.map((p, idx) => {
        const rawName = p.name || '';
        const probedLang = (p.lang && p.lang !== 'und') ? p.lang : '';
        const inferredLang = detectLanguageCodeFromTrack(rawName) || '';
        const langCode = probedLang || inferredLang || (isAnime ? (isDub ? (idx === 0 ? 'eng' : 'jpn') : (idx === 0 ? 'jpn' : 'eng')) : '');
        const name = resolveTrackLabel(rawName, langCode, idx, totalTracks);
        return {
          index: idx,
          name,
          lang: langCode,
          enabled: idx === 0
        };
      });
    }

    return [];
  }

  function syncAudioTracksDropdown() {
    if (!el.selAudioTrack) return;
    const tracks = getAudioTracksList();
    const currentItem = getCurrentItem();
    const itemTitle = currentItem?.title || currentItem?.name || currentItem?.filePath || '';
    const isDub = /dub/i.test(itemTitle);
    const isAnime = /(?:\[.*?\]|\b(?:ep(?:isode)?\.?\s*\d+|s\d+\s*e\d+|season\s*\d+|owarimonogatari|monogatari|naruto|piece|bleach|jujutsu|frieren|knight|elaina|witch|slime|re:zero|titan|hero|dungeon|isekai|danmachi|sword|art|online|shield|solo|leveling)\b)/i.test(itemTitle)
      || (state.currentChapters && state.currentChapters.length > 0)
      || (state.currentSegments && state.currentSegments.length > 0)
      || (state.subCues && state.subCues.length > 0)
      || /copycat/i.test(itemTitle);

    if (tracks.length <= 1) {
      let label = tracks.length === 1 ? tracks[0].name : '';
      let lang = tracks.length === 1 ? tracks[0].lang : '';
      if (!label && state.probedAudioTracks && state.probedAudioTracks.length > 0) {
        label = state.probedAudioTracks[0].name;
        lang = state.probedAudioTracks[0].lang || lang;
      }
      if (!label || /^audio\s*track/i.test(label) || /^default/i.test(label)) {
        label = isAnime ? (isDub ? 'English (Dub)' : 'Japanese (Original)') : 'Default Audio (Stereo)';
        if (!lang) lang = isAnime ? (isDub ? 'eng' : 'jpn') : '';
      }
      const displayLabel = formatLabelWithTag(label, lang);
      if (el.selAudioTrack.options.length !== 1 || el.selAudioTrack.options[0].textContent !== displayLabel) {
        el.selAudioTrack.innerHTML = `<option value="0" selected>${escapeHtml(displayLabel)}</option>`;
      }
      el.selAudioTrack.disabled = false;
      if (el.lblAudioTrackSub) el.lblAudioTrackSub.textContent = `${displayLabel} • Single audio track`;
      return;
    }

    el.selAudioTrack.disabled = false;
    if (el.lblAudioTrackSub) el.lblAudioTrackSub.textContent = `${tracks.length} audio tracks available (Dual Audio)`;
    const anyEnabled = tracks.some((t) => t.enabled);
    const activeTrack = tracks.find((t) => t.enabled) || tracks[0];

    // Rebuild options only when necessary, preserving focus & preventing dropdown flicker
    const newOptionsHtml = tracks.map((t, idx) => {
      let label = t.name;
      if (/japanese|ja/i.test(label) || /jpn/i.test(t.lang || '')) label = 'Japanese (Original)';
      else if (/english|en/i.test(label) || /eng/i.test(t.lang || '')) label = 'English (Dub)';
      const displayLabel = formatLabelWithTag(label, t.lang);
      const isSelected = anyEnabled ? t.enabled : (idx === 0);
      return `<option value="${t.index}" ${isSelected ? 'selected' : ''}>${escapeHtml(displayLabel)}</option>`;
    }).join('');

    if (el.selAudioTrack.innerHTML !== newOptionsHtml) {
      el.selAudioTrack.innerHTML = newOptionsHtml;
    }

    if (activeTrack) {
      el.selAudioTrack.value = String(activeTrack.index);
    }
  }

  function setAudioTrack(trackIndex, isUserInitiated = false, notify = true) {
    const tracks = getAudioTracksList();
    if (tracks.length === 0) return;
    const targetIdx = Math.max(0, Math.min(tracks.length - 1, trackIndex));

    const wasPlaying = !el.video.paused;
    const curTime = el.video.currentTime;

    const hls = activeHls || state.hls;
    if (hls && Array.isArray(hls.audioTracks)) {
      hls.audioTrack = targetIdx;
    } else if (el.video && el.video.audioTracks && el.video.audioTracks.length > 0) {
      for (let i = 0; i < el.video.audioTracks.length; i++) {
        el.video.audioTracks[i].enabled = (i === targetIdx);
      }

      // Automatically un-stall Chromium's media demuxer:
      // In Chromium, toggling AudioTrack.enabled on an MP4 leaves the demuxer waiting
      // for new audio packets, stalling video playback until an explicit seek occurs.
      // Performing an imperceptible 10ms micro-seek flushes the demuxer buffers and
      // binds the newly selected audio stream immediately, resuming playback seamlessly.
      const dur = getDuration();
      const nudge = (Number.isFinite(dur) && curTime + 0.01 < dur) ? curTime + 0.01 : Math.max(0, curTime - 0.01);
      if (el.video.readyState >= 1) {
        try {
          el.video.currentTime = nudge;
        } catch {}
      }

      if (wasPlaying) {
        el.video.play().catch(() => {});
        setTimeout(() => {
          if (wasPlaying && el.video.paused) {
            el.video.play().catch(() => {});
          }
        }, 60);
      }
    }

    // Ensure AudioContext is active and Web Audio gainNode is not muted
    if (audioEngine) {
      audioEngine.ensureAudioGraph();
    } else if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    applyVolumeToEngine();

    syncAudioTracksDropdown();
    const active = tracks[targetIdx];
    let label = active?.name || `Track ${targetIdx + 1}`;
    if (/japanese|ja/i.test(label) || /jpn/i.test(active?.lang || '')) label = 'Japanese';
    else if (/english|en/i.test(label) || /eng/i.test(active?.lang || '')) label = 'English';
    else if (/hungarian|magyar|hun|hu/i.test(label) || /hun|hu/i.test(active?.lang || '')) label = 'Hungarian';

    if (isUserInitiated && active) {
      const detectedLang = detectLanguageCodeFromTrack(active);
      if (detectedLang) {
        state.activeSessionAudioLang = detectedLang;
      }
      state.activeSessionAudioTrackName = active.name;
    }

    if (notify) {
      showToast(`Audio Track: ${label} (${targetIdx + 1}/${tracks.length})`);
    }

    syncForcedSubtitlesInBackground();
    if (state.sidebarTab === 'details') {
      renderVideoDetailsView();
    }
  }

  function cycleAudioTrack() {
    const tracks = getAudioTracksList();
    if (tracks.length <= 1) {
      showToast(tracks.length === 1 ? `Audio: ${tracks[0].name} (Single Track)` : 'No alternate audio track found');
      return;
    }
    const currentIdx = tracks.findIndex((t) => t.enabled);
    const nextIdx = (currentIdx + 1) % tracks.length;
    setAudioTrack(nextIdx, true, true);
  }

  function detectClientSubtitleLanguage(text) {
    return SUBTITLE_MODULE.detectSubtitleLanguage ? SUBTITLE_MODULE.detectSubtitleLanguage(text) : null;
  }

  function syncSubtitleTracksDropdown() {
    if (!el.selSubTrack || !el.rowSubTrack) return;
    const allSubTracks = state.probedSubtitleTracks || [];
    const subTracks = filterDialogueSubtitleTracks(allSubTracks);
    const forcedTracks = allSubTracks.filter((st) => st.isForced);

    if (subTracks.length === 0) {
      if (state.subCues && state.subCues.length > 0) {
        el.rowSubTrack.style.display = 'flex';
        const cleanBase = (state.subTrackName || state.subTrackLanguage || 'External Subtitles')
          .replace(/\s*\(\s*original\s*\)\s*/gi, ' ')
          .replace(/\s{2,}/g, ' ')
          .trim();
        const displayLabel = formatLabelWithTag(cleanBase, state.subTrackLanguage);
        if (el.lblSubTrackSub) {
          el.lblSubTrackSub.textContent = `${displayLabel} • 1 external subtitle loaded`;
        }
        const isOff = !state.subEnabled;
        el.selSubTrack.disabled = false;
        el.selSubTrack.innerHTML = `
          <option value="0" ${!isOff ? 'selected' : ''} style="background:#181818;color:#fff;">${escapeHtml(displayLabel)}</option>
          <option value="-1" ${isOff ? 'selected' : ''} style="background:#181818;color:#aaa;">Off</option>
        `;
        el.selSubTrack.value = isOff ? '-1' : '0';
        return;
      }

      if (forcedTracks.length > 0) {
        el.rowSubTrack.style.display = 'flex';
        const prefLang = getEffectiveForcedSubLanguage();
        const activeForced = forcedTracks.find((t) => matchesLanguage(t, prefLang))
          || forcedTracks.find((t) => matchesLanguage(t, 'en'))
          || forcedTracks[0];
        const forcedLabel = formatLabelWithTag(activeForced.name || 'Inserts', activeForced.lang);
        const insertsOn = state.settings?.showForcedSubtitles !== false;
        el.selSubTrack.disabled = true;
        el.selSubTrack.innerHTML = `<option value="-1" selected style="background:#181818;color:#aaa;">None (Off)</option>`;
        el.selSubTrack.value = '-1';
        if (el.lblSubTrackSub) {
          el.lblSubTrackSub.textContent = `No dialogue track • ${forcedLabel} (${insertsOn ? 'Inserts ON' : 'Inserts OFF'})`;
        }
        if (el.lblSubTrack && (!state.subCues || state.subCues.length === 0 || !state.subEnabled)) {
          el.lblSubTrack.textContent = insertsOn ? `${forcedLabel} Active` : 'Subtitles Off';
          el.lblSubTrack.title = insertsOn ? forcedLabel : '';
        }
        return;
      }

      el.selSubTrack.disabled = false;
      el.rowSubTrack.style.display = 'none';
      return;
    }

    el.selSubTrack.disabled = false;
    el.rowSubTrack.style.display = 'flex';
    const currentIdx = state.activeEmbeddedSubTrackIndex ?? -1;

    let optsHtml = `<option value="-1" ${currentIdx === -1 ? 'selected' : ''} style="background:#181818;color:#aaa;">Off / External</option>`;
    subTracks.forEach((st) => {
      const arrayIdx = allSubTracks.indexOf(st);
      const originalIdx = arrayIdx >= 0 ? arrayIdx : (st.index !== undefined ? st.index : 0);
      const baseName = (st.name || `Subtitle Track ${originalIdx + 1}`)
        .replace(/\s*\(\s*original\s*\)\s*/gi, ' ')
        .replace(/\s{2,}/g, ' ')
        .trim();
      const label = formatLabelWithTag(baseName, st.lang);
      optsHtml += `<option value="${originalIdx}" ${currentIdx === originalIdx ? 'selected' : ''} style="background:#181818;color:#fff;">${escapeHtml(label)}</option>`;
    });
    el.selSubTrack.innerHTML = optsHtml;
    el.selSubTrack.value = String(currentIdx);

    const activeTrack = allSubTracks[currentIdx];
    if (currentIdx >= 0 && activeTrack && !activeTrack.isForced) {
      const cleanActiveName = (activeTrack.name || `Track ${currentIdx + 1}`)
        .replace(/\s*\(\s*original\s*\)\s*/gi, ' ')
        .replace(/\s{2,}/g, ' ')
        .trim();
      const activeLabel = formatLabelWithTag(cleanActiveName, activeTrack.lang);
      if (el.lblSubTrackSub) {
        el.lblSubTrackSub.textContent = `${activeLabel} • ${subTracks.length} embedded track${subTracks.length > 1 ? 's' : ''} available`;
      }
      if (el.lblSubTrack && state.subEnabled) {
        el.lblSubTrack.textContent = `${activeLabel} Subtitles`;
        el.lblSubTrack.title = `${activeLabel} Subtitles`;
      }
    } else {
      if (el.lblSubTrackSub) {
        el.lblSubTrackSub.textContent = `${subTracks.length} embedded track${subTracks.length > 1 ? 's' : ''} available (Off)`;
      }
      if (el.lblSubTrack && (!state.subCues || state.subCues.length === 0 || !state.subEnabled)) {
        el.lblSubTrack.textContent = state.subEnabled ? 'No subtitle loaded' : 'Subtitles Off';
        el.lblSubTrack.title = '';
      }
    }
  }

  async function selectEmbeddedSubtitleTrack(trackIdx, isUserInitiated = false, notify = true) {
    if (!state.currentItem || !state.currentItem.filePath || !api.extractEmbeddedSubtitle) return;
    const subTracks = state.probedSubtitleTracks || [];
    const track = subTracks[trackIdx];
    if (!track || track.isForced) return;

    try {
      if (notify) showToast(`Loading ${track.name || 'embedded'} subtitle...`);
      const res = await api.extractEmbeddedSubtitle(state.currentItem.filePath, track.index !== undefined ? track.index : trackIdx);
      if (res && res.ok && res.content) {
        state.activeEmbeddedSubTrackIndex = trackIdx;
        state.subEnabled = true;
        if (isUserInitiated) {
          state.userExplicitSubState = true;
        }
        if (!track.name || track.name.startsWith('Subtitle Track') || !track.lang || track.lang === 'und') {
          const detected = detectClientSubtitleLanguage(res.content);
          if (detected) {
            track.name = detected.name;
            track.lang = detected.lang;
          }
        }
        const detectedCode = detectLanguageCodeFromTrack(track) || (track.lang ? normalizeLangCode(track.lang) : null);
        if (isUserInitiated && detectedCode) {
          state.activeSessionSubLang = detectedCode;
        }
        const displayLabel = formatLabelWithTag(track.name || 'Embedded', track.lang);
        loadSubtitleData({
          name: `${displayLabel} Subtitle`,
          content: res.content
        }, notify, isUserInitiated);
        if (el.swSubEnabled) el.swSubEnabled.classList.add('on');
        if (el.subtitleOverlay) el.subtitleOverlay.style.display = 'block';
        syncSubtitleTracksDropdown();
      } else if (notify) {
        showToast('Failed to extract subtitle track');
      }
    } catch (err) {
      console.warn('Failed to extract subtitle track:', err);
      if (notify) showToast('Error extracting subtitle');
    }
  }

  // ==================== PREFERRED LANGUAGE & SESSION SUBTITLES ====================
  let languagePreferenceAppliedAudio = false;
  let languagePreferenceAppliedSub = false;

  async function applyLanguagePreferencesOnLoad(probe = null) {
    if (!state.currentItem) return;

    const prefAudio = state.activeSessionAudioLang || state.preferredAudioLang || 'en';
    const audioTracks = getAudioTracksList();

    // 1. Audio Track Preference
    if (!languagePreferenceAppliedAudio) {
      if (prefAudio !== 'none') {
        if (audioTracks.length > 0) {
          let matchIdx = -1;
          if (state.activeSessionAudioTrackName) {
            matchIdx = audioTracks.findIndex((t) => t.name && t.name.toLowerCase() === state.activeSessionAudioTrackName.toLowerCase());
          }
          if (matchIdx < 0) {
            matchIdx = audioTracks.findIndex((t) => matchesLanguage(t, prefAudio));
          }
          if (matchIdx >= 0) {
            languagePreferenceAppliedAudio = true;
            const currentActive = audioTracks.findIndex((t) => t.enabled);
            if (currentActive !== matchIdx) {
              setAudioTrack(matchIdx, false, false);
            }
          } else if (audioTracks.length > 1) {
            languagePreferenceAppliedAudio = true;
          }
        }
      }
    }

    // 2. Subtitle Track & Visibility Preference
    // For local files, wait for ffprobe before finalizing subtitle preference if we still need
    // probed subtitle streams or probed audio language metadata for Fallback Subtitles.
    const isLocalFile = Boolean(state.currentItem.filePath && !state.currentItem.isNetworkStream);
    if (!probe && isLocalFile) {
      const missingSubProbe = !state.currentItem.autoSubPath && (!state.probedSubtitleTracks || state.probedSubtitleTracks.length === 0);
      const missingAudioProbeForFallback = Boolean(
        state.fallbackSubtitles &&
        (state.preferredAudioLang || 'en') !== 'none' &&
        (!state.probedAudioTracks || state.probedAudioTracks.length === 0)
      );
      if (missingSubProbe || missingAudioProbeForFallback) {
        return;
      }
    }

    if (!languagePreferenceAppliedSub) {
      // Check Fallback Subtitles: if Preferred Audio Language is missing, auto-enable subtitles in that language
      let needsFallbackSub = false;
      const effectiveAudioTracks = (probe && Array.isArray(probe.audioTracks) && probe.audioTracks.length > 0)
        ? probe.audioTracks
        : audioTracks;
      const fallbackPrefLang = state.preferredAudioLang || 'en';

      if (state.fallbackSubtitles && fallbackPrefLang !== 'none' && effectiveAudioTracks.length > 0) {
        const hasPreferredAudio = effectiveAudioTracks.some((t) => matchesLanguage(t, fallbackPrefLang));
        if (!hasPreferredAudio) {
          const hasKnownLanguage = effectiveAudioTracks.length > 1
            || effectiveAudioTracks.some((t) => Boolean(detectLanguageCodeFromTrack(t)));
          if (hasKnownLanguage) {
            needsFallbackSub = true;
          }
        }
      }

      const baseWantSubtitles = (state.userExplicitSubState !== null)
        ? Boolean(state.userExplicitSubState)
        : Boolean(state.autoPlaySubtitles);
      const wantSubtitles = baseWantSubtitles || needsFallbackSub;

      if (!wantSubtitles) {
        languagePreferenceAppliedSub = true;
        state.subEnabled = false;
        if (el.swSubEnabled) el.swSubEnabled.classList.remove('on');
        if (el.subtitleOverlay) el.subtitleOverlay.style.display = 'none';
        syncSubtitleTracksDropdown();
        return;
      }

      state.subEnabled = true;
      if (el.swSubEnabled) el.swSubEnabled.classList.add('on');
      if (el.subtitleOverlay) el.subtitleOverlay.style.display = 'block';

      const targetSubLang = needsFallbackSub
        ? fallbackPrefLang
        : (state.activeSessionSubLang || (state.preferredAudioLang !== 'none' ? state.preferredAudioLang : 'en'));

      const subTracks = probe?.subtitleTracks || state.probedSubtitleTracks || [];

      // 2A. Embedded regular dialogue subtitle tracks (never auto-select Inserts/Forced tracks here)
      const dialogueTracks = filterDialogueSubtitleTracks(subTracks);
      if (dialogueTracks.length > 0 && state.currentItem.filePath && api.extractEmbeddedSubtitle) {
        let matchSubIdx = -1;
        if (targetSubLang && targetSubLang !== 'none') {
          const match = dialogueTracks.find((s) => matchesLanguage(s, targetSubLang));
          if (match) matchSubIdx = subTracks.indexOf(match);
        }
        if (matchSubIdx < 0) {
          const matchEn = dialogueTracks.find((s) => matchesLanguage(s, 'en'));
          if (matchEn) matchSubIdx = subTracks.indexOf(matchEn);
        }
        if (matchSubIdx < 0) {
          matchSubIdx = subTracks.indexOf(dialogueTracks[0]);
        }

        if (matchSubIdx >= 0) {
          languagePreferenceAppliedSub = true;
          await selectEmbeddedSubtitleTrack(matchSubIdx, false, false);
          return;
        }
      }

      // 2B. Companion subtitle (.srt / .vtt)
      if (state.currentItem.autoSubPath) {
        languagePreferenceAppliedSub = true;
        if (state.subCues && state.subCues.length > 0) {
          updateActiveSubtitleCue();
          renderSubtitleBlocksOnSeekbar();
          syncSubtitleTracksDropdown();
          return;
        }
        const subData = await api.readSubtitle(state.currentItem.autoSubPath);
        if (subData) {
          loadSubtitleData(subData, false, false);
          return;
        }
      }

      // 2C. Chromium native textTracks (for network streams or non-extractable containers)
      if ((!isLocalFile || (probe && (!probe.subtitleTracks || probe.subtitleTracks.length === 0))) && el.video && el.video.textTracks && el.video.textTracks.length > 0) {
        let matchTtIdx = -1;
        if (targetSubLang && targetSubLang !== 'none') {
          for (let i = 0; i < el.video.textTracks.length; i++) {
            if (matchesLanguage(el.video.textTracks[i], targetSubLang)) {
              matchTtIdx = i;
              break;
            }
          }
        }
        if (matchTtIdx < 0) matchTtIdx = 0;
        if (matchTtIdx >= 0) {
          languagePreferenceAppliedSub = true;
          for (let j = 0; j < el.video.textTracks.length; j++) {
            el.video.textTracks[j].mode = (j === matchTtIdx) ? 'showing' : 'disabled';
          }
          return;
        }
      }

      if (probe) {
        languagePreferenceAppliedSub = true;
        // No regular dialogue subtitle track was loaded; keep Show Subtitles OFF (forced/inserts are handled separately)
        if (!state.subCues || state.subCues.length === 0) {
          state.subEnabled = false;
          if (el.swSubEnabled) el.swSubEnabled.classList.remove('on');
          syncSubtitleTracksDropdown();
        }
      }
    }
  }

  function getEffectiveForcedSubLanguage() {
    const audioTracks = getAudioTracksList();
    const activeAudio = audioTracks.find((t) => t.enabled) || audioTracks[0];
    let audioLang = '';
    if (activeAudio) {
      if (activeAudio.lang) audioLang = activeAudio.lang.toLowerCase();
      else if (/english|eng|dub/i.test(activeAudio.name)) audioLang = 'eng';
      else if (/japanese|jpn|orig/i.test(activeAudio.name)) audioLang = 'jpn';
      else if (/german|ger|deu|deutsch/i.test(activeAudio.name)) audioLang = 'deu';
      else if (/hungarian|hun|magyar/i.test(activeAudio.name)) audioLang = 'hun';
    }
    const normAudioLang = audioLang ? (normalizeLangCode(audioLang) || audioLang) : '';
    const sessionSubLang = state.activeSessionSubLang || (state.preferredAudioLang !== 'none' ? state.preferredAudioLang : 'en');
    if (normAudioLang && normAudioLang !== 'ja' && normAudioLang !== 'jpn') {
      return normAudioLang;
    }
    return sessionSubLang || 'en';
  }

  async function syncForcedSubtitlesInBackground(probe = null) {
    if (state.settings?.showForcedSubtitles === false) {
      state.forcedSubCues = [];
      updateActiveSubtitleCue();
      syncSubtitleTracksDropdown();
      return;
    }
    const item = getCurrentItem();
    if (!item || !item.filePath || !api.extractEmbeddedSubtitle) {
      state.forcedSubCues = [];
      return;
    }
    const allSubs = probe?.subtitleTracks || state.probedSubtitleTracks || [];
    const forcedTracks = allSubs.filter((t) => t.isForced);
    if (forcedTracks.length === 0) {
      state.forcedSubCues = [];
      return;
    }

    const preferredLang = getEffectiveForcedSubLanguage();
    let chosen = forcedTracks.find((t) => matchesLanguage(t, preferredLang));
    if (!chosen && preferredLang !== 'en') {
      chosen = forcedTracks.find((t) => matchesLanguage(t, 'en'));
    }
    if (!chosen) {
      chosen = forcedTracks[0];
    }

    if (!chosen) {
      state.forcedSubCues = [];
      return;
    }

    try {
      const trackIndex = chosen.index !== undefined ? chosen.index : allSubs.indexOf(chosen);
      const res = await api.extractEmbeddedSubtitle(item.filePath, trackIndex);
      if (res && res.ok && res.content && state.currentItem === item) {
        state.forcedSubCues = parseSubtitles(res.content);
        if (el.subtitleOverlay && state.forcedSubCues.length > 0) {
          el.subtitleOverlay.style.display = 'block';
        }
        updateActiveSubtitleCue();
        syncSubtitleTracksDropdown();
      }
    } catch (err) {
      console.warn('Failed to extract forced subtitles in background:', err);
    }
  }

  // ==================== HOVER THUMBNAIL ENGINE (NATIVE + FFMPEG STREAM) ====================
  const thumbVideo = document.createElement('video');
  thumbVideo.muted = true;
  thumbVideo.preload = 'auto';
  thumbVideo.playsInline = true;
  let thumbSeeking = false;
  let pendingThumbTime = null;

  const streamThumbImg = new Image();
  streamThumbImg.crossOrigin = 'anonymous';
  let streamThumbLoading = false;
  let pendingStreamThumbSec = null;
  let lastStreamThumbSec = -999;

  const hoverCtx = el.hoverPreviewCanvas.getContext('2d');

  thumbVideo.addEventListener('seeked', () => {
    drawFittedSourceToHover(thumbVideo, thumbVideo.videoWidth, thumbVideo.videoHeight);
    if (pendingThumbTime !== null && Math.abs(pendingThumbTime - thumbVideo.currentTime) > 0.15) {
      const nextT = pendingThumbTime;
      pendingThumbTime = null;
      try {
        thumbVideo.currentTime = nextT;
      } catch {
        thumbSeeking = false;
      }
    } else {
      pendingThumbTime = null;
      thumbSeeking = false;
    }
  });

  streamThumbImg.addEventListener('load', () => {
    drawFittedSourceToHover(streamThumbImg, streamThumbImg.naturalWidth, streamThumbImg.naturalHeight);
    if (pendingStreamThumbSec !== null && Math.abs(pendingStreamThumbSec - lastStreamThumbSec) >= 1.0) {
      const nextSec = pendingStreamThumbSec;
      pendingStreamThumbSec = null;
      triggerStreamThumbFetch(nextSec);
    } else {
      pendingStreamThumbSec = null;
      streamThumbLoading = false;
    }
  });

  streamThumbImg.addEventListener('error', () => {
    streamThumbLoading = false;
    pendingStreamThumbSec = null;
  });

  function triggerStreamThumbFetch(sec) {
    const item = getCurrentItem();
    if (!item) return;
    streamThumbLoading = true;
    lastStreamThumbSec = sec;
    streamThumbImg.src =
      `http://127.0.0.1:${state.aiPort}/api/thumb?path=${encodeURIComponent(item.filePath)}&t=${sec.toFixed(1)}&token=${encodeURIComponent(state.mediaToken || '')}`;
  }

  let thumbDebounceTimer = null;

  function cancelThumbDebounce() {
    if (thumbDebounceTimer) {
      clearTimeout(thumbDebounceTimer);
      thumbDebounceTimer = null;
    }
  }

  function requestThumbAt(seconds) {
    const currentItem = getCurrentItem();
    if (!currentItem || currentItem.isAudio || !state.showHoverThumb) {
      cancelThumbDebounce();
      drawPlaceholderThumb(currentItem?.isAudio ? 'AUDIO TRACK' : 'PREVIEW');
      return;
    }

    cancelThumbDebounce();
    thumbDebounceTimer = setTimeout(() => {
      thumbDebounceTimer = null;
      executeThumbRequestAt(seconds);
    }, 90);
  }

  function executeThumbRequestAt(seconds) {
    const currentItem = getCurrentItem();
    if (!currentItem || currentItem.isAudio || !state.showHoverThumb) return;

    if (state.streamMode) {
      const rounded = Math.round(seconds * 2) / 2;
      if (Math.abs(rounded - lastStreamThumbSec) < 0.5) return;
      if (!streamThumbLoading) {
        triggerStreamThumbFetch(rounded);
      } else {
        pendingStreamThumbSec = rounded;
      }
      return;
    }

    if (!thumbVideo.src || thumbVideo.readyState < 1) {
      drawPlaceholderThumb('LOADING...');
      return;
    }
    const clampedT = Math.max(0, Math.min(seconds, (thumbVideo.duration || seconds) - 0.05));
    if (!thumbSeeking) {
      thumbSeeking = true;
      try {
        thumbVideo.currentTime = clampedT;
      } catch {
        thumbSeeking = false;
      }
    } else {
      pendingThumbTime = clampedT;
    }
  }

  function drawFittedSourceToHover(source, sw, sh) {
    const cw = el.hoverPreviewCanvas.width;
    const ch = el.hoverPreviewCanvas.height;
    hoverCtx.fillStyle = '#090909';
    hoverCtx.fillRect(0, 0, cw, ch);
    if (!sw || !sh) return;

    const scale = Math.min(cw / sw, ch / sh);
    const dw = sw * scale;
    const dh = sh * scale;
    const dx = (cw - dw) / 2;
    const dy = (ch - dh) / 2;
    hoverCtx.drawImage(source, dx, dy, dw, dh);
  }

  function drawPlaceholderThumb(label) {
    const cw = el.hoverPreviewCanvas.width;
    const ch = el.hoverPreviewCanvas.height;
    hoverCtx.fillStyle = '#0D0D0D';
    hoverCtx.fillRect(0, 0, cw, ch);
    hoverCtx.fillStyle = '#555555';
    hoverCtx.font = '600 11px Segoe UI, sans-serif';
    hoverCtx.textAlign = 'center';
    hoverCtx.textBaseline = 'middle';
    hoverCtx.fillText(label, cw / 2, ch / 2);
  }

  // ==================== UTILITIES ====================
  function formatTime(sec, forceHours = false) {
    return HELPERS.formatTime(sec, forceHours);
  }

  let toastTimer = null;
  function showToast(msg, options = null) {
    if (options && options.actionText && typeof options.onAction === 'function') {
      el.osdToast.textContent = msg + ' ';
      const btn = document.createElement('button');
      btn.className = 'toast-action-btn';
      btn.textContent = options.actionText;
      btn.style.cssText = 'margin-left:8px;padding:2px 8px;background:rgba(255,255,255,0.2);border:1px solid rgba(255,255,255,0.4);border-radius:4px;color:#fff;cursor:pointer;font-size:11px;font-weight:600;';
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        options.onAction();
        el.osdToast.classList.remove('show');
      });
      el.osdToast.appendChild(btn);
    } else {
      el.osdToast.textContent = msg;
    }
    el.osdToast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.osdToast.classList.remove('show');
    }, 1700);
  }

  function hexToRgbString(hex) {
    const clean = hex.replace('#', '').trim();
    if (clean.length !== 6) return '224, 122, 22';
    const r = parseInt(clean.slice(0, 2), 16) || 0;
    const g = parseInt(clean.slice(2, 4), 16) || 0;
    const b = parseInt(clean.slice(4, 6), 16) || 0;
    return `${r}, ${g}, ${b}`;
  }

  function brightenHex(hex, amount = 22) {
    const clean = hex.replace('#', '').trim();
    if (clean.length !== 6) return hex;
    const clamp = (n) => Math.max(0, Math.min(255, n));
    const r = clamp((parseInt(clean.slice(0, 2), 16) || 0) + amount);
    const g = clamp((parseInt(clean.slice(2, 4), 16) || 0) + amount);
    const b = clamp((parseInt(clean.slice(4, 6), 16) || 0) + amount);
    return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
  }

  function getCurrentItem() {
    return state.currentItem || null;
  }

  // ==================== THEME & PREFERENCES PERSISTENCE ====================
  function applyThemeMode(mode, persist = true) {
    const targetMode = mode === 'light' ? 'light' : 'dark';
    state.themeMode = targetMode;
    const root = document.documentElement;
    root.setAttribute('data-theme', targetMode);
    if (el.app) el.app.setAttribute('data-theme', targetMode);

    if (el.btnThemeDark) {
      el.btnThemeDark.classList.toggle('active', targetMode === 'dark');
    }
    if (el.btnThemeLight) {
      el.btnThemeLight.classList.toggle('active', targetMode === 'light');
    }
    if (el.menuThemeLabel) {
      el.menuThemeLabel.textContent = targetMode === 'dark' ? 'Dark' : 'Light';
    }

    if (persist) savePreferences();
    updateChromeSolidity();
    pushPlayerStatus();
  }

  let cachedAccentRgb = '224, 122, 22';

  function applyAccent(keyOrHex, persist = true) {
    const root = document.documentElement;
    if (ACCENT_PRESETS[keyOrHex]) {
      const p = ACCENT_PRESETS[keyOrHex];
      state.accentKey = keyOrHex;
      state.customAccentHex = null;
      root.style.setProperty('--accent', p.hex);
      root.style.setProperty('--accent-hover', p.hover);
      root.style.setProperty('--accent-rgb', p.rgb);
      cachedAccentRgb = p.rgb;
      el.inpCustomAccent.value = p.hex;
      el.lblActiveAccent.textContent = `${p.hex} (${p.label})`;
    } else if (typeof keyOrHex === 'string' && keyOrHex.startsWith('#')) {
      const hex = keyOrHex.toUpperCase();
      state.accentKey = 'custom';
      state.customAccentHex = hex;
      root.style.setProperty('--accent', hex);
      root.style.setProperty('--accent-hover', brightenHex(hex, 24));
      const rgb = hexToRgbString(hex);
      root.style.setProperty('--accent-rgb', rgb);
      cachedAccentRgb = rgb;
      el.inpCustomAccent.value = hex;
      el.lblActiveAccent.textContent = `${hex} (Custom)`;
    }

    document.querySelectorAll('.swatch-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.accent === state.accentKey);
    });

    if (persist) savePreferences();
    pushPlayerStatus();
  }

  let savePrefsTimer = null;

  function savePreferences(immediate = false) {
    if (immediate) {
      if (savePrefsTimer) {
        clearTimeout(savePrefsTimer);
        savePrefsTimer = null;
      }
      savePreferencesSync();
      return;
    }
    if (savePrefsTimer) return;
    savePrefsTimer = setTimeout(() => {
      savePrefsTimer = null;
      savePreferencesSync();
    }, 250);
  }

  function savePreferencesSync() {
    if (savePrefsTimer) {
      clearTimeout(savePrefsTimer);
      savePrefsTimer = null;
    }
    if (!state.rememberState) {
      localStorage.removeItem(STORAGE_KEY);
      return;
    }
    const curTime = getCurrentTime();
    const curFolder = state.libraryFolder || state.savedLastFolder || null;
    const curItem = state.currentItem || state.savedLastItem || null;
    const curQueue = state.queue && state.queue.length > 0 ? state.queue : (state.savedLastQueue || null);

    const data = {
      volume: state.volume,
      themeMode: state.themeMode,
      accentKey: state.accentKey,
      customAccentHex: state.customAccentHex,
      showHoverThumb: state.showHoverThumb,
      autoHideFs: state.autoHideFs,
      autoLoadFolder: state.autoLoadFolder,
      autoLoadSub: state.autoLoadSub,
      autoPlaySubtitles: state.autoPlaySubtitles,
      preferredAudioLang: state.preferredAudioLang,
      fallbackSubtitles: state.fallbackSubtitles,
      rememberState: state.rememberState,
      resumeLastVideo: state.resumeLastVideo,
      autoPauseOnMinimize: state.autoPauseOnMinimize,
      subTimelineBlocks: state.subTimelineBlocks,
      subSizePx: state.subSizePx,
      subEnabled: state.subEnabled,
      showForcedSubtitles: state.settings?.showForcedSubtitles !== false,
      subFont: state.subFont,
      subColor: state.subColor,
      subBgStyle: state.subBgStyle,
      eqPreset: state.eqPreset,
      visualizerEnabled: state.visualizerEnabled,
      visualizerStyle: state.visualizerStyle,
      showRemainingTime: state.showRemainingTime,
      sidebarShortcuts: state.sidebarShortcuts,
      sidebarTab: state.sidebarTab,
      dismissShortcutPrompt: state.dismissShortcutPrompt,
      ignoredUpdateVersion: state.ignoredUpdateVersion,
      keybindings: state.keybindings,
      hotkeySettings: state.hotkeySettings,
      repeatMode: state.repeatMode,
      loop: state.loop,
      shuffle: state.shuffle,
      nightMode: state.nightMode,
      audioDelayMs: state.audioDelayMs,
      history: sanitizeHistoryForStorage(state.history, 100),
      seekbarThumbStyle: state.seekbarThumbStyle,
      ghostOpacity: state.ghostOpacity,
      bottomBarIcons: state.bottomBarIcons,
      speedChipsVisible: state.speedChipsVisible,
      skipMode: state.skipMode,
      aniSkipEnabled: state.aniSkipEnabled,
      watchedQueuePaths: state.queue && state.queue.length > 0 ? (state.watchedQueuePaths || []) : (state.savedLastQueueWatched || []),
      videoFit: state.videoFit,
      brightness: state.brightness,
      contrast: state.contrast,
      saturation: state.saturation,
      alwaysOnTop: state.alwaysOnTop,
      lastMediaItem: sanitizeMediaItemForStorage(curItem),
      lastFolder: sanitizeFolderForStorage(curFolder),
      lastPositionSec: curTime > 3 ? curTime : (state.savedLastPosition || 0),
      lastQueue: sanitizeQueueForStorage(curQueue, 200),
      lastQueueIndex: state.queue && state.queue.length > 0 ? state.queueIndex : (state.savedLastQueueIndex ?? -1)
    };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch (err) {
      console.warn('[CopyCat] Could not save preferences:', err && err.message);
    }
  }

  function loadPreferences() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem('vlcopycat_prefs_v1');
      if (!raw) return;
      const d = JSON.parse(raw);
      if (typeof d.volume === 'number') state.volume = d.volume;
      if (d.themeMode === 'light' || d.themeMode === 'dark') {
        state.themeMode = d.themeMode;
      } else {
        state.themeMode = 'dark';
      }
      applyThemeMode(state.themeMode, false);
      if (typeof d.showHoverThumb === 'boolean') state.showHoverThumb = d.showHoverThumb;
      if (typeof d.autoHideFs === 'boolean') state.autoHideFs = d.autoHideFs;
      if (typeof d.dismissShortcutPrompt === 'boolean') state.dismissShortcutPrompt = d.dismissShortcutPrompt;
      if (typeof d.ignoredUpdateVersion === 'string') state.ignoredUpdateVersion = d.ignoredUpdateVersion;
      if (typeof d.autoLoadFolder === 'boolean') state.autoLoadFolder = d.autoLoadFolder;
      if (typeof d.autoLoadSub === 'boolean') state.autoLoadSub = d.autoLoadSub;
      if (typeof d.autoPlaySubtitles === 'boolean') state.autoPlaySubtitles = d.autoPlaySubtitles;
      if (typeof d.preferredAudioLang === 'string') state.preferredAudioLang = d.preferredAudioLang;
      if (typeof d.fallbackSubtitles === 'boolean') state.fallbackSubtitles = d.fallbackSubtitles;
      if (typeof d.rememberState === 'boolean') state.rememberState = d.rememberState;
      if (typeof d.resumeLastVideo === 'boolean') state.resumeLastVideo = d.resumeLastVideo;
      if (typeof d.autoPauseOnMinimize === 'boolean') state.autoPauseOnMinimize = d.autoPauseOnMinimize;
      if (typeof d.subTimelineBlocks === 'boolean') state.subTimelineBlocks = d.subTimelineBlocks;
      if (typeof d.subSizePx === 'number') state.subSizePx = d.subSizePx;
      if (typeof d.subEnabled === 'boolean') state.subEnabled = d.subEnabled;
      if (typeof d.showForcedSubtitles === 'boolean') {
        if (!state.settings) state.settings = {};
        state.settings.showForcedSubtitles = d.showForcedSubtitles;
      }
      if (typeof d.visualizerEnabled === 'boolean') state.visualizerEnabled = d.visualizerEnabled;
      if (typeof d.alwaysOnTop === 'boolean') state.alwaysOnTop = d.alwaysOnTop;
      if (typeof d.videoFit === 'string') state.videoFit = d.videoFit;
      if (typeof d.brightness === 'number') state.brightness = d.brightness;
      if (typeof d.contrast === 'number') state.contrast = d.contrast;
      if (typeof d.saturation === 'number') state.saturation = d.saturation;
      if (typeof d.eqPreset === 'string') state.eqPreset = d.eqPreset;
      if (typeof d.showRemainingTime === 'boolean') state.showRemainingTime = d.showRemainingTime;
      if (Array.isArray(d.sidebarShortcuts)) state.sidebarShortcuts = d.sidebarShortcuts;
      // Default sidebar tab is always 'library' ("Folder Library") on startup
      state.sidebarTab = 'library';
      if (['off', 'all', 'one'].includes(d.repeatMode)) state.repeatMode = d.repeatMode;
      if (typeof d.loop === 'boolean') state.loop = d.loop;
      if (typeof d.shuffle === 'boolean') state.shuffle = d.shuffle;
      if (typeof d.nightMode === 'boolean') state.nightMode = d.nightMode;
      if (typeof d.audioDelayMs === 'number') state.audioDelayMs = d.audioDelayMs;
      if (Array.isArray(d.history)) state.history = sanitizeHistoryForStorage(d.history, 100);
      if (['cone', 'paw', 'pill'].includes(d.seekbarThumbStyle)) {
        state.seekbarThumbStyle = d.seekbarThumbStyle;
      } else {
        state.seekbarThumbStyle = 'pill';
      }
      if (['bars', 'waveform', 'aura'].includes(d.visualizerStyle)) state.visualizerStyle = d.visualizerStyle;
      if (typeof d.ghostOpacity === 'number') state.ghostOpacity = d.ghostOpacity;
      if (d.bottomBarIcons && typeof d.bottomBarIcons === 'object') {
        state.bottomBarIcons = { ...state.bottomBarIcons, ...d.bottomBarIcons };
      }
      if (typeof d.subFont === 'string') state.subFont = d.subFont;
      if (typeof d.subColor === 'string') state.subColor = d.subColor;
      if (['shadow', 'box-translucent', 'box-solid'].includes(d.subBgStyle)) state.subBgStyle = d.subBgStyle;
      if (Array.isArray(d.speedChipsVisible)) state.speedChipsVisible = d.speedChipsVisible;
      if (['prompt', 'never', 'skip_ending', 'skip_all'].includes(d.skipMode)) {
        state.skipMode = d.skipMode;
      } else {
        state.skipMode = 'prompt';
      }
      if (typeof d.aniSkipEnabled === 'boolean') {
        state.aniSkipEnabled = d.aniSkipEnabled;
      } else {
        state.aniSkipEnabled = false;
      }
      state.watchedQueuePaths = [];
      if (Array.isArray(d.watchedQueuePaths)) {
        state.savedLastQueueWatched = d.watchedQueuePaths.slice(0, 300);
      }

      // Playback speed always reverts to standard 1.0 after closing the app
      state.speed = 1.0;

      if (d.hotkeySettings && typeof d.hotkeySettings === 'object') {
        state.hotkeySettings = {
          volumeStep: typeof d.hotkeySettings.volumeStep === 'number' ? d.hotkeySettings.volumeStep : DEFAULT_HOTKEY_SETTINGS.volumeStep,
          seekSmallSec: typeof d.hotkeySettings.seekSmallSec === 'number' ? d.hotkeySettings.seekSmallSec : DEFAULT_HOTKEY_SETTINGS.seekSmallSec,
          seekLargeSec: typeof d.hotkeySettings.seekLargeSec === 'number' ? d.hotkeySettings.seekLargeSec : DEFAULT_HOTKEY_SETTINGS.seekLargeSec,
          speedStep: typeof d.hotkeySettings.speedStep === 'number' ? d.hotkeySettings.speedStep : DEFAULT_HOTKEY_SETTINGS.speedStep
        };
      } else {
        state.hotkeySettings = { ...DEFAULT_HOTKEY_SETTINGS };
      }

      if (d.keybindings && typeof d.keybindings === 'object') {
        state.keybindings = { ...cloneDefaultKeybindings(), ...d.keybindings };
      } else {
        state.keybindings = cloneDefaultKeybindings();
      }

      if (d.rememberState) {
        if (d.lastMediaItem) state.savedLastItem = sanitizeMediaItemForStorage(d.lastMediaItem);
        if (d.lastFolder && d.lastFolder.folderPath) {
          state.savedLastFolder = sanitizeFolderForStorage(d.lastFolder);
        }
        if (typeof d.lastPositionSec === 'number') state.savedLastPosition = d.lastPositionSec;
        if (Array.isArray(d.lastQueue) && d.lastQueue.length > 0) {
          state.savedLastQueue = sanitizeQueueForStorage(d.lastQueue, 200);
          state.savedLastQueueIndex = typeof d.lastQueueIndex === 'number' ? d.lastQueueIndex : -1;
        }
      }

      if (d.accentKey === 'custom' && d.customAccentHex) {
        applyAccent(d.customAccentHex, false);
      } else if (d.accentKey && ACCENT_PRESETS[d.accentKey]) {
        applyAccent(d.accentKey, false);
      }
    } catch (err) {
      console.warn('[CopyCat] Could not load saved preferences, using defaults:', err && err.message);
    }
  }

  function syncSwitchesUI() {
    if (el.swVisualizer) el.swVisualizer.classList.toggle('on', state.visualizerEnabled);
    if (el.swSubEnabled) el.swSubEnabled.classList.toggle('on', state.subEnabled);
    if (el.swForcedSubEnabled) el.swForcedSubEnabled.classList.toggle('on', state.settings?.showForcedSubtitles !== false);
    if (el.swHoverThumb) el.swHoverThumb.classList.toggle('on', state.showHoverThumb);
    if (el.swAutohideFs) el.swAutohideFs.classList.toggle('on', state.autoHideFs);
    if (el.swAlwaysOnTop) el.swAlwaysOnTop.classList.toggle('on', state.alwaysOnTop);
    if (el.swAutoloadFolder) el.swAutoloadFolder.classList.toggle('on', state.autoLoadFolder);
    if (el.swAutoloadSub) el.swAutoloadSub.classList.toggle('on', state.autoLoadSub);
    if (el.swAutoplaySubtitles) el.swAutoplaySubtitles.classList.toggle('on', state.autoPlaySubtitles);
    if (el.swFallbackSubtitles) el.swFallbackSubtitles.classList.toggle('on', Boolean(state.fallbackSubtitles));
    if (el.selPreferredAudioLang) el.selPreferredAudioLang.value = state.preferredAudioLang || 'en';
    if (el.swRememberState) el.swRememberState.classList.toggle('on', state.rememberState);
    if (el.swResumePlayback) el.swResumePlayback.classList.toggle('on', Boolean(state.resumeLastVideo));
    if (el.swAutoPauseMinimize) el.swAutoPauseMinimize.classList.toggle('on', Boolean(state.autoPauseOnMinimize));

    if (el.selEqPreset) el.selEqPreset.value = state.eqPreset;
    if (el.selSkipMode) el.selSkipMode.value = state.skipMode;
    if (el.selPopSkipMode) el.selPopSkipMode.value = state.skipMode;
    if (el.swAniSkipEnabled) el.swAniSkipEnabled.classList.toggle('on', Boolean(state.aniSkipEnabled));
    if (el.selSleepTimer) el.selSleepTimer.value = String(state.sleepTimer?.minutes || 0);
    if (el.rngSubSize) el.rngSubSize.value = String(state.subSizePx);
    if (el.lblSubSize) el.lblSubSize.textContent = `${state.subSizePx}px`;
    if (el.subtitleOverlay) el.subtitleOverlay.style.fontSize = `${state.subSizePx}px`;

    if (el.selVideoFit) el.selVideoFit.value = state.videoFit || 'contain';
    if (el.rngBrightness) el.rngBrightness.value = String(state.brightness ?? 100);
    if (el.lblBrightness) el.lblBrightness.textContent = `${state.brightness ?? 100}%`;
    if (el.rngContrast) el.rngContrast.value = String(state.contrast ?? 100);
    if (el.lblContrast) el.lblContrast.textContent = `${state.contrast ?? 100}%`;
    if (el.rngSaturation) el.rngSaturation.value = String(state.saturation ?? 100);
    if (el.lblSaturation) el.lblSaturation.textContent = `${state.saturation ?? 100}%`;
    if (el.menuAlwaysTopLabel) {
      el.menuAlwaysTopLabel.textContent = state.alwaysOnTop
        ? '✓ Window Pinned Always on Top'
        : 'Pin Window Always on Top';
    }
  }

  async function resetAllSettingsToDefault() {
    state.volume = 100;
    state.muted = false;
    state.speed = 1.0;
    state.loop = false;
    state.repeatMode = 'off';
    state.shuffle = false;
    state.nightMode = false;
    state.audioDelayMs = 0;
    state.showRemainingTime = true;

    state.videoFit = 'contain';
    state.brightness = 100;
    state.contrast = 100;
    state.saturation = 100;

    state.eqPreset = 'flat';
    state.visualizerEnabled = false;
    state.visualizerStyle = 'bars';

    state.subEnabled = true;
    state.subTimelineBlocks = true;
    state.subSizePx = 22;
    state.subOffsetMs = 0;
    state.subFont = "'Segoe UI Variable Text', system-ui, sans-serif";
    state.subColor = '#FFFFFF';
    state.subBgStyle = 'shadow';

    state.themeMode = 'dark';
    state.accentKey = 'orange';
    state.customAccentHex = null;
    state.showHoverThumb = true;
    state.autoHideFs = true;
    state.alwaysOnTop = false;
    state.autoLoadFolder = true;
    state.autoLoadSub = true;
    state.autoPlaySubtitles = true;
    state.rememberState = true;
    state.resumeLastVideo = false;
    state.seekbarThumbStyle = 'pill';
    state.isGhostMode = false;
    state.ghostOpacity = 75;
    state.bottomBarIcons = {
      step: false,
      shuffle: false,
      repeat: false,
      ab: false,
      night: false,
      snapshot: false
    };
    state.speedChipsVisible = ['0.5', '0.75', '1', '1.25', '1.5', '2'];
    state.skipMode = 'prompt';
    state.aniSkipEnabled = false;
    state.watchedQueuePaths = [];
    state.stopAfterCurrent = false;
    if (!state.settings) state.settings = {};
    state.settings.showForcedSubtitles = true;
    setSleepTimer(0);

    state.hotkeySettings = { ...DEFAULT_HOTKEY_SETTINGS };
    state.keybindings = cloneDefaultKeybindings();

    if (api && api.getQuickFolders) {
      try {
        const defaultQuickFolders = await api.getQuickFolders();
        state.sidebarShortcuts = defaultQuickFolders.map((q) => ({ label: q.label, path: q.path }));
        renderSidebarShortcuts();
      } catch {}
    }

    try {
      localStorage.removeItem(STORAGE_KEY);
      localStorage.removeItem('vlcopycat_prefs_v1');
    } catch {}

    applyThemeMode('dark', false);
    applyAccent('orange', false);
    applyVolumeToEngine();
    applyVideoAppearance();
    applySeekbarThumbStyle('pill', false);
    applySubtitleAppearance(false);
    applyEqualizer();
    applyNightModeAndDelay();
    setSpeed(1.0, false);
    toggleGhostMode(false);
    setGhostOpacity(75, false);

    if (el.selVisualizerStyle) el.selVisualizerStyle.value = 'bars';

    if (api && api.setAlwaysOnTop) {
      api.setAlwaysOnTop(false).catch(() => {});
    }

    syncSwitchesUI();
    syncRepeatUI();
    syncNightModeUI();
    syncBottomBarIconsUI(false);
    syncSpeedChipsUI(false);
    syncHotkeyInputsUI();
    renderHotkeysTable();
    updateVisualizerVisibility();
    updateBottomSpeedBadge();

    savePreferences();
    showToast('All settings reset to default');
  }

  // ==================== SUBTITLE PARSER (.SRT & .VTT) ====================
  function ensureSubtitleEngine() {
    if (!subtitleEngine && SUBTITLE_MODULE.createSubtitleEngine) {
      subtitleEngine = SUBTITLE_MODULE.createSubtitleEngine({
        overlay: el.subtitleOverlay,
        seekbarBlocks: el.seekbarSubBlocks
      });
    }
    if (subtitleEngine) {
      subtitleEngine.setElements(el.subtitleOverlay, el.seekbarSubBlocks);
      subtitleEngine.subEnabled = Boolean(state.subEnabled);
      subtitleEngine.showForcedSubtitles = state.settings?.showForcedSubtitles !== false;
      subtitleEngine.subOffsetMs = state.subOffsetMs || 0;
    }
    return subtitleEngine;
  }

  function parseSubtitles(rawText) {
    if (SUBTITLE_MODULE.parseSubtitles) {
      return SUBTITLE_MODULE.parseSubtitles(rawText);
    }
    return [];
  }

  function loadSubtitleData(subObj, notify = true, isUserInitiated = false) {
    lastActiveSubCue = null;
    if (!subObj || !subObj.content) {
      clearSubtitles();
      return;
    }
    state.loadedExternalSubData = subObj;
    state.subCues = parseSubtitles(subObj.content);
    const detected = detectClientSubtitleLanguage(subObj.content);
    state.subTrackLanguage = detected ? detected.name : '';
    const tag = detected?.lang ? formatLanguageTag(detected.lang) : '';
    state.subTrackName = subObj.name
      ? subObj.name
      : (detected ? `${detected.name}${tag ? ` [${tag}]` : ''} Subtitles` : 'External Subtitles');
    state.subOffsetMs = 0;

    if (isUserInitiated) {
      state.userExplicitSubState = true;
      state.subEnabled = true;
      const detectedCode = detected?.lang ? normalizeLangCode(detected.lang) : detectLanguageCodeFromTrack(subObj.name);
      if (detectedCode) {
        state.activeSessionSubLang = detectedCode;
      }
      if (el.swSubEnabled) el.swSubEnabled.classList.add('on');
      if (el.subtitleOverlay) el.subtitleOverlay.style.display = 'block';
    }

    if (el.lblSubTrack) {
      el.lblSubTrack.textContent = state.subTrackName;
      el.lblSubTrack.title = subObj.name || state.subTrackName;
    }
    el.btnSubPop.classList.toggle('active', state.subEnabled && state.subCues.length > 0);
    renderSubtitleBlocksOnSeekbar();
    updateActiveSubtitleCue();
    syncSubtitleTracksDropdown();
    if (notify) {
      showToast(`Subtitles loaded: ${state.subTrackName} (${state.subCues.length} lines)`);
    }
  }

  function clearSubtitles() {
    lastActiveSubCue = null;
    state.subCues = [];
    state.forcedSubCues = [];
    state.subTrackName = null;
    state.subTrackLanguage = '';
    state.subOffsetMs = 0;
    state.activeEmbeddedSubTrackIndex = -1;
    if (subtitleEngine) {
      subtitleEngine.clear();
    }
    if (el.lblSubTrack) {
      el.lblSubTrack.textContent = 'No subtitle loaded';
      el.lblSubTrack.title = '';
    }
    el.subtitleOverlay.classList.remove('visible');
    el.subtitleOverlay.textContent = '';
    el.seekbarSubBlocks.innerHTML = '';
    el.btnSubPop.classList.remove('active');
    syncSubtitleTracksDropdown();
  }

  function renderSubtitleBlocksOnSeekbar() {
    const engine = ensureSubtitleEngine();
    if (engine) {
      engine.subCues = state.subCues;
      engine.subEnabled = state.subEnabled && state.subTimelineBlocks;
      engine.subOffsetMs = state.subOffsetMs;
      engine.renderSeekbarBlocks(getDuration());
    } else {
      el.seekbarSubBlocks.innerHTML = '';
    }
  }

  let lastActiveSubCue = null;

  function updateActiveSubtitleCue() {
    if (!getCurrentItem() || !el.subtitleOverlay) {
      if (lastActiveSubCue !== null) {
        lastActiveSubCue = null;
        el.subtitleOverlay.classList.remove('visible');
        el.subtitleOverlay.textContent = '';
      }
      return;
    }

    const engine = ensureSubtitleEngine();
    if (engine) {
      engine.subCues = state.subCues;
      engine.forcedSubCues = state.forcedSubCues;
      engine.subEnabled = state.subEnabled;
      engine.showForcedSubtitles = state.settings?.showForcedSubtitles !== false;
      engine.subOffsetMs = state.subOffsetMs;
      const active = engine.updateActiveCue(getCurrentTime());
      lastActiveSubCue = active;
    }
  }

  // ==================== UNIVERSAL FFMPEG LIVE STREAM ENGINE ====================
  function buildStreamUrl(filePath, startSec, audioPath = '') {
    const validStart = (Number.isFinite(startSec) && startSec > 0) ? startSec.toFixed(2) : '0.00';
    const params = new URLSearchParams({
      path: filePath,
      start: validStart,
      vcodec: state.streamVideoCodec || '',
      transcode: state.streamForceTranscode ? '1' : '0'
    });
    if (audioPath) {
      params.set('audio', audioPath);
    }
    params.set('token', state.mediaToken || '');
    return `http://127.0.0.1:${state.aiPort}/api/stream?${params.toString()}`;
  }

  async function startFfmpegStreamPlayback(item, startSec = 0, autoPlay = true, forceTranscode = false) {
    const isNet = Boolean(item.isNetworkStream || /^https?:\/\//i.test(item.filePath || ''));
    const probe = (isNet || !api || !api.probeMedia) ? null : await api.probeMedia(item.filePath);
    state.streamMode = true;
    state.streamOffset = startSec;
    state.streamDuration = probe?.duration || item.duration || 0;
    state.streamVideoCodec = probe?.videoCodec || item.videoCodec || (isNet ? 'h264' : '');
    state.streamForceTranscode = forceTranscode;
    state.currentChapters = probe?.chapters || [];
    state.chaptersSource = state.currentChapters.length > 0 ? 'embedded' : 'none';
    state.currentSegments = classifySegments(state.currentChapters, state.streamDuration, item);
    lastStreamThumbSec = -999;

    if (probe) {
      state.currentMediaProbe = probe;
      if (state.sidebarTab === 'details') {
        renderVideoDetailsView();
      }
      if (Array.isArray(probe.audioTracks) && probe.audioTracks.length > 0) {
        state.probedAudioTracks = probe.audioTracks;
        syncAudioTracksDropdown();
      }
      if (Array.isArray(probe.subtitleTracks)) {
        state.probedSubtitleTracks = probe.subtitleTracks;
        syncSubtitleTracksDropdown();
      }
      applyLanguagePreferencesOnLoad(probe);
      syncForcedSubtitlesInBackground(probe);
    }

    thumbVideo.removeAttribute('src');
    el.video.crossOrigin = 'anonymous';
    el.video.loop = false; // Handled manually on 'ended' so loop starts at 0:00
    el.video.src = buildStreamUrl(item.filePath, startSec, item.audioStreamUrl || '');
    el.video.playbackRate = state.speed;
    updateBottomSpeedBadge();

    updateTimelineUI();
    renderSubtitleBlocksOnSeekbar();
    renderChapterMarkersOnSeekbar();
    if (!isNet && state.currentChapters.length === 0) {
      maybeResolveAniSkipChapters(item, state.streamDuration);
    }

    if (autoPlay) {
      playMedia();
    } else {
      updateTransportUI();
    }
    pushPlayerStatus();
  }

  function reloadStreamAt(targetSec, shouldPlay, isSegmentSkip = false) {
    const item = getCurrentItem();
    if (!item || !state.streamMode) return;
    const dur = getDuration();
    const clamped = dur > 0 ? Math.max(0, Math.min(dur - 0.25, targetSec)) : Math.max(0, targetSec);
    state.streamOffset = clamped;
    lastActiveSubCue = null;
    if (!isSegmentSkip) {
      state.lastSkippedSegmentId = null;
    }
    updateActiveSubtitleCue();
    el.video.crossOrigin = 'anonymous';
    el.video.src = buildStreamUrl(item.filePath, clamped, item.audioStreamUrl || '');
    el.video.playbackRate = state.speed;
    updateTimelineUI();
    if (shouldPlay) {
      playMedia();
    }
  }

  // ==================== SESSION RESTORE & PROMPT HELPERS ====================
  let resumePromptTimer = null;
  let queuePromptTimer = null;

  function isSameMediaItem(a, b) {
    if (!a || !b) return false;
    const pathA = (a.filePath || a.path || '').toLowerCase();
    const pathB = (b.filePath || b.path || '').toLowerCase();
    if (pathA && pathB && pathA === pathB) return true;
    const nameA = (a.name || a.title || '').toLowerCase();
    const nameB = (b.name || b.title || '').toLowerCase();
    if (nameA && nameB && nameA === nameB) return true;
    return false;
  }

  function updateBannerStacking() {
    const resumeVisible = el.resumePromptBanner && el.resumePromptBanner.classList.contains('visible');
    if (el.queuePromptBanner) {
      el.queuePromptBanner.classList.toggle('stacked-above', resumeVisible);
    }
  }

  function hideResumePrompt() {
    if (resumePromptTimer) {
      clearTimeout(resumePromptTimer);
      resumePromptTimer = null;
    }
    if (el.resumePromptBanner) {
      el.resumePromptBanner.classList.remove('visible');
    }
    updateBannerStacking();
  }

  function hideQueuePrompt() {
    if (queuePromptTimer) {
      clearTimeout(queuePromptTimer);
      queuePromptTimer = null;
    }
    if (el.queuePromptBanner) {
      el.queuePromptBanner.classList.remove('visible');
    }
    updateBannerStacking();
  }

  function checkSessionPromptsForOpenedItem(item) {
    if (!item) return;

    // 1. Resume prompt: if this opened item matches previous session file and saved progress > 4s
    if (state.savedLastItem && state.savedLastPosition > 4 && isSameMediaItem(item, state.savedLastItem)) {
      const resumePos = Math.max(0, Math.round(state.savedLastPosition) - 5);
      if (el.resumePromptDesc) {
        el.resumePromptDesc.textContent = `Resume playback at ${formatTime(resumePos)}?`;
      }
      if (el.resumePromptBanner) {
        el.resumePromptBanner.classList.add('visible');
        updateBannerStacking();
        if (resumePromptTimer) clearTimeout(resumePromptTimer);
        resumePromptTimer = setTimeout(hideResumePrompt, 7000);
      }
    }

    // 2. Previous queue prompt: if previous session had a queue and this item was part of it
    if (
      Array.isArray(state.savedLastQueue) &&
      state.savedLastQueue.length > 0 &&
      (!state.queue || state.queue.length === 0)
    ) {
      const matchIdx = state.savedLastQueue.findIndex((q) => isSameMediaItem(q, item));
      if (matchIdx !== -1) {
        if (el.queuePromptDesc) {
          el.queuePromptDesc.textContent = `This video was part of your previous queue (${state.savedLastQueue.length} videos).`;
        }
        if (el.queuePromptBanner) {
          el.queuePromptBanner.classList.add('visible');
          updateBannerStacking();
          if (queuePromptTimer) clearTimeout(queuePromptTimer);
          queuePromptTimer = setTimeout(hideQueuePrompt, 7000);
        }
      }
    }
  }

  // ==================== MEDIA LOADING, FOLDER PLAYBACK & EXPLICIT QUEUE ====================
  let activeHls = null;

  function destroyActiveHls() {
    if (activeHls) {
      try {
        activeHls.destroy();
      } catch {}
      activeHls = null;
    }
    state.hls = null;
  }

  async function resetPlayerToIdle() {
    stopHold2x();
    hideResumePrompt();
    hideQueuePrompt();
    destroyActiveHls();
    if (streamSeekDebounceTimer) {
      clearTimeout(streamSeekDebounceTimer);
      streamSeekDebounceTimer = null;
    }
    if (deltaSeekDebounceTimer) {
      clearTimeout(deltaSeekDebounceTimer);
      deltaSeekDebounceTimer = null;
    }
    state.scrubPreviewTime = null;
    pauseMedia();
    if (api && api.stopStream) {
      try { await api.stopStream(); } catch {}
    }
    el.video.removeAttribute('src');
    thumbVideo.removeAttribute('src');
    el.video.classList.remove('loaded');
    el.emptyState.classList.remove('hidden');
    state.currentItem = null;
    state.playbackSource = null;
    state.queueIndex = -1;
    state.queuedNextIndex = -1;
    state.folderPlayIndex = -1;
    state.streamMode = false;
    state.streamOffset = 0;
    state.streamDuration = 0;
    el.mediaTitle.textContent = 'CopyCat media player';
    document.title = 'CopyCat media player';
    clearSubtitles();
    updateVisualizerVisibility();
    updateTransportUI();
    updateTimelineUI();
    updateChromeSolidity();
    state.currentMediaProbe = null;
    state.currentChapters = [];
    state.currentSegments = [];
    state.chaptersSource = 'none';
    if (state.sidebarTab === 'details') {
      renderVideoDetailsView();
    }

    if (!state.dismissShortcutPrompt && api && api.hasDesktopShortcut) {
      api.hasDesktopShortcut().then((has) => {
        if (!has && !state.currentItem && el.shortcutBanner) {
          el.shortcutBanner.classList.add('visible');
        }
      }).catch(() => {});
    }
  }

  async function loadMediaItem(
    item,
    { autoPlay = true, source = 'single', folderList = null, folderIdx = -1, queueIdx = -1 } = {}
  ) {
    if (!item) return;

    stopHold2x();
    hideResumePrompt();
    hideQueuePrompt();
    destroyActiveHls();
    if (streamSeekDebounceTimer) {
      clearTimeout(streamSeekDebounceTimer);
      streamSeekDebounceTimer = null;
    }
    if (deltaSeekDebounceTimer) {
      clearTimeout(deltaSeekDebounceTimer);
      deltaSeekDebounceTimer = null;
    }
    state.scrubPreviewTime = null;
    if (api && api.stopStream) {
      try { await api.stopStream(); } catch {}
    }

    state.currentItem = item;
    state.playbackSource = source;
    state.queuedNextIndex = -1;
    addCurrentToHistory(item);
    clearAbLoop();

    if (source === 'folder') {
      if (Array.isArray(folderList)) {
        state.folderPlaylist = folderList.slice();
      }
      state.folderPlayIndex = folderIdx;
      state.queueIndex = -1;
    } else if (source === 'queue') {
      state.queueIndex = queueIdx;
      state.folderPlayIndex = -1;
    } else {
      state.queueIndex = -1;
      state.folderPlayIndex = -1;
      state.folderPlaylist = [];
    }

    clearSubtitles();

    state.streamMode = false;
    state.streamOffset = 0;
    state.streamDuration = 0;
    state.streamVideoCodec = '';
    state.streamForceTranscode = false;
    state.fallbackAttempted = false;
    state.scrubPreviewTime = null;
    lastStreamThumbSec = -999;

    state.upNextDismissed = false;
    state.lastSkippedSegmentId = null;
    state.activeSkipSegment = null;
    hideSkipSegmentPrompt();
    hideUpNextBanner();
    state.currentChapters = [];
    state.currentSegments = [];
    state.chaptersSource = 'none';
    state.probedAudioTracks = [];
    state.probedSubtitleTracks = [];
    state.forcedSubCues = [];
    state.currentMediaProbe = null;
    state.activeEmbeddedSubTrackIndex = -1;
    syncAudioTracksDropdown();
    syncSubtitleTracksDropdown();
    if (state.sidebarTab === 'details') {
      renderVideoDetailsView();
    }
    languagePreferenceAppliedAudio = false;
    languagePreferenceAppliedSub = false;
    renderChapterMarkersOnSeekbar();

    el.video.classList.toggle('loaded', !item.isAudio);
    el.emptyState.classList.add('hidden');
    if (el.shortcutBanner) {
      el.shortcutBanner.classList.remove('visible');
    }
    updateChromeSolidity();
    applyVideoAppearance();

    el.mediaTitle.textContent = item.title || item.name;
    document.title = `${item.title || item.name} — CopyCat media player`;

    if ('mediaSession' in navigator && typeof MediaMetadata !== 'undefined') {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: item.title || item.name,
          artist: item.folderName || 'CopyCat media player'
        });
      } catch {}
    }

    if (item.folderName) {
      el.folderCrumbText.textContent = item.folderName;
      el.btnFolderCrumb.title = item.folderPath || '';
      if (el.btnFolderCrumb.dataset) {
        el.btnFolderCrumb.dataset.folderPath = item.folderPath || '';
      }
    }

    // Auto-load matching local subtitle if enabled
    if (state.autoLoadSub && item.autoSubPath && api && api.readSubtitle) {
      const subData = await api.readSubtitle(item.autoSubPath);
      if (subData) loadSubtitleData(subData, false, false);
    }

    // Auto-load remote stream subtitle (.vtt / .srt) if captured
    if (Array.isArray(item.subtitles) && item.subtitles.length > 0) {
      const preferredSub = item.subtitles.find((s) => /en|eng|english/i.test(s.label || s.lang || '')) || item.subtitles[0];
      if (preferredSub && preferredSub.url) {
        fetch(preferredSub.url).then((r) => (r.ok ? r.text() : null)).then((vttText) => {
          if (vttText && state.currentItem === item) {
            loadSubtitleData({ name: preferredSub.label || 'Stream Subtitles', content: vttText }, false, false);
          }
        }).catch(() => {});
      }
    }

    // Enforce subtitle autoplay & session preferences
    state.subEnabled = (state.userExplicitSubState !== null)
      ? Boolean(state.userExplicitSubState)
      : Boolean(state.autoPlaySubtitles);
    if (el.swSubEnabled) el.swSubEnabled.classList.toggle('on', state.subEnabled);
    if (el.subtitleOverlay) el.subtitleOverlay.style.display = state.subEnabled ? 'block' : 'none';

    updateVisualizerVisibility();
    renderLibraryList();
    renderRightDrawer();

    // 1. Native Hardware-Accelerated HLS.js MSE Engine for instant .m3u8 playback & zero-latency seeking
    if (item.isHls && typeof Hls !== 'undefined' && Hls.isSupported()) {
      thumbVideo.removeAttribute('src');
      el.video.removeAttribute('crossorigin');
      el.video.playbackRate = state.speed;
      updateBottomSpeedBadge();
      el.video.loop = state.loop;

      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        backBufferLength: 30,
        maxBufferLength: 30,
        maxMaxBufferLength: 60,
        maxBufferSize: 60 * 1000 * 1000,
        fastAudioTrackSwitch: true
      });
      activeHls = hls;
      state.hls = hls;

      const hlsSourceUrl = item.masterUrl || item.fileUrl || item.filePath;
      hls.loadSource(hlsSourceUrl);
      hls.attachMedia(el.video);

      hls.on(Hls.Events.MANIFEST_PARSED, (_evt, data) => {
        if (state.currentItem !== item) return;
        if (item.preferredVideoUrl && Array.isArray(data.levels)) {
          const lvlIdx = data.levels.findIndex((l) =>
            l.url === item.preferredVideoUrl || (Array.isArray(l.url) && l.url.includes(item.preferredVideoUrl))
          );
          if (lvlIdx >= 0) hls.currentLevel = lvlIdx;
        }
        if (autoPlay) {
          playMedia();
        } else {
          updateTransportUI();
        }
        updateTimelineUI();
        pushPlayerStatus();
      });

      hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, (_evt, data) => {
        if (state.currentItem !== item || !Array.isArray(data.audioTracks)) return;
        if (item.preferredAudioUrl || item.preferredAudioName) {
          const aIdx = data.audioTracks.findIndex((t) =>
            (item.preferredAudioUrl && t.url === item.preferredAudioUrl) ||
            (item.preferredAudioName && t.name === item.preferredAudioName)
          );
          if (aIdx >= 0) hls.audioTrack = aIdx;
        }
      });

      let mediaRecoveries = 0;
      let networkRecoveries = 0;
      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (!data || !data.fatal || state.currentItem !== item) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRecoveries < 3) {
          networkRecoveries++;
          hls.startLoad();
        } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoveries < 2) {
          mediaRecoveries++;
          hls.recoverMediaError();
        } else {
          destroyActiveHls();
          if (state.hasFfmpeg && !state.fallbackAttempted) {
            state.fallbackAttempted = true;
            startFfmpegStreamPlayback(item, 0, autoPlay, false);
          } else {
            showToast('Stream playback error');
          }
        }
      });

      checkSessionPromptsForOpenedItem(item);
      return;
    }

    // 2. Proactively use FFmpeg Live Stream for MPEG-TS disguised as .mp4, AVI, TS, FLV, etc.
    if (item.needsStream && state.hasFfmpeg) {
      await startFfmpegStreamPlayback(item, 0, autoPlay, false);
      checkSessionPromptsForOpenedItem(item);
      return;
    }

    // 3. Standard native playback path (ISO MP4, WebM, Audio)
    el.video.removeAttribute('crossorigin');
    el.video.preload = 'auto';
    el.video.src = item.fileUrl;
    el.video.playbackRate = state.speed;
    updateBottomSpeedBadge();
    el.video.loop = state.loop;

    if (!item.isAudio) {
      thumbVideo.src = item.fileUrl;
    } else {
      thumbVideo.removeAttribute('src');
    }

    if (autoPlay) {
      playMedia();
    } else {
      updateTransportUI();
    }
    pushPlayerStatus();
    checkSessionPromptsForOpenedItem(item);

    // Fetch chapters and detect segments via FFprobe asynchronously for local files
    if (!item.isAudio && !item.isNetworkStream && api && api.probeMedia && item.filePath) {
      api.probeMedia(item.filePath).then((probe) => {
        if (probe && probe.ok && state.currentItem === item) {
          state.currentChapters = probe.chapters || [];
          state.chaptersSource = state.currentChapters.length > 0 ? 'embedded' : 'none';
          state.currentSegments = classifySegments(state.currentChapters, probe.duration || getDuration(), item);
          renderChapterMarkersOnSeekbar();
          updateTimelineUI();
          if (Array.isArray(probe.audioTracks) && probe.audioTracks.length > 0) {
            state.probedAudioTracks = probe.audioTracks;
            syncAudioTracksDropdown();
          }
          if (Array.isArray(probe.subtitleTracks)) {
            state.probedSubtitleTracks = probe.subtitleTracks;
            syncSubtitleTracksDropdown();
          }
          state.currentMediaProbe = probe;
          if (state.sidebarTab === 'details') {
            renderVideoDetailsView();
          }
          applyLanguagePreferencesOnLoad(probe);
          syncForcedSubtitlesInBackground(probe);

          // If no embedded chapters and AniSkip fallback is enabled, query AniList/AniSkip in the background
          if (state.currentChapters.length === 0) {
            maybeResolveAniSkipChapters(item, probe.duration || getDuration());
          }
        }
      }).catch(() => {});
    }
  }

  function maybeResolveAniSkipChapters(item, duration) {
    if (!state.aniSkipEnabled || !item || item.isAudio || item.isNetworkStream || !item.filePath) return;
    const dur = Number(duration) || getDuration();
    if (state.currentChapters.length > 0 || !api || !api.resolveAnimeChapters || dur < 60) return;
    api.resolveAnimeChapters(item.filePath, dur).then((bgChapters) => {
      if (!state.aniSkipEnabled || state.currentItem !== item || state.currentChapters.length > 0) return;
      if (Array.isArray(bgChapters) && bgChapters.length > 0) {
        state.currentChapters = bgChapters;
        state.chaptersSource = 'aniskip';
        state.currentSegments = classifySegments(state.currentChapters, dur, item);
        renderChapterMarkersOnSeekbar();
        updateTimelineUI();
      }
    }).catch(() => {});
  }

  async function loadQueueItemAtIndex(idx, autoPlay = true) {
    if (idx < 0 || idx >= state.queue.length) return;
    await loadMediaItem(state.queue[idx], {
      autoPlay,
      source: 'queue',
      queueIdx: idx
    });
  }

  async function loadFolderItemAtIndex(idx, autoPlay = true, folderListOverride = null) {
    const list = Array.isArray(folderListOverride) ? folderListOverride : state.folderPlaylist;
    if (!Array.isArray(list) || idx < 0 || idx >= list.length) return;
    await loadMediaItem(list[idx], {
      autoPlay,
      source: 'folder',
      folderList: Array.isArray(folderListOverride) ? folderListOverride : null,
      folderIdx: idx
    });
  }

  function insertItemsIntoQueueAt(
    items,
    insertIndex,
    { playFirstIfIdle = false, toast = true, isAppend = false } = {}
  ) {
    if (!Array.isArray(items) || !items.length) {
      if (toast) showToast('No supported media files selected');
      return;
    }

    const isPlayerIdle = !getCurrentItem();
    const idx = Math.max(0, Math.min(state.queue.length, insertIndex));
    state.queue.splice(idx, 0, ...items);

    // Keep currently playing Queue item index synchronized if files were inserted at or above it
    if (state.playbackSource === 'queue' && state.queueIndex >= idx) {
      state.queueIndex += items.length;
    }

    // When playing from a folder (or single file) and adding to Queue, arm the Queue to play next automatically
    if (!isPlayerIdle && state.playbackSource !== 'queue') {
      if (state.queuedNextIndex < 0 || idx <= state.queuedNextIndex) {
        state.queuedNextIndex = idx;
      }
    }

    renderLibraryList();
    renderRightDrawer();
    pushPlayerStatus();

    if (isPlayerIdle && playFirstIfIdle) {
      loadQueueItemAtIndex(idx, true);
    } else if (toast) {
      if (isAppend) {
        if (items.length === 1) {
          const prefix =
            state.playbackSource !== 'queue' && state.queuedNextIndex === idx
              ? 'Up next in queue'
              : 'Added to queue';
          showToast(`${prefix}: ${items[0].title || items[0].name}`);
        } else {
          showToast(`Added ${items.length} files to queue`);
        }
      } else if (items.length === 1) {
        showToast(`Queued at #${idx + 1}: ${items[0].title || items[0].name}`);
      } else {
        showToast(`Added ${items.length} files at #${idx + 1} in queue`);
      }
    }
  }

  function appendItemsToQueue(items, { playFirstIfIdle = true, toast = true } = {}) {
    insertItemsIntoQueueAt(items, state.queue.length, {
      playFirstIfIdle,
      toast,
      isAppend: true
    });
  }

  function moveQueueItem(fromIdx, toIdx) {
    if (DRAWER_QUEUE.reorderQueueItem) {
      const res = DRAWER_QUEUE.reorderQueueItem(state.queue, fromIdx, toIdx, {
        playbackSource: state.playbackSource,
        queueIndex: state.queueIndex,
        queuedNextIndex: state.queuedNextIndex
      });
      if (!res.moved) return;
      state.queue = res.queue;
      state.queueIndex = res.queueIndex;
      state.queuedNextIndex = res.queuedNextIndex;
      renderRightDrawer();
      pushPlayerStatus();
    }
  }

  async function removeQueueItem(idx) {
    if (idx < 0 || idx >= state.queue.length) return;
    const removed = state.queue[idx];
    state.queue.splice(idx, 1);

    if (state.playbackSource === 'queue') {
      if (state.queue.length === 0) {
        await resetPlayerToIdle();
      } else if (idx < state.queueIndex) {
        state.queueIndex--;
      } else if (idx === state.queueIndex) {
        const nextIdx = Math.min(idx, state.queue.length - 1);
        await loadQueueItemAtIndex(nextIdx, !el.video.paused);
      }
    } else if (state.queuedNextIndex >= 0) {
      if (idx < state.queuedNextIndex) {
        state.queuedNextIndex--;
      }
      if (state.queuedNextIndex >= state.queue.length) {
        state.queuedNextIndex = -1;
      }
    }

    renderLibraryList();
    renderRightDrawer();
    pushPlayerStatus();
    if (removed) showToast(`Removed from queue: ${removed.title || removed.name}`);
  }

  function ingestOpenedBundle(bundle, autoPlay = true, { append = false } = {}) {
    if (!bundle) return;
    if (bundle.subtitleOnly) {
      loadSubtitleData(bundle.subtitleOnly, true, true);
      return;
    }

    const items = bundle.items || [];
    if (!items.length) {
      showToast('No supported media files found');
      return;
    }

    if (bundle.folder && (!append || !state.libraryFolder)) {
      state.libraryFolder = bundle.folder;
      if (el.libFolderHeader) el.libFolderHeader.style.display = 'flex';
      el.libFolderLabel.textContent = bundle.folder.folderName || 'Folder';
      el.libFolderLabel.title = bundle.folder.folderPath || '';
      el.folderCrumbText.textContent = bundle.folder.folderName || 'Folder';
      el.btnFolderCrumb.title = bundle.folder.folderPath || '';
      if (el.btnFolderCrumb.dataset) {
        el.btnFolderCrumb.dataset.folderPath = bundle.folder.folderPath || '';
      }

      // Asynchronously re-hydrate lightweight folder references (persisted without full items array)
      if (bundle.folder.folderPath && (!Array.isArray(bundle.folder.items) || bundle.folder.items.length === 0) && api && api.scanFolder) {
        api.scanFolder(bundle.folder.folderPath).then((scanned) => {
          if (scanned && (!state.libraryFolder || pathsMatch(state.libraryFolder.folderPath, scanned.folderPath))) {
            state.libraryFolder = scanned;
            if (state.savedLastFolder && pathsMatch(state.savedLastFolder.folderPath, scanned.folderPath)) {
              state.savedLastFolder = scanned;
            }
            if (state.autoLoadFolder && (!state.folderPlaylist || state.folderPlaylist.length <= 1) && scanned.items?.length > 1) {
              const currentPath = state.currentItem?.filePath || state.currentItem?.path;
              const targetIdx = scanned.items.findIndex((x) => x.filePath === currentPath);
              if (targetIdx >= 0) {
                state.folderPlaylist = scanned.items.slice();
                state.folderPlayIndex = targetIdx;
              }
            }
            renderLibraryList({ scrollToTop: true, force: true });
          }
        }).catch(() => {});
      }
    }

    if (append) {
      appendItemsToQueue(items, { playFirstIfIdle: autoPlay, toast: true });
      renderSidebarShortcuts();
      return;
    }

    // Ensure Folder Library tab is always the default view when loading media files
    setSidebarTab('library');

    // Play without adding to the explicit Queue
    if (items.length === 1 && state.autoLoadFolder && bundle.folder?.items?.length > 1) {
      const targetIdx = bundle.folder.items.findIndex((x) => x.filePath === items[0].filePath);
      loadFolderItemAtIndex(targetIdx >= 0 ? targetIdx : 0, autoPlay, bundle.folder.items);
    } else if (items.length > 1) {
      loadFolderItemAtIndex(0, autoPlay, items);
    } else {
      loadMediaItem(items[0], { autoPlay, source: 'single' });
    }

    renderSidebarShortcuts();
    renderLibraryList({ scrollToTop: true, force: true });
    renderRightDrawer();
  }

  function pathsMatch(a, b) {
    if (SIDEBAR_LIB.pathsMatch) return SIDEBAR_LIB.pathsMatch(a, b);
    if (!a || !b) return false;
    const normA = a.replace(/[\\/]+$/, '').toLowerCase().replace(/\\/g, '/');
    const normB = b.replace(/[\\/]+$/, '').toLowerCase().replace(/\\/g, '/');
    return normA === normB;
  }

  async function navigateLibraryToFolder(folderPath, preserveFilter = false, options = {}) {
    if (!folderPath) return;
    const scanned = await api.scanFolder(folderPath);
    if (!scanned) return;
    state.libraryFolder = scanned;
    if (el.libFolderHeader) el.libFolderHeader.style.display = 'flex';
    if (!preserveFilter) {
      state.libraryFilter = '';
      if (el.libSearchInput) el.libSearchInput.value = '';
      if (el.btnLibSearchClear) el.btnLibSearchClear.style.display = 'none';
    }
    if (SIDEBAR_LIB.updateFolderCrumb) {
      SIDEBAR_LIB.updateFolderCrumb(scanned, {
        libFolderLabel: el.libFolderLabel,
        folderCrumbText: el.folderCrumbText,
        btnFolderCrumb: el.btnFolderCrumb
      });
    } else {
      el.libFolderLabel.textContent = scanned.folderName || 'Folder';
      el.libFolderLabel.title = scanned.folderPath || '';
    }
    renderSidebarShortcuts();
    renderLibraryList({ ...options, force: true });
  }

  function renderSidebarShortcuts() {
    if (SIDEBAR_LIB.renderSidebarShortcuts) {
      SIDEBAR_LIB.renderSidebarShortcuts({
        container: el.libQuickTabs,
        shortcuts: state.sidebarShortcuts,
        activePath: state.libraryFolder?.folderPath || '',
        onNavigate: (folderPath) => navigateLibraryToFolder(folderPath, false, { scrollToTop: true }),
        onRemove: (sc, idx) => {
          state.sidebarShortcuts.splice(idx, 1);
          savePreferences();
          renderSidebarShortcuts();
          showToast(`Removed shortcut: ${sc.label}`);
        }
      });
    }
  }

  function setupLibItemScroller(rowEl, nameEl, textString) {
    if (SIDEBAR_LIB.setupLibItemScroller) {
      return SIDEBAR_LIB.setupLibItemScroller(rowEl, nameEl, textString, escapeHtml);
    }
  }

  // ==================== VIDEO DETAILS & EMBEDDED METADATA VIEW ====================
  function setSidebarTab(tab) {
    const { targetTab, shouldRender } = evaluateSidebarTabSwitch(tab, state, el.libList?.children?.length || 0);
    state.sidebarTab = targetTab;
    if (el.tabSidebarLibrary) el.tabSidebarLibrary.classList.toggle('active', state.sidebarTab === 'library');
    if (el.tabSidebarDetails) el.tabSidebarDetails.classList.toggle('active', state.sidebarTab === 'details');
    if (el.sidebarViewLibrary) el.sidebarViewLibrary.classList.toggle('hidden', state.sidebarTab !== 'library');
    if (el.sidebarViewDetails) el.sidebarViewDetails.classList.toggle('hidden', state.sidebarTab !== 'details');
    if (state.sidebarTab === 'details') {
      renderVideoDetailsView();
    } else {
      if (shouldRender) {
        renderLibraryList();
      }
    }
    savePreferences();
  }

  function renderVideoDetailsView() {
    if (!el.metaDetailsBody) return;
    if (SIDEBAR_DETAILS.renderVideoDetailsView) {
      return SIDEBAR_DETAILS.renderVideoDetailsView({
        container: el.metaDetailsBody,
        item: getCurrentItem(),
        probe: state.currentMediaProbe,
        options: {
          activeAudioIdx: getAudioTracksList().findIndex((t) => t.enabled),
          audioTracks: state.currentMediaProbe?.audioTracks || state.probedAudioTracks || getAudioTracksList() || [],
          subTracks: state.currentMediaProbe?.subtitleTracks || state.probedSubtitleTracks || [],
          chapters: state.currentChapters && state.currentChapters.length > 0 ? state.currentChapters : (state.currentMediaProbe?.chapters || []),
          videoEl: el.video,
          formatTime,
          escapeHtml,
          resolveStudioTag,
          getDuration
        },
        callbacks: {
          onCopyPath: (filePath) => {
            if (filePath && navigator.clipboard) {
              navigator.clipboard.writeText(filePath).then(() => {
                showToast('Copied file path to clipboard');
              }).catch(() => {
                showToast('Failed to copy path');
              });
            }
          },
          onRevealFile: (filePath) => {
            if (filePath && api.revealInExplorer) {
              api.revealInExplorer(filePath);
              showToast('Revealed file in Windows Explorer');
            }
          },
          onSeekChapter: (t) => {
            if (state.streamMode) {
              reloadStreamAt(t, true);
            } else {
              el.video.currentTime = t;
              playMedia();
            }
            showToast(`Jumped to chapter at ${formatTime(t)}`);
          }
        }
      });
    }
  }

  function renderLibraryList(options = {}) {
    if (SIDEBAR_LIB.renderLibraryList) {
      return SIDEBAR_LIB.renderLibraryList(options, {
        elements: el,
        state,
        helpers: {
          shouldRenderLibraryList,
          pathsMatch,
          setupLibItemScroller,
          escapeHtml
        },
        getCurrentItem,
        onNavigate: navigateLibraryToFolder,
        onAddToQueue: (items, opts) => appendItemsToQueue(items, opts),
        onPlayFolderItem: (idx, autoPlay, folderItems) => loadFolderItemAtIndex(idx, autoPlay, folderItems),
        onPlayMediaItem: (item, opts) => loadMediaItem(item, opts)
      });
    }
  }

  function attachQueueRowDrag(row, item, fromIdx) {
    if (DRAWER_QUEUE.attachQueueRowDrag) {
      DRAWER_QUEUE.attachQueueRowDrag(row, item, fromIdx, {
        elements: el,
        state,
        onPlayQueueItem: loadQueueItemAtIndex,
        onMoveQueueItem: moveQueueItem,
        syncSidebarAutoCollapse
      });
      return;
    }
    row.addEventListener('click', () => loadQueueItemAtIndex(fromIdx, true));
  }

  function markQueueItemWatched(filePath) {
    if (!filePath) return;
    if (!Array.isArray(state.watchedQueuePaths)) {
      state.watchedQueuePaths = [];
    }
    if (!state.watchedQueuePaths.includes(filePath)) {
      state.watchedQueuePaths.push(filePath);
      savePreferences();
      if (state.drawerTab === 'queue') {
        renderRightDrawer();
      }
    }
  }

  function toggleWatchedQueuePath(filePath) {
    if (!filePath) return;
    if (!Array.isArray(state.watchedQueuePaths)) {
      state.watchedQueuePaths = [];
    }
    const idx = state.watchedQueuePaths.indexOf(filePath);
    if (idx >= 0) {
      state.watchedQueuePaths.splice(idx, 1);
      showToast('Marked as unwatched in Queue');
    } else {
      state.watchedQueuePaths.push(filePath);
      showToast('Marked as watched in Queue');
    }
    savePreferences();
    renderRightDrawer();
  }

  function renderRightDrawer() {
    if (DRAWER_QUEUE.renderRightDrawer) {
      DRAWER_QUEUE.renderRightDrawer({
        elements: el,
        state,
        helpers: {
          formatTime,
          setupLibItemScroller
        },
        getCurrentItem,
        onPlayQueueItem: loadQueueItemAtIndex,
        onToggleWatched: toggleWatchedQueuePath,
        onRemoveQueueItem: removeQueueItem,
        onSelectBookmark: async (bm) => {
          const current = getCurrentItem();
          if (!current || current.filePath !== bm.filePath) {
            const qIdx = state.queue.findIndex((x) => x.filePath === bm.filePath);
            const fIdx = state.folderPlaylist.findIndex((x) => x.filePath === bm.filePath);
            if (state.playbackSource === 'queue' && qIdx >= 0) {
              await loadQueueItemAtIndex(qIdx, true);
            } else if (fIdx >= 0) {
              await loadFolderItemAtIndex(fIdx, true);
            } else if (qIdx >= 0) {
              await loadQueueItemAtIndex(qIdx, true);
            } else {
              const res = await api.resolvePaths([bm.filePath]);
              if (res) ingestOpenedBundle(res, true);
            }
          }
          setTimeout(() => {
            seekToSeconds(bm.time, true);
            showToast(`Jumped to bookmark ${formatTime(bm.time)}`);
          }, 150);
        },
        onSelectHistoryItem: async (h) => {
          const res = await api.resolvePaths([h.filePath]);
          if (res) ingestOpenedBundle(res, true);
        },
        onRemoveHistoryItem: (idx) => {
          state.history.splice(idx, 1);
          syncHistoryBadge();
          renderRightDrawer();
          savePreferences();
        },
        onMoveQueueItem: moveQueueItem,
        syncSidebarAutoCollapse
      });
    }
  }

  function addBookmark() {
    const item = getCurrentItem();
    if (!item) return;
    const t = getCurrentTime();
    state.bookmarks.push({
      id: Date.now(),
      title: item.title || item.name,
      filePath: item.filePath,
      time: t
    });
    renderRightDrawer();
    showToast(`Bookmarked ${formatTime(t)}`);
  }

  // ==================== PLAYBACK & VIDEO CONTROLS ====================
  let isAutoPausingForMinimize = false;

  function playMedia() {
    if (!getCurrentItem()) return;
    ensureAudioGraph();
    el.video.play().catch((err) => console.warn('Play interrupted:', err));
  }

  function pauseMedia() {
    if (!isAutoPausingForMinimize) {
      state.wasPlayingBeforeMinimize = false;
    }
    el.video.pause();
  }

  function togglePlay() {
    if (!getCurrentItem()) {
      if (state.queue.length > 0) {
        loadQueueItemAtIndex(0, true);
      } else {
        openFileDialog(false);
      }
      return;
    }
    if (el.video.paused) playMedia();
    else pauseMedia();
  }

  function playPrev() {
    if (!getCurrentItem()) return;
    if (getCurrentTime() > 4) {
      seekToSeconds(0, !el.video.paused);
      return;
    }
    if (state.playbackSource === 'queue' && state.queue.length > 0) {
      const prevIdx = (state.queueIndex - 1 + state.queue.length) % state.queue.length;
      loadQueueItemAtIndex(prevIdx, true);
    } else if (state.playbackSource === 'folder' && state.folderPlaylist.length > 0) {
      const prevIdx = (state.folderPlayIndex - 1 + state.folderPlaylist.length) % state.folderPlaylist.length;
      loadFolderItemAtIndex(prevIdx, true);
    } else {
      seekToSeconds(0, !el.video.paused);
    }
  }

  function getNextMediaItem() {
    if (state.repeatMode === 'one' || state.loop) {
      return state.currentItem;
    }
    if (
      state.playbackSource !== 'queue' &&
      state.queuedNextIndex >= 0 &&
      state.queuedNextIndex < state.queue.length
    ) {
      return state.queue[state.queuedNextIndex];
    }
    if (state.playbackSource === 'queue' && state.queue.length > 0) {
      if (state.shuffle && state.queue.length > 1) {
        const other = state.queue.find((_, i) => i !== state.queueIndex);
        return other || state.queue[0];
      }
      if (state.queueIndex < state.queue.length - 1) {
        return state.queue[state.queueIndex + 1];
      } else if (state.repeatMode === 'all') {
        return state.queue[0];
      }
    } else if (state.playbackSource === 'folder' && state.folderPlaylist.length > 0) {
      if (state.shuffle && state.folderPlaylist.length > 1) {
        const other = state.folderPlaylist.find((_, i) => i !== state.folderPlayIndex);
        return other || state.folderPlaylist[0];
      }
      if (state.folderPlayIndex < state.folderPlaylist.length - 1) {
        return state.folderPlaylist[state.folderPlayIndex + 1];
      } else if (state.repeatMode === 'all') {
        return state.folderPlaylist[0];
      }
    }
    return null;
  }

  function playNext() {
    if (state.playbackSource === 'queue' && state.currentItem && state.currentItem.filePath) {
      const cur = getCurrentTime();
      const dur = getDuration();
      if (dur >= 15 && cur / dur >= 0.75) {
        markQueueItemWatched(state.currentItem.filePath);
      }
    }
    if (
      state.playbackSource !== 'queue' &&
      state.queuedNextIndex >= 0 &&
      state.queuedNextIndex < state.queue.length
    ) {
      const startIdx = state.queuedNextIndex;
      state.queuedNextIndex = -1;
      loadQueueItemAtIndex(startIdx, true);
      return;
    }
    if (state.playbackSource === 'queue' && state.queue.length > 0) {
      if (state.shuffle && state.queue.length > 1) {
        let nextIdx;
        do {
          nextIdx = Math.floor(Math.random() * state.queue.length);
        } while (nextIdx === state.queueIndex && state.queue.length > 1);
        loadQueueItemAtIndex(nextIdx, true);
      } else {
        const nextIdx = (state.queueIndex + 1) % state.queue.length;
        loadQueueItemAtIndex(nextIdx, true);
      }
    } else if (state.playbackSource === 'folder' && state.folderPlaylist.length > 0) {
      if (state.shuffle && state.folderPlaylist.length > 1) {
        let nextIdx;
        do {
          nextIdx = Math.floor(Math.random() * state.folderPlaylist.length);
        } while (nextIdx === state.folderPlayIndex && state.folderPlaylist.length > 1);
        loadFolderItemAtIndex(nextIdx, true);
      } else {
        const nextIdx = (state.folderPlayIndex + 1) % state.folderPlaylist.length;
        loadFolderItemAtIndex(nextIdx, true);
      }
    }
  }

  let streamSeekDebounceTimer = null;

  function seekToSeconds(targetSec, shouldPlayAfter = !el.video.paused, isSegmentSkip = false) {
    if (streamSeekDebounceTimer) {
      clearTimeout(streamSeekDebounceTimer);
      streamSeekDebounceTimer = null;
    }
    state.scrubPreviewTime = null;
    lastActiveSubCue = null;
    if (!isSegmentSkip) {
      state.lastSkippedSegmentId = null;
    }
    const dur = getDuration();
    if (!Number.isFinite(dur) || dur <= 0) return;
    const clamped = Math.max(0, Math.min(dur, targetSec));

    if (!state.streamMode) {
      el.video.currentTime = clamped;
      updateTimelineUI();
      updateActiveSubtitleCue();
      pushPlayerStatus();
      if (shouldPlayAfter && el.video.paused) {
        playMedia();
      }
      return;
    }

    // In FFmpeg Live Stream mode: check if targetSec is already inside the local buffer
    const rel = clamped - state.streamOffset;
    let inBuffer = false;
    if (rel >= 0) {
      for (let i = 0; i < el.video.buffered.length; i++) {
        if (rel >= el.video.buffered.start(i) && rel <= el.video.buffered.end(i) - 0.25) {
          inBuffer = true;
          break;
        }
      }
    }

    if (inBuffer) {
      el.video.currentTime = rel;
      updateTimelineUI();
      updateActiveSubtitleCue();
      if (shouldPlayAfter && el.video.paused) playMedia();
    } else {
      reloadStreamAt(clamped, shouldPlayAfter, isSegmentSkip);
    }
  }

  let deltaSeekDebounceTimer = null;

  function seekByDelta(deltaSec) {
    const dur = getDuration();
    if (!Number.isFinite(dur) || dur <= 0) return;
    const cur = state.scrubPreviewTime !== null ? state.scrubPreviewTime : getCurrentTime();
    const target = Math.max(0, Math.min(dur, cur + deltaSec));
    showToast(`${deltaSec >= 0 ? '+' : ''}${deltaSec}s (${formatTime(target)})`);

    state.scrubPreviewTime = target;
    updateTimelineUI();

    const wasPlaying = !el.video.paused;
    if (state.streamMode) {
      if (streamSeekDebounceTimer) clearTimeout(streamSeekDebounceTimer);
      streamSeekDebounceTimer = setTimeout(() => {
        streamSeekDebounceTimer = null;
        const finalTarget = state.scrubPreviewTime !== null ? state.scrubPreviewTime : target;
        state.scrubPreviewTime = null;
        seekToSeconds(finalTarget, wasPlaying);
      }, 110);
    } else {
      if (deltaSeekDebounceTimer) clearTimeout(deltaSeekDebounceTimer);
      deltaSeekDebounceTimer = setTimeout(() => {
        deltaSeekDebounceTimer = null;
        const finalTarget = state.scrubPreviewTime !== null ? state.scrubPreviewTime : target;
        state.scrubPreviewTime = null;
        seekToSeconds(finalTarget, wasPlaying);
      }, 75);
    }
  }

  const seekRelative = (deltaSec) => seekByDelta(deltaSec);

  function setSpeed(nextSpeed, toast = true) {
    const s = Math.max(0.25, Math.min(2.0, Math.round(nextSpeed * 100) / 100));
    state.speed = s;
    el.video.playbackRate = s;
    el.rngSpeed.value = String(s);
    el.lblSpeed.textContent = `${s.toFixed(2)}x`;
    updateBottomSpeedBadge();
    if (toast) showToast(`Speed: ${s.toFixed(2)}x`);
    pushPlayerStatus();
  }

  function updateBottomSpeedBadge() {
    if (!el.bottomSpeedBadge) return;
    const isStandard = Math.abs(state.speed - 1.0) < 0.01;
    el.bottomSpeedBadge.classList.toggle('hidden', isStandard);
    if (!isStandard) {
      const formatted = state.speed % 1 === 0 ? state.speed.toFixed(1) : state.speed.toFixed(2).replace(/0$/, '');
      el.bottomSpeedBadge.textContent = `${formatted}x`;
      el.bottomSpeedBadge.title = `Playback Speed: ${formatted}x (Click to reset to 1.0x)`;
    }
  }

  // ==================== HOLD TO 2X SPEED CONTROLLER ====================
  const hold2xState = {
    active: false,
    source: null,         // 'space' | 'pointer'
    preHoldSpeed: 1.0,
    timer: null,
    pending: false,
    suppressClickUntil: 0
  };

  function startHold2x(source) {
    if (!getCurrentItem()) return;
    if (hold2xState.active || hold2xState.pending) return;

    hold2xState.source = source;
    hold2xState.pending = true;
    hold2xState.preHoldSpeed = Number(state.speed) || 1.0;

    const delay = source === 'space' ? 220 : 250;
    hold2xState.timer = setTimeout(() => {
      triggerActiveHold2x();
    }, delay);
  }

  function triggerActiveHold2x() {
    if (!hold2xState.pending && !hold2xState.active) return;
    hold2xState.active = true;
    hold2xState.pending = false;

    if (el.video.paused) {
      playMedia();
    }

    el.video.playbackRate = 2.0;
    if (el.holdSpeedBadge) {
      el.holdSpeedBadge.classList.remove('hidden');
    }
  }

  function stopHold2x(source) {
    if (source && hold2xState.source !== source) {
      return false;
    }

    if (hold2xState.timer) {
      clearTimeout(hold2xState.timer);
      hold2xState.timer = null;
    }

    const wasActive = hold2xState.active;
    const wasSource = hold2xState.source;

    hold2xState.active = false;
    hold2xState.pending = false;
    hold2xState.source = null;

    if (wasActive) {
      const restoreSpeed = Math.max(0.25, Math.min(2.0, hold2xState.preHoldSpeed || 1.0));
      el.video.playbackRate = restoreSpeed;

      if (el.holdSpeedBadge) {
        el.holdSpeedBadge.classList.add('hidden');
      }

      if (wasSource === 'pointer') {
        hold2xState.suppressClickUntil = Date.now() + 350;
      }
      return true;
    }

    return false;
  }

  function applyVideoAppearance() {
    const isDefaultFilter = state.brightness === 100 && state.contrast === 100 && state.saturation === 100;
    el.video.style.filter = isDefaultFilter
      ? 'none'
      : `brightness(${state.brightness}%) contrast(${state.contrast}%) saturation(${state.saturation}%)`;
    el.lblBrightness.textContent = `${state.brightness}%`;
    el.lblContrast.textContent = `${state.contrast}%`;
    el.lblSaturation.textContent = `${state.saturation}%`;

    const fit = state.videoFit;
    el.video.style.maxWidth = '';
    el.video.style.maxHeight = '';
    el.video.style.aspectRatio = '';

    if (fit === 'contain' || fit === 'cover' || fit === 'fill') {
      el.video.style.width = '100%';
      el.video.style.height = '100%';
      el.video.style.objectFit = fit;
    } else {
      const [rw, rh] = fit.split(':').map(Number);
      const targetRatio = rw && rh ? rw / rh : 16 / 9;
      const stageRect = el.videoStage.getBoundingClientRect();
      const stageRatio = stageRect.height > 0 ? stageRect.width / stageRect.height : targetRatio;
      el.video.style.objectFit = 'fill';
      el.video.style.aspectRatio = `${rw} / ${rh}`;
      if (stageRatio >= targetRatio) {
        el.video.style.height = '100%';
        el.video.style.width = 'auto';
      } else {
        el.video.style.width = '100%';
        el.video.style.height = 'auto';
      }
    }
  }

  const ASPECT_RATIO_PRESETS = [
    { id: 'contain', label: 'Contain (Original Aspect)' },
    { id: 'cover', label: 'Cover (Crop Black Bars)' },
    { id: 'fill', label: 'Stretch to Window' },
    { id: '16:9', label: 'Force 16:9 Widescreen' },
    { id: '4:3', label: 'Force 4:3 Standard' },
    { id: '21:9', label: 'Force 21:9 Ultrawide' }
  ];

  function setAspectRatio(fitMode, showOsd = true) {
    const valid = ASPECT_RATIO_PRESETS.find((p) => p.id === fitMode);
    state.videoFit = valid ? valid.id : 'contain';
    applyVideoAppearance();
    savePreferences();
    if (el.selVideoFit) el.selVideoFit.value = state.videoFit;
    if (showOsd) {
      const label = valid ? valid.label : 'Contain (Original Aspect)';
      showToast(`Aspect Ratio: ${label}`);
    }
  }

  function cycleAspectRatio() {
    const currentIndex = ASPECT_RATIO_PRESETS.findIndex((p) => p.id === state.videoFit);
    const nextIndex = (currentIndex + 1) % ASPECT_RATIO_PRESETS.length;
    const nextPreset = ASPECT_RATIO_PRESETS[nextIndex];
    setAspectRatio(nextPreset.id, true);
  }

  async function captureSnapshot() {
    const item = getCurrentItem();
    if (!item || item.isAudio || !el.video.videoWidth) {
      showToast('No active video frame to capture');
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = el.video.videoWidth;
    canvas.height = el.video.videoHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(el.video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/png');
    const res = await api.saveSnapshot({ dataUrl, baseName: item.title || 'copycat' });
    if (res?.ok) {
      showToast('Snapshot saved to Pictures/CopyCat media player Snapshots');
    } else {
      showToast('Snapshot failed');
    }
  }

  async function copySnapshotToClipboard() {
    const item = getCurrentItem();
    if (!item || item.isAudio || !el.video.videoWidth) {
      showToast('No active video frame to capture');
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = el.video.videoWidth;
    canvas.height = el.video.videoHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(el.video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/png');
    if (api && api.copyImageToClipboard) {
      const ok = await api.copyImageToClipboard(dataUrl);
      if (ok) {
        showToast('Snapshot copied to clipboard');
      } else {
        showToast('Failed to copy snapshot to clipboard');
      }
    } else {
      showToast('Clipboard copy not supported');
    }
  }

  function stepFrame(delta) {
    if (!getCurrentItem()) return;
    if (!el.video.paused) {
      pauseMedia();
    }
    const cur = getCurrentTime();
    const frameDur = 1 / 30;
    seekToSeconds(Math.max(0, cur + delta * frameDur), false);
    showToast(delta > 0 ? 'Frame Forward' : 'Frame Backward');
  }

  function setAbLoopPoint(point) {
    const cur = getCurrentTime();
    if (point === 'A') {
      state.abLoop.a = cur;
      if (state.abLoop.b !== null && state.abLoop.b <= state.abLoop.a) {
        state.abLoop.b = null;
        state.abLoop.active = false;
      }
      showToast(`Point A set at ${formatTime(cur)}`);
    } else if (point === 'B') {
      if (state.abLoop.a === null) {
        showToast('Set Point A first');
        return;
      }
      if (cur <= state.abLoop.a) {
        showToast('Point B must be after Point A');
        return;
      }
      state.abLoop.b = cur;
      state.abLoop.active = true;
      showToast(`Point B set at ${formatTime(cur)} (A-B Loop Active)`);
    }
    renderAbLoopUI();
  }

  function clearAbLoop() {
    state.abLoop = { a: null, b: null, active: false };
    renderAbLoopUI();
  }

  function cycleAbLoop() {
    if (state.abLoop.a === null) {
      setAbLoopPoint('A');
    } else if (state.abLoop.b === null) {
      setAbLoopPoint('B');
    } else {
      clearAbLoop();
      showToast('A-B Loop Cleared');
    }
  }

  function renderAbLoopUI() {
    if (el.lblAbStatus) {
      if (state.abLoop.active && state.abLoop.a !== null && state.abLoop.b !== null) {
        el.lblAbStatus.textContent = `${formatTime(state.abLoop.a)} ➔ ${formatTime(state.abLoop.b)}`;
      } else if (state.abLoop.a !== null) {
        el.lblAbStatus.textContent = `A: ${formatTime(state.abLoop.a)} (Waiting for B)`;
      } else {
        el.lblAbStatus.textContent = 'Off';
      }
    }
    if (el.btnBottomAb) {
      el.btnBottomAb.classList.toggle('active', Boolean(state.abLoop.active));
    }

    if (el.seekbarAbRange) {
      const dur = getDuration();
      if (dur > 0 && state.abLoop.a !== null) {
        const startPct = Math.max(0, Math.min(100, (state.abLoop.a / dur) * 100));
        const endSec = state.abLoop.b !== null ? state.abLoop.b : getCurrentTime();
        const endPct = Math.max(startPct, Math.min(100, (endSec / dur) * 100));
        el.seekbarAbRange.style.display = 'block';
        el.seekbarAbRange.style.left = `${startPct}%`;
        el.seekbarAbRange.style.width = `${endPct - startPct}%`;
      } else {
        el.seekbarAbRange.style.display = 'none';
      }
    }
  }

  function cycleRepeatMode() {
    if (state.repeatMode === 'off') {
      state.repeatMode = 'all';
    } else if (state.repeatMode === 'all') {
      state.repeatMode = 'one';
    } else {
      state.repeatMode = 'off';
    }
    syncRepeatUI();
    savePreferences();
    showToast(
      state.repeatMode === 'one'
        ? 'Repeat: Current Track'
        : state.repeatMode === 'all'
        ? 'Repeat: All Tracks'
        : 'Repeat: Off'
    );
  }

  function toggleShuffle(force) {
    state.shuffle = typeof force === 'boolean' ? force : !state.shuffle;
    syncRepeatUI();
    savePreferences();
    showToast(state.shuffle ? 'Shuffle: Enabled' : 'Shuffle: Disabled');
  }

  function syncRepeatUI() {
    if (el.swShuffle) el.swShuffle.classList.toggle('on', state.shuffle);
    if (el.btnBottomShuffle) el.btnBottomShuffle.classList.toggle('active', state.shuffle);

    if (el.btnRepeatModeCycle) {
      el.btnRepeatModeCycle.textContent =
        state.repeatMode === 'one'
          ? 'Repeat: One'
          : state.repeatMode === 'all'
          ? 'Repeat: All'
          : 'Repeat: Off';
    }

    if (el.btnBottomRepeat) {
      el.btnBottomRepeat.classList.toggle('active', state.repeatMode !== 'off');
      el.btnBottomRepeat.innerHTML = state.repeatMode === 'one' ? ICONS.repeatOne : ICONS.repeat;
    }
  }

  function toggleNightMode(force) {
    state.nightMode = typeof force === 'boolean' ? force : !state.nightMode;
    applyNightModeAndDelay();
    syncNightModeUI();
    savePreferences();
    showToast(state.nightMode ? 'Night Mode (DRC) Enabled' : 'Night Mode (DRC) Disabled');
  }

  function syncNightModeUI() {
    if (el.swNightMode) el.swNightMode.classList.toggle('on', state.nightMode);
    if (el.btnBottomNight) el.btnBottomNight.classList.toggle('active', state.nightMode);
  }

  function adjustAudioDelay(deltaMs) {
    if (deltaMs === 0) {
      state.audioDelayMs = 0;
    } else {
      state.audioDelayMs = Math.max(-500, Math.min(500, state.audioDelayMs + deltaMs));
    }
    applyNightModeAndDelay();
    savePreferences();
    showToast(`Audio Delay: ${state.audioDelayMs > 0 ? '+' : ''}${state.audioDelayMs} ms`);
  }

  function applySeekbarThumbStyle(style, persist = true) {
    const valid = ['cone', 'paw', 'pill'].includes(style) ? style : 'pill';
    state.seekbarThumbStyle = valid;
    el.seekbarThumb.classList.remove('thumb-cone', 'thumb-paw', 'thumb-pill');
    el.seekbarThumb.classList.add(`thumb-${valid}`);

    if (valid === 'cone') {
      el.seekbarThumb.innerHTML = ICONS.cone || '';
    } else if (valid === 'paw') {
      el.seekbarThumb.innerHTML = ICONS.catPaw || '';
    } else {
      el.seekbarThumb.innerHTML = '';
    }

    if (el.btnThumbCone) el.btnThumbCone.classList.toggle('active', valid === 'cone');
    if (el.btnThumbPaw) el.btnThumbPaw.classList.toggle('active', valid === 'paw');
    if (el.btnThumbPill) el.btnThumbPill.classList.toggle('active', valid === 'pill');

    if (persist) savePreferences();
  }

  function applySubtitleAppearance(persist = true) {
    if (!el.subtitleOverlay) return;
    const engine = ensureSubtitleEngine();
    if (engine) {
      engine.applyAppearance({
        font: state.subFont,
        color: state.subColor,
        bgStyle: state.subBgStyle,
        sizePx: state.subSizePx
      });
    }

    if (el.selSubFont) el.selSubFont.value = state.subFont;
    if (el.selSubBg) el.selSubBg.value = state.subBgStyle;
    if (el.subColorSwatches) {
      el.subColorSwatches.querySelectorAll('.sub-color-pill').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.color === state.subColor);
      });
    }

    if (persist) savePreferences();
  }

  function toggleGhostMode(force) {
    state.isGhostMode = typeof force === 'boolean' ? force : !state.isGhostMode;
    const targetOpacity = state.isGhostMode ? Math.max(30, Math.min(95, state.ghostOpacity)) / 100 : 1.0;
    if (api && api.setWindowOpacity) {
      api.setWindowOpacity(targetOpacity);
    }
    if (el.app) {
      el.app.classList.toggle('ghost-active', state.isGhostMode);
    }
    if (el.swGhostMode) {
      el.swGhostMode.classList.toggle('on', state.isGhostMode);
    }
    showToast(state.isGhostMode ? `Ghost Mode: ${Math.round(targetOpacity * 100)}% Opacity` : 'Ghost Mode: Disabled');
  }

  function setGhostOpacity(pct, persist = true) {
    const clamped = Math.max(30, Math.min(95, Math.round(pct)));
    state.ghostOpacity = clamped;
    if (el.lblGhostOpacity) el.lblGhostOpacity.textContent = `${clamped}%`;
    if (el.rngGhostOpacity) el.rngGhostOpacity.value = String(clamped);
    if (state.isGhostMode && api && api.setWindowOpacity) {
      api.setWindowOpacity(clamped / 100);
    }
    if (persist) savePreferences();
  }

  function syncBottomBarIconsUI(persist = true) {
    const b = state.bottomBarIcons;
    if (el.btnBottomStepBack) el.btnBottomStepBack.style.display = b.step ? 'inline-flex' : 'none';
    if (el.btnBottomStepFwd) el.btnBottomStepFwd.style.display = b.step ? 'inline-flex' : 'none';
    if (el.btnBottomShuffle) el.btnBottomShuffle.style.display = b.shuffle ? 'inline-flex' : 'none';
    if (el.btnBottomRepeat) el.btnBottomRepeat.style.display = b.repeat ? 'inline-flex' : 'none';
    if (el.btnBottomAb) el.btnBottomAb.style.display = b.ab ? 'inline-flex' : 'none';
    if (el.btnBottomNight) el.btnBottomNight.style.display = b.night ? 'inline-flex' : 'none';
    if (el.btnBottomSnapshot) el.btnBottomSnapshot.style.display = b.snapshot ? 'inline-flex' : 'none';

    if (el.chkBarStep) el.chkBarStep.checked = Boolean(b.step);
    if (el.chkBarShuffle) el.chkBarShuffle.checked = Boolean(b.shuffle);
    if (el.chkBarRepeat) el.chkBarRepeat.checked = Boolean(b.repeat);
    if (el.chkBarAb) el.chkBarAb.checked = Boolean(b.ab);
    if (el.chkBarNight) el.chkBarNight.checked = Boolean(b.night);
    if (el.chkBarSnapshot) el.chkBarSnapshot.checked = Boolean(b.snapshot);

    if (persist) savePreferences();
  }

  function syncSpeedChipsUI(persist = true) {
    if (el.quickSpeedChipsWrap) {
      el.quickSpeedChipsWrap.querySelectorAll('.speed-chip').forEach((chip) => {
        const sp = chip.dataset.speed;
        const visible = state.speedChipsVisible.includes(sp);
        chip.style.display = visible ? 'inline-flex' : 'none';
      });
    }
    document.querySelectorAll('.chk-speed-chip').forEach((chk) => {
      chk.checked = state.speedChipsVisible.includes(chk.dataset.speed);
    });
    if (persist) savePreferences();
  }

  function addCurrentToHistory(item) {
    if (!item || !item.filePath) return;
    if (api && typeof api.addRecentDocument === 'function') {
      try { api.addRecentDocument(item.filePath); } catch {}
    }
    state.history = state.history.filter((h) => h.filePath !== item.filePath);
    state.history.unshift({
      filePath: item.filePath,
      name: item.name || '',
      title: item.title || item.name || 'Untitled',
      duration: getDuration() || item.duration || 0,
      lastPlayedAt: Date.now()
    });
    if (state.history.length > 100) {
      state.history = state.history.slice(0, 100);
    }
    syncHistoryBadge();
    if (state.drawerTab === 'history') {
      renderRightDrawer();
    }
    savePreferences();
  }

  function syncHistoryBadge() {
    if (DRAWER_QUEUE.syncHistoryBadge) {
      DRAWER_QUEUE.syncHistoryBadge(el.tabDrawerHistory, state.history);
      return;
    }
    if (el.tabDrawerHistory) {
      el.tabDrawerHistory.textContent = `History (${state.history ? state.history.length : 0})`;
    }
  }

  function updateTransportUI() {
    state.playing = !el.video.paused && !el.video.ended && Boolean(getCurrentItem());
    el.btnPlay.innerHTML = state.playing ? ICONS.pause : ICONS.play;
    el.btnPlay.classList.toggle('is-playing', state.playing);
    updateChromeSolidity();
  }

  let lastElapsedStr = '';
  let lastTotalStr = '';

  function updateTimelineUI() {
    const cur = getCurrentTime();
    const dur = getDuration();
    const forceHrs = dur >= 3600;

    // Check A-B repeat loop
    if (state.abLoop.active && state.abLoop.a !== null && state.abLoop.b !== null) {
      if (cur >= state.abLoop.b) {
        seekToSeconds(state.abLoop.a, true);
        return;
      }
    }

    const elapsedStr = formatTime(cur, forceHrs);
    if (elapsedStr !== lastElapsedStr) {
      el.timeElapsed.textContent = elapsedStr;
      lastElapsedStr = elapsedStr;
    }
    if (!Number.isFinite(dur) || dur <= 0) {
      if (lastTotalStr !== '00:00') {
        el.timeTotal.textContent = '00:00';
        lastTotalStr = '00:00';
      }
      el.seekbarFill.style.width = '0%';
      el.seekbarThumb.style.left = '0%';
      if (state.abLoop.active || state.abLoop.a !== null) renderAbLoopUI();
      return;
    }

    const totalStr = state.showRemainingTime
      ? `-${formatTime(Math.max(0, dur - cur), forceHrs)}`
      : formatTime(dur, forceHrs);
    if (totalStr !== lastTotalStr) {
      el.timeTotal.textContent = totalStr;
      lastTotalStr = totalStr;
    }

    const pct = Math.max(0, Math.min(100, (cur / dur) * 100));
    el.seekbarFill.style.width = `${pct}%`;
    el.seekbarThumb.style.left = `${pct}%`;
    if (state.abLoop.active || state.abLoop.a !== null) renderAbLoopUI();
    updateActiveSubtitleCue();
    checkSegmentSkipping(cur, dur);
    checkUpNextCountdown(cur, dur);

    // Automatically mark as watched if played >= 90% in Queue mode
    if (state.playbackSource === 'queue' && state.currentItem && state.currentItem.filePath && dur >= 15) {
      if (cur / dur >= 0.90) {
        markQueueItemWatched(state.currentItem.filePath);
      }
    }
  }

  // ==================== ENCODED CHAPTER DETECTION & SEGMENT SKIPPING ====================
  function classifySegments(chapters = [], duration = 0) {
    if (CHAPTER_ENGINE.classifySegments) {
      return CHAPTER_ENGINE.classifySegments(chapters, duration, state.currentItem);
    }
    return [];
  }

  function renderChapterMarkersOnSeekbar() {
    if (CHAPTER_ENGINE.renderChapterMarkersOnSeekbar) {
      CHAPTER_ENGINE.renderChapterMarkersOnSeekbar(
        el.seekbarChapters,
        state.currentChapters,
        state.currentSegments,
        getDuration(),
        {
          onSeek: (t) => seekToSeconds(t, true),
          showToast,
          formatTime
        }
      );
    }
  }

  function jumpToNextChapter() {
    if (CHAPTER_ENGINE.seekToChapter) {
      return CHAPTER_ENGINE.seekToChapter(state.currentChapters, 'next', {
        getCurrentTime,
        getDuration,
        seekToSeconds,
        seekRelative,
        showToast,
        formatTime
      });
    }
  }

  function jumpToPrevChapter() {
    if (CHAPTER_ENGINE.seekToChapter) {
      return CHAPTER_ENGINE.seekToChapter(state.currentChapters, 'prev', {
        getCurrentTime,
        getDuration,
        seekToSeconds,
        seekRelative,
        showToast,
        formatTime
      });
    }
  }

  function checkSegmentSkipping(cur, dur) {
    if (CHAPTER_ENGINE.checkSegmentSkip) {
      CHAPTER_ENGINE.checkSegmentSkip(cur, dur, {
        elements: el,
        state,
        getCurrentTime,
        getDuration,
        seekToSeconds,
        pauseMedia,
        playNext,
        showToast,
        updateTransportUI,
        pushPlayerStatus,
        formatTime
      });
    }
  }

  function showSkipSegmentPrompt(seg) {
    if (CHAPTER_ENGINE.showSkipSegmentPrompt) {
      CHAPTER_ENGINE.showSkipSegmentPrompt(el, state, seg);
    }
  }

  function hideSkipSegmentPrompt() {
    if (CHAPTER_ENGINE.hideSkipSegmentPrompt) {
      CHAPTER_ENGINE.hideSkipSegmentPrompt(el, state);
    }
  }

  function triggerCurrentSegmentSkip() {
    if (CHAPTER_ENGINE.triggerCurrentSegmentSkip) {
      CHAPTER_ENGINE.triggerCurrentSegmentSkip({
        elements: el,
        state,
        getCurrentTime,
        getDuration,
        seekToSeconds,
        seekRelative,
        pauseMedia,
        playNext,
        showToast,
        updateTransportUI,
        pushPlayerStatus,
        markQueueItemWatched,
        formatTime
      });
    }
  }

  function checkUpNextCountdown(cur, dur) {
    if (dur <= 5.0 || state.stopAfterCurrent) {
      hideUpNextBanner();
      return;
    }
    const rem = dur - cur;
    const nextItem = getNextMediaItem();

    if (rem > 5.5) {
      if (state.upNextDismissed) {
        state.upNextDismissed = false;
      }
      hideUpNextBanner();
      return;
    }

    if (rem <= 5.0 && rem > 0.1 && nextItem && !state.upNextDismissed) {
      showUpNextBanner(nextItem, rem);
    } else {
      hideUpNextBanner();
    }
  }

  let isUpNextVisible = false;

  function showUpNextBanner(nextItem, remainingSec) {
    if (!el.upNextBanner) return;
    const title = nextItem.title || nextItem.name || (nextItem.filePath ? nextItem.filePath.split(/[\\/]/).pop() : 'Next File');
    if (el.upNextTitle) el.upNextTitle.textContent = title;
    const count = Math.max(1, Math.ceil(remainingSec));
    if (el.upNextCountdownNum) el.upNextCountdownNum.textContent = String(count);
    const progressRatio = Math.max(0, Math.min(1, (5.0 - remainingSec) / 5.0));
    if (el.upNextProgressFill) {
      el.upNextProgressFill.style.width = `${progressRatio * 100}%`;
    }
    if (!isUpNextVisible) {
      el.upNextBanner.classList.remove('hidden');
      isUpNextVisible = true;
    }
  }

  function hideUpNextBanner() {
    if (!isUpNextVisible) return;
    isUpNextVisible = false;
    if (el.upNextBanner) {
      el.upNextBanner.classList.add('hidden');
    }
  }

  // ==================== STOP AFTER CURRENT & SLEEP TIMER ====================
  function toggleStopAfterCurrent(forceState) {
    state.stopAfterCurrent = typeof forceState === 'boolean' ? forceState : !state.stopAfterCurrent;
    showToast(state.stopAfterCurrent ? 'Stop After Episode: ON' : 'Stop After Episode: OFF');
    pushPlayerStatus();
  }

  function setSleepTimer(minutes) {
    if (state.sleepTimer && state.sleepTimer.timerId) {
      clearTimeout(state.sleepTimer.timerId);
    }
    if (state.sleepTimer && state.sleepTimer.intervalId) {
      clearInterval(state.sleepTimer.intervalId);
    }
    const mins = parseInt(minutes, 10) || 0;
    if (mins <= 0) {
      state.sleepTimer = { minutes: 0, targetTime: 0, timerId: null, intervalId: null };
      if (el.sleepTimerDesc) {
        el.sleepTimerDesc.textContent = 'Automatically pause playback after a set duration';
      }
      if (el.selSleepTimer) {
        el.selSleepTimer.value = '0';
      }
      showToast('Sleep Timer: Off');
      pushPlayerStatus();
      return;
    }

    const targetTime = Date.now() + mins * 60 * 1000;
    const updateDesc = () => {
      const remainingSec = Math.max(0, Math.round((targetTime - Date.now()) / 1000));
      const remainingMin = Math.ceil(remainingSec / 60);
      if (el.sleepTimerDesc) {
        if (remainingSec > 60) {
          el.sleepTimerDesc.textContent = `Active: ~${remainingMin} min remaining`;
        } else if (remainingSec > 0) {
          el.sleepTimerDesc.textContent = `Active: ${remainingSec}s remaining`;
        } else {
          el.sleepTimerDesc.textContent = 'Automatically pause playback after a set duration';
        }
      }
    };

    updateDesc();
    const intervalId = setInterval(updateDesc, 1000);
    const timerId = setTimeout(() => {
      if (state.sleepTimer && state.sleepTimer.intervalId) {
        clearInterval(state.sleepTimer.intervalId);
      }
      state.sleepTimer = { minutes: 0, targetTime: 0, timerId: null, intervalId: null };
      if (el.selSleepTimer) el.selSleepTimer.value = '0';
      if (el.sleepTimerDesc) el.sleepTimerDesc.textContent = 'Automatically pause playback after a set duration';
      pauseMedia();
      showToast('Sleep Timer: Playback Paused');
      pushPlayerStatus();
    }, mins * 60 * 1000);

    state.sleepTimer = { minutes: mins, targetTime, timerId, intervalId };
    if (el.selSleepTimer) el.selSleepTimer.value = String(mins);
    showToast(`Sleep Timer: ${mins}m`);
    pushPlayerStatus();
  }

  function triggerBossKey() {
    state.bossKeySuppressedResume = true;
    state.wasPlayingBeforeMinimize = false;
    pauseMedia();
    state.muted = true;
    applyVolumeToEngine();
    updateTransportUI();
    savePreferences();
    pushPlayerStatus();
    if (document.pictureInPictureElement) {
      document.exitPictureInPicture().catch(() => {});
    }
    if (state.isFullscreen) {
      api.toggleFullscreen().catch(() => {});
    }
    if (api && api.minimize) {
      api.minimize();
    }
    showToast('Boss Key: Muted & Minimized');
  }

  // ==================== AUDIO WAVEFORM VISUALIZER ====================
  function updateVisualizerVisibility() {
    const item = getCurrentItem();
    const shouldShow = Boolean(item && (item.isAudio || state.visualizerEnabled));
    el.visualizerCanvas.classList.toggle('visible', shouldShow);
    syncPopoverButtonsActive();

    if (shouldShow && !el.video.paused && !document.hidden && !visualizerRaf) {
      drawVisualizerLoop();
    } else if ((!shouldShow || el.video.paused || document.hidden) && visualizerRaf) {
      cancelAnimationFrame(visualizerRaf);
      visualizerRaf = null;
    }
  }

  function checkResumeVisualizer() {
    const canvas = el.visualizerCanvas;
    if (canvas && canvas.classList.contains('visible') && !el.video.paused && !document.hidden && !visualizerRaf) {
      drawVisualizerLoop();
    }
  }

  function drawVisualizerLoop() {
    const canvas = el.visualizerCanvas;
    if (!canvas.classList.contains('visible') || el.video.paused || document.hidden) {
      visualizerRaf = null;
      if (audioEngine) audioEngine.stopVisualizer();
      return;
    }
    if (audioEngine) {
      audioEngine.setElements(el.video, el.visualizerCanvas);
      audioEngine.setAccentRgb(cachedAccentRgb);
      audioEngine.drawVisualizerFrame(state.visualizerStyle);
      visualizerRaf = requestAnimationFrame(drawVisualizerLoop);
      return;
    }
    visualizerRaf = null;
  }

  // ==================== DIALOG ACTIONS ====================
  async function openFileDialog(multi = false) {
    state.dialogOpen = true;
    syncSidebarAutoCollapse();
    try {
      const bundle = await api.openFiles(multi);
      if (bundle) ingestOpenedBundle(bundle, true, { append: false });
    } finally {
      state.dialogOpen = false;
      syncSidebarAutoCollapse();
    }
  }

  async function enqueueFilesDialog() {
    state.dialogOpen = true;
    syncSidebarAutoCollapse();
    try {
      const bundle = await api.openFiles(true);
      if (bundle) ingestOpenedBundle(bundle, true, { append: true });
    } finally {
      state.dialogOpen = false;
      syncSidebarAutoCollapse();
    }
  }

  async function openFolderDialog({ browseOnly = false } = {}) {
    state.dialogOpen = true;
    syncSidebarAutoCollapse();
    try {
      const folder = await api.openFolder();
      if (!folder) return;
      state.libraryFolder = folder;
      if (el.libFolderHeader) el.libFolderHeader.style.display = 'flex';
      el.libFolderLabel.textContent = folder.folderName || 'Folder';
      el.libFolderLabel.title = folder.folderPath || '';
      el.folderCrumbText.textContent = folder.folderName || 'Folder';
      el.librarySidebar.classList.remove('collapsed');
      el.btnSidebar.classList.add('active');
      setSidebarTab('library');
      updateChromeSolidity();
      renderSidebarShortcuts();
      renderLibraryList({ scrollToTop: true, force: true });

      if (browseOnly) {
        return;
      }

      if (folder.items?.length) {
        loadFolderItemAtIndex(0, true, folder.items);
      } else if (!folder.subfolders?.length) {
        showToast('Folder contains no media files');
      }
    } finally {
      state.dialogOpen = false;
      syncSidebarAutoCollapse();
    }
  }

  async function openSubtitleDialog() {
    state.dialogOpen = true;
    syncSidebarAutoCollapse();
    try {
      const sub = await api.openSubtitle();
      if (sub) loadSubtitleData(sub, true, true);
    } finally {
      state.dialogOpen = false;
      syncSidebarAutoCollapse();
    }
  }

  // ==================== POPOVER, SOLIDITY, SIDEBAR AUTO-CLOSE & FULLSCREEN IDLE ====================
  let fsIdleTimer = null;
  let leftSidebarIdleTimer = null;
  let rightDrawerIdleTimer = null;
  let bottomPopoverIdleTimer = null;

  function syncPopoverButtonsActive() {
    const popOpen = el.bottomPopover.classList.contains('open');
    const activeTab = document.querySelector('.pop-tab.active')?.dataset?.popTab || '';
    el.btnAudioPop.classList.toggle(
      'active',
      (popOpen && activeTab === 'audio') || state.visualizerEnabled || state.eqPreset !== 'flat'
    );
    el.btnSubPop.classList.toggle(
      'active',
      (popOpen && activeTab === 'subtitles') || (state.subEnabled && state.subCues.length > 0)
    );
    el.btnGearPop.classList.toggle(
      'active',
      popOpen && (activeTab === 'playback' || activeTab === 'video')
    );
  }

  function closeBottomPopover({ refreshLayout = false } = {}) {
    clearTimeout(bottomPopoverIdleTimer);
    bottomPopoverIdleTimer = null;
    const wasOpen = el.bottomPopover.classList.contains('open');
    el.bottomPopover.classList.remove('open');
    state.hoveringBottomPopover = false;
    state.interactingBottomPopover = false;
    state.bottomPopoverSelectOpen = false;
    syncPopoverButtonsActive();
    if (wasOpen) {
      if (refreshLayout) {
        finishSidebarAutoCollapse();
      } else {
        updateChromeSolidity();
      }
    }
  }

  function updateChromeSolidity() {
    const hasMedia = Boolean(getCurrentItem());
    el.app.classList.toggle('has-media', hasMedia);
    el.app.classList.toggle('is-maximized', Boolean(state.isMaximized));
    el.app.classList.toggle('is-fullscreen', Boolean(state.isFullscreen));

    const leftSidebarOpen = !el.librarySidebar.classList.contains('collapsed');
    const rightQueueOpen = !el.rightDrawer.classList.contains('collapsed');
    const topMenuOpen = el.headerMenu.classList.contains('open');
    const settingsOpen = el.settingsBackdrop.classList.contains('open');

    // Translucent during playback in windowed mode; solid when maximized, on top/sidebars/queue, or no media
    const shouldBeSolid =
      !hasMedia ||
      Boolean(state.isMaximized) ||
      leftSidebarOpen ||
      rightQueueOpen ||
      topMenuOpen ||
      settingsOpen ||
      state.hoveringTopBar;

    el.app.classList.toggle('solid-chrome', shouldBeSolid);
    syncSidebarAutoCollapse();
  }

  function finishSidebarAutoCollapse() {
    updateChromeSolidity();
    applyVideoAppearance();

    const anyPanelOpen =
      !el.librarySidebar.classList.contains('collapsed') ||
      !el.rightDrawer.classList.contains('collapsed') ||
      el.bottomPopover.classList.contains('open') ||
      el.headerMenu.classList.contains('open') ||
      el.settingsBackdrop.classList.contains('open');

    if (
      state.isFullscreen &&
      state.autoHideFs &&
      state.playing &&
      !anyPanelOpen &&
      !state.hoveringTopBar &&
      !state.hoveringBottomBar
    ) {
      clearTimeout(fsIdleTimer);
      el.app.classList.add('fs-idle');
    } else {
      resetFullscreenIdle();
    }
  }

  function syncSidebarAutoCollapse() {
    clearTimeout(leftSidebarIdleTimer);
    clearTimeout(rightDrawerIdleTimer);
    clearTimeout(bottomPopoverIdleTimer);

    const leftOpen = !el.librarySidebar.classList.contains('collapsed');
    const rightOpen = !el.rightDrawer.classList.contains('collapsed');
    const popOpen = el.bottomPopover.classList.contains('open');
    const searchFocused = document.activeElement === el.libSearchInput;

    // Auto-collapse open left library sidebar if mouse doesn't hover over it (5s while playing, 3.2s if edge-opened while paused/idle)
    if (
      leftOpen &&
      (state.playing || state.leftOpenedByEdge) &&
      !state.hoveringLeftSidebar &&
      !searchFocused &&
      !state.dialogOpen
    ) {
      const delayMs = state.playing ? 5000 : 3200;
      leftSidebarIdleTimer = setTimeout(() => {
        if (
          !el.librarySidebar.classList.contains('collapsed') &&
          (state.playing || state.leftOpenedByEdge) &&
          !state.hoveringLeftSidebar &&
          document.activeElement !== el.libSearchInput &&
          !state.dialogOpen
        ) {
          el.librarySidebar.classList.add('collapsed');
          el.btnSidebar.classList.remove('active');
          state.leftOpenedByEdge = false;
          state.leftEdgeCooldownUntil = Date.now() + 450;
          finishSidebarAutoCollapse();
        }
      }, delayMs);
    }

    // Auto-collapse open right queue/bookmarks drawer if mouse doesn't hover over it (5s while playing, 3.2s if edge-opened while paused/idle)
    if (
      rightOpen &&
      (state.playing || state.rightOpenedByEdge) &&
      !state.hoveringRightDrawer &&
      !state.draggingQueueItem &&
      !state.externalFileDragActive &&
      !state.dialogOpen
    ) {
      const delayMs = state.playing ? 5000 : 3200;
      rightDrawerIdleTimer = setTimeout(() => {
        if (
          !el.rightDrawer.classList.contains('collapsed') &&
          (state.playing || state.rightOpenedByEdge) &&
          !state.hoveringRightDrawer &&
          !state.draggingQueueItem &&
          !state.externalFileDragActive &&
          !state.dialogOpen
        ) {
          el.rightDrawer.classList.add('collapsed');
          el.btnQueueDrawer.classList.remove('active');
          state.rightOpenedByEdge = false;
          state.rightEdgeCooldownUntil = Date.now() + 450;
          finishSidebarAutoCollapse();
        }
      }, delayMs);
    }

    // Auto-close bottom popover (Audio & Equalizer, Subtitles & Sync, Playback & Video) after 5s when unhovered & uninteracted
    if (
      popOpen &&
      !state.hoveringBottomPopover &&
      !state.interactingBottomPopover &&
      !state.bottomPopoverSelectOpen &&
      !state.dialogOpen
    ) {
      bottomPopoverIdleTimer = setTimeout(() => {
        if (
          el.bottomPopover.classList.contains('open') &&
          !state.hoveringBottomPopover &&
          !state.interactingBottomPopover &&
          !state.bottomPopoverSelectOpen &&
          !state.dialogOpen
        ) {
          closeBottomPopover({ refreshLayout: true });
        }
      }, 5000);
    }
  }

  function openPopoverTab(tabName) {
    el.headerMenu.classList.remove('open');
    const activeTab = document.querySelector('.pop-tab.active')?.dataset?.popTab || '';
    const isAlreadyOpenOnSame =
      el.bottomPopover.classList.contains('open') &&
      (activeTab === tabName || (tabName === 'playback' && activeTab === 'video'));

    if (isAlreadyOpenOnSame) {
      closeBottomPopover();
      return;
    }

    document.querySelectorAll('.pop-tab').forEach((b) => {
      b.classList.toggle('active', b.dataset.popTab === tabName);
    });
    document.querySelectorAll('.pop-panel').forEach((p) => {
      p.classList.toggle('active', p.dataset.popPanel === tabName);
    });
    if (tabName === 'audio') {
      syncAudioTracksDropdown();
    }
    el.bottomPopover.classList.add('open');
    syncPopoverButtonsActive();
    updateChromeSolidity();
    resetFullscreenIdle();
  }

  // ==================== KEYBOARD SHORTCUTS & TUNING ENGINE ====================
  let recordingState = null; // { actionId, index }

  const normalizeKeyCombo = (e) => (HOTKEY_ENGINE.normalizeKeyCombo ? HOTKEY_ENGINE.normalizeKeyCombo(e) : null);
  const formatKeyCombo = (combo) => (HOTKEY_ENGINE.formatKeyCombo ? HOTKEY_ENGINE.formatKeyCombo(combo) : String(combo || ''));

  function syncHotkeyInputsUI() {
    if (HOTKEY_ENGINE.syncHotkeyInputsUI) {
      HOTKEY_ENGINE.syncHotkeyInputsUI(el, state);
    } else {
      if (!state.hotkeySettings) state.hotkeySettings = { ...DEFAULT_HOTKEY_SETTINGS };
      if (el.inpTuneVol) el.inpTuneVol.value = state.hotkeySettings.volumeStep;
      if (el.inpTuneSeekSmall) el.inpTuneSeekSmall.value = state.hotkeySettings.seekSmallSec;
      if (el.inpTuneSeekLarge) el.inpTuneSeekLarge.value = state.hotkeySettings.seekLargeSec;
      if (el.inpTuneSpeed) el.inpTuneSpeed.value = Number(state.hotkeySettings.speedStep).toFixed(2);
    }
  }

  function renderHotkeysTable() {
    if (HOTKEY_ENGINE.setRecordingState) {
      HOTKEY_ENGINE.setRecordingState(recordingState);
    }
    if (HOTKEY_ENGINE.renderHotkeysTable) {
      HOTKEY_ENGINE.renderHotkeysTable(el, state, {
        onSave: savePreferences,
        onRecordingChange: (rec) => { recordingState = rec; }
      });
      recordingState = HOTKEY_ENGINE.getRecordingState ? HOTKEY_ENGINE.getRecordingState() : recordingState;
    }
  }

  function executeHotkeyAction(actionId) {
    if (!state.hotkeySettings) state.hotkeySettings = { ...DEFAULT_HOTKEY_SETTINGS };
    switch (actionId) {
      case 'togglePlay':
        togglePlay();
        break;
      case 'toggleFullscreen':
        api.toggleFullscreen();
        break;
      case 'seekBackward':
        seekByDelta(-state.hotkeySettings.seekSmallSec);
        break;
      case 'seekForward':
        seekByDelta(state.hotkeySettings.seekSmallSec);
        break;
      case 'seekBackwardLarge':
        seekByDelta(-state.hotkeySettings.seekLargeSec);
        break;
      case 'seekForwardLarge':
        seekByDelta(state.hotkeySettings.seekLargeSec);
        break;
      case 'volumeUp':
        ensureAudioGraph();
        state.muted = false;
        state.volume = Math.min(200, state.volume + state.hotkeySettings.volumeStep);
        applyVolumeToEngine();
        savePreferences();
        showToast(`Volume: ${state.volume}%`);
        break;
      case 'volumeDown':
        ensureAudioGraph();
        state.muted = false;
        state.volume = Math.max(0, state.volume - state.hotkeySettings.volumeStep);
        applyVolumeToEngine();
        savePreferences();
        showToast(`Volume: ${state.volume}%`);
        break;
      case 'mute':
        el.btnMute.click();
        break;
      case 'speedDown':
        setSpeed(state.speed - state.hotkeySettings.speedStep, true);
        break;
      case 'speedUp':
        setSpeed(state.speed + state.hotkeySettings.speedStep, true);
        break;
      case 'speedReset':
        setSpeed(1.0, true);
        break;
      case 'nextTrack':
        playNext();
        break;
      case 'prevTrack':
        playPrev();
        break;
      case 'toggleSub':
        state.subEnabled = !state.subEnabled;
        state.userExplicitSubState = state.subEnabled;
        if (el.swSubEnabled) el.swSubEnabled.classList.toggle('on', state.subEnabled);
        if (el.subtitleOverlay) {
          el.subtitleOverlay.style.display = (state.subEnabled || (state.settings?.showForcedSubtitles !== false && state.forcedSubCues.length > 0)) ? 'block' : 'none';
        }
        renderSubtitleBlocksOnSeekbar();
        updateActiveSubtitleCue();
        syncSubtitleTracksDropdown();
        showToast(`Subtitles: ${state.subEnabled ? 'ON' : 'OFF'}`);
        break;
      case 'cycleAudioTrack':
        cycleAudioTrack();
        break;
      case 'addBookmark':
        addBookmark();
        break;
      case 'snapshot':
        captureSnapshot();
        break;
      case 'openFile':
        openFileDialog(false);
        break;
      case 'openFolder':
        openFolderDialog();
        break;
      case 'queueFiles':
        enqueueFilesDialog();
        break;
      case 'openStream':
        openSettingsTab('stream');
        break;
      case 'toggleSettings':
        toggleSettingsModal();
        break;
      case 'toggleTheme': {
        const next = state.themeMode === 'dark' ? 'light' : 'dark';
        applyThemeMode(next, true);
        showToast(`Theme: ${next === 'dark' ? 'Dark Mode' : 'Light Mode'}`);
        break;
      }
      case 'stepFrameForward':
        stepFrame(1);
        break;
      case 'stepFrameBackward':
        stepFrame(-1);
        break;
      case 'toggleAbLoop':
        cycleAbLoop();
        break;
      case 'clearAbLoop':
        clearAbLoop();
        break;
      case 'cycleRepeat':
        cycleRepeatMode();
        break;
      case 'toggleShuffle':
        toggleShuffle();
        break;
      case 'toggleNightMode':
        toggleNightMode();
        break;
      case 'toggleGhostMode':
        toggleGhostMode();
        break;
      case 'snapshotClipboard':
        copySnapshotToClipboard();
        break;
      case 'skipIntroCredits':
        triggerCurrentSegmentSkip();
        break;
      case 'nextChapter':
        jumpToNextChapter();
        break;
      case 'prevChapter':
        jumpToPrevChapter();
        break;
      case 'toggleStopAfterCurrent':
        toggleStopAfterCurrent();
        break;
      case 'bossKey':
        triggerBossKey();
        break;
      case 'cycleAspect':
        cycleAspectRatio();
        break;
    }
  }

  function toggleSettingsModal(forceOpen) {
    el.headerMenu.classList.remove('open');
    closeBottomPopover();
    const shouldOpen = typeof forceOpen === 'boolean'
      ? forceOpen
      : !el.settingsBackdrop.classList.contains('open');
    el.settingsBackdrop.classList.toggle('open', shouldOpen);
    if (shouldOpen) {
      syncHotkeyInputsUI();
      renderHotkeysTable();
    } else if (recordingState) {
      recordingState = null;
      renderHotkeysTable();
    }
    updateChromeSolidity();
  }

  function resetFullscreenIdle() {
    if (el.app.classList.contains('fs-idle')) {
      el.app.classList.remove('fs-idle');
    }
    clearTimeout(fsIdleTimer);
    if (state.isFullscreen && state.autoHideFs && state.playing) {
      fsIdleTimer = setTimeout(() => {
        const anyPanelOpen =
          !el.librarySidebar.classList.contains('collapsed') ||
          !el.rightDrawer.classList.contains('collapsed') ||
          el.bottomPopover.classList.contains('open') ||
          el.headerMenu.classList.contains('open') ||
          el.settingsBackdrop.classList.contains('open');

        if (
          state.isFullscreen &&
          state.playing &&
          !anyPanelOpen &&
          !state.hoveringTopBar &&
          !state.hoveringBottomBar
        ) {
          el.app.classList.add('fs-idle');
        }
      }, 2400);
    }
  }

  // ==================== WINDOWS & CHROMIUM MEDIA SESSION INTEGRATION ====================
  let lastMediaSessionTitle = '';
  function updateMediaSessionMetadata() {
    if (!('mediaSession' in navigator) || typeof window.MediaMetadata === 'undefined') return;
    const item = getCurrentItem();
    if (!item) {
      try {
        navigator.mediaSession.metadata = null;
        lastMediaSessionTitle = '';
      } catch {}
      return;
    }

    const title = item.title || item.name || 'CopyCat Media';
    if (title === lastMediaSessionTitle && navigator.mediaSession.metadata) return;
    lastMediaSessionTitle = title;

    const probe = state.currentMediaProbe;
    const tags = probe?.tags || {};
    let artist = tags.artist || tags.album_artist || tags.show || tags.publisher || '';
    let album = tags.album || tags.show || '';

    if (probe && SIDEBAR_DETAILS && typeof SIDEBAR_DETAILS.extractEmbeddedShowInfo === 'function') {
      const showInfo = SIDEBAR_DETAILS.extractEmbeddedShowInfo(tags);
      if (showInfo && showInfo.hasEmbeddedShowTags) {
        if (showInfo.studio) artist = showInfo.studio;
        if (showInfo.series) album = showInfo.series;
      }
    }

    if (!artist) {
      artist = item.isAudio ? 'Audio Playback' : 'CopyCat media player';
    }

    try {
      navigator.mediaSession.metadata = new window.MediaMetadata({
        title,
        artist,
        album,
        artwork: [
          { src: 'assets/icon.png', sizes: '256x256', type: 'image/png' },
          { src: 'assets/icon.ico', sizes: '64x64', type: 'image/x-icon' }
        ]
      });
    } catch {}
  }

  let mediaSessionHandlersInitialized = false;
  function initMediaSessionActionHandlers() {
    if (!('mediaSession' in navigator) || mediaSessionHandlersInitialized) return;
    mediaSessionHandlersInitialized = true;

    const actionMap = {
      play: () => playMedia(),
      pause: () => pauseMedia(),
      previoustrack: () => playPrev(),
      nexttrack: () => playNext(),
      seekbackward: (details) => seekRelative(-(details?.seekOffset || 10)),
      seekforward: (details) => seekRelative(details?.seekOffset || 10),
      seekto: (details) => {
        if (typeof details?.seekTime === 'number') {
          seekToSeconds(details.seekTime, true);
        }
      },
      stop: () => pauseMedia()
    };

    for (const [action, handler] of Object.entries(actionMap)) {
      try {
        navigator.mediaSession.setActionHandler(action, handler);
      } catch {}
    }
  }

  function syncMediaSessionState() {
    if ('mediaSession' in navigator) {
      try {
        updateMediaSessionMetadata();
        navigator.mediaSession.playbackState = state.playing ? 'playing' : (getCurrentItem() ? 'paused' : 'none');
        const dur = getDuration();
        const cur = getCurrentTime();
        if ('setPositionState' in navigator.mediaSession && Number.isFinite(dur) && dur > 0 && Number.isFinite(cur) && cur >= 0 && cur <= dur) {
          navigator.mediaSession.setPositionState({
            duration: Math.max(0, dur),
            playbackRate: state.speed || 1,
            position: Math.min(Math.max(0, cur), dur)
          });
        }
      } catch {}
    }
  }

  function pushPlayerStatus() {
    syncMediaSessionState();
    const item = getCurrentItem();
    api.reportStatus({
      app: 'CopyCat media player',
      playing: state.playing,
      title: item?.title || null,
      filePath: item?.filePath || null,
      currentTime: Number(getCurrentTime().toFixed(2)),
      duration: Number(getDuration().toFixed(2)),
      volume: state.volume,
      muted: state.muted,
      speed: state.speed,
      accent: state.accentKey === 'custom' ? state.customAccentHex : state.accentKey,
      themeMode: state.themeMode,
      playbackSource: state.playbackSource || 'idle',
      queueLength: state.queue.length,
      queuedNextIndex: state.queuedNextIndex,
      stopAfterCurrent: Boolean(state.stopAfterCurrent),
      sleepTimerMinutes: state.sleepTimer?.minutes || 0,
      streamEngine: state.streamMode ? 'ffmpeg-live' : 'native'
    });
  }

  function handleAiCommand(cmd) {
    if (!cmd || !cmd.action) return;
    switch (cmd.action) {
      case 'play':
        playMedia();
        showToast('AI Bridge: Play');
        break;
      case 'pause':
        pauseMedia();
        showToast('AI Bridge: Pause');
        break;
      case 'togglePlay':
        togglePlay();
        showToast('AI Bridge: Toggle Play');
        break;
      case 'toggleStopAfterCurrent':
        toggleStopAfterCurrent(cmd.enabled);
        break;
      case 'bossKey':
        triggerBossKey();
        break;
      case 'cycleAspect':
        cycleAspectRatio();
        break;
      case 'setAspect':
        setAspectRatio(cmd.value);
        break;
      case 'snapshot':
        captureSnapshot();
        break;
      case 'snapshotClipboard':
        copySnapshotToClipboard();
        break;
      case 'setSleepTimer':
        setSleepTimer(cmd.minutes);
        break;
      case 'stop':
        state.wasPlayingBeforeMinimize = false;
        pauseMedia();
        seekToSeconds(0, false);
        showToast('AI Bridge: Stop');
        break;
      case 'next':
        playNext();
        showToast('AI Bridge: Next Track');
        break;
      case 'prev':
        playPrev();
        showToast('AI Bridge: Previous Track');
        break;
      case 'seek':
        if (typeof cmd.delta === 'number') seekByDelta(cmd.delta);
        else if (typeof cmd.value === 'number') {
          const target = cmd.value;
          const trySeek = (attempts = 0) => {
            if (getDuration() > 0 || state.streamDuration > 0) {
              seekToSeconds(target, true);
              showToast(`AI Bridge: Seek → ${formatTime(target)}`);
            } else if (attempts < 15) {
              setTimeout(() => trySeek(attempts + 1), 200);
            }
          };
          trySeek();
        }
        break;
      case 'volume':
        if (typeof cmd.value === 'number') {
          state.muted = false;
          state.volume = cmd.value;
          ensureAudioGraph();
          applyVolumeToEngine();
          savePreferences();
          showToast(`AI Bridge: Volume ${state.volume}%`);
        }
        break;
      case 'mute':
        state.muted = typeof cmd.value === 'boolean' ? cmd.value : !state.muted;
        applyVolumeToEngine();
        showToast(state.muted ? 'AI Bridge: Muted' : `AI Bridge: Unmuted (${state.volume}%)`);
        break;
      case 'speed':
        if (typeof cmd.value === 'number') setSpeed(cmd.value, true);
        break;
      case 'setAccent':
        if (cmd.value) {
          applyAccent(cmd.value, true);
          showToast(`AI Bridge: Accent → ${cmd.value}`);
        }
        break;
      case 'setTheme':
        if (cmd.value === 'light' || cmd.value === 'dark') {
          applyThemeMode(cmd.value, true);
          showToast(`AI Bridge: Theme → ${cmd.value}`);
        }
        break;
      case 'toggleTheme': {
        const next = state.themeMode === 'dark' ? 'light' : 'dark';
        applyThemeMode(next, true);
        showToast(`AI Bridge: Theme → ${next}`);
        break;
      }
      case 'toggleFullscreen':
        api.toggleFullscreen();
        break;
      case 'togglePip':
        togglePictureInPicture();
        break;
      case 'repeat':
        if (cmd.value === 'off' || cmd.value === 'all' || cmd.value === 'one') {
          state.repeatMode = cmd.value;
          syncRepeatUI();
          savePreferences();
          showToast(`AI Bridge: Repeat → ${state.repeatMode}`);
        } else {
          cycleRepeatMode();
        }
        break;
      case 'shuffle':
        toggleShuffle(cmd.value);
        break;
      case 'nightMode':
        toggleNightMode(cmd.value);
        break;
      case 'ghostMode':
        toggleGhostMode(cmd.value);
        break;
      case 'abLoop':
        if (String(cmd.value).toLowerCase() === 'a') setAbLoopPoint('A');
        else if (String(cmd.value).toLowerCase() === 'b') setAbLoopPoint('B');
        else if (String(cmd.value).toLowerCase() === 'clear') clearAbLoop();
        else cycleAbLoop();
        break;
      case 'step':
        stepFrame(typeof cmd.delta === 'number' ? cmd.delta : 1);
        break;
      case 'openFile':
        if (cmd.resolved) {
          ingestOpenedBundle({ items: [cmd.resolved.item], folder: cmd.resolved.folder }, true, { append: false });
          if (typeof cmd.seek === 'number' && cmd.seek >= 0) {
            const targetSeek = cmd.seek;
            const tryOpenSeek = (attempts = 0) => {
              if (getDuration() > 0 || state.streamDuration > 0) {
                seekToSeconds(targetSeek, true);
                showToast(`AI Bridge: Seek → ${formatTime(targetSeek)}`);
              } else if (attempts < 20) {
                setTimeout(() => tryOpenSeek(attempts + 1), 200);
              }
            };
            setTimeout(tryOpenSeek, 250);
          }
          showToast(`AI Bridge: Opened ${cmd.resolved.item.name}`);
        }
        break;
      case 'enqueue':
        if (cmd.resolvedItems?.length) {
          appendItemsToQueue(cmd.resolvedItems, { playFirstIfIdle: true, toast: true });
        }
        break;
      case 'openFolder':
        if (cmd.resolvedFolder) {
          ingestOpenedBundle({ items: cmd.resolvedFolder.items, folder: cmd.resolvedFolder }, true, { append: false });
          showToast(`AI Bridge: Loaded folder ${cmd.resolvedFolder.folderName}`);
        }
        break;
      case 'restoreSession': {
        const queueToRestore = cmd.resolvedItems || state.savedLastQueue;
        if (Array.isArray(queueToRestore) && queueToRestore.length > 0) {
          state.queue = queueToRestore.slice();
          state.queueIndex = -1;
          renderRightDrawer();
        }

        const itemToRestore = cmd.resolved?.item || state.savedLastItem || (state.history && state.history[0]) || (state.queue && state.queue[0]);
        const targetPos = typeof cmd.seek === 'number' ? cmd.seek : (state.savedLastPosition || 0);
        const targetSpeed = typeof cmd.speed === 'number' ? cmd.speed : state.speed;

        if (typeof targetSpeed === 'number' && targetSpeed > 0 && targetSpeed !== state.speed) {
          setSpeed(targetSpeed, true);
        }

        if (itemToRestore) {
          const folder = cmd.resolved?.folder || state.savedLastFolder;
          ingestOpenedBundle({ items: [itemToRestore], folder }, true, { append: false });
          if (targetPos > 0) {
            const tryRestoreSeek = (attempts = 0) => {
              if (getDuration() > 0 || state.streamDuration > 0) {
                seekToSeconds(targetPos, true);
                showToast(`AI Bridge: Session Restored at ${formatTime(targetPos)}`);
              } else if (attempts < 20) {
                setTimeout(() => tryRestoreSeek(attempts + 1), 200);
              }
            };
            setTimeout(tryRestoreSeek, 300);
          } else {
            showToast('AI Bridge: Session Restored');
          }
        }
        break;
      }
      case 'setSubtitleTrack': {
        if (cmd.value === 'off' || cmd.enabled === false) {
          state.subEnabled = false;
          state.userExplicitSubState = false;
          clearSubtitles();
          syncPopoverButtonsActive();
          showToast('AI Bridge: Subtitles Off');
        } else if (cmd.filePath && api.readSubtitle) {
          api.readSubtitle(cmd.filePath).then((subData) => {
            if (subData) {
              state.subEnabled = true;
              loadSubtitleData(subData, true, true);
            }
          }).catch(() => {});
        } else if (cmd.value === 'toggle') {
          state.subEnabled = !state.subEnabled;
          state.userExplicitSubState = state.subEnabled;
          renderSubtitleBlocksOnSeekbar();
          updateActiveSubtitleCue();
          syncPopoverButtonsActive();
          showToast(state.subEnabled ? 'AI Bridge: Subtitles Enabled' : 'AI Bridge: Subtitles Disabled');
        }
        break;
      }
      case 'setAudioTrack': {
        if (cmd.value !== undefined) {
          const v = String(cmd.value).toLowerCase();
          const tracks = getAudioTracksList();
          const matchIdx = tracks.findIndex(t => t.name.toLowerCase().includes(v) || (t.lang && t.lang.toLowerCase().includes(v)));
          if (matchIdx >= 0) setAudioTrack(matchIdx, true, true);
          else cycleAudioTrack();
        } else if (typeof cmd.index === 'number') {
          setAudioTrack(cmd.index, true, true);
        } else {
          cycleAudioTrack();
        }
        break;
      }
    }
    pushPlayerStatus();
  }

  async function togglePictureInPicture() {
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (getCurrentItem() && !getCurrentItem().isAudio && el.video.readyState >= 1) {
        await el.video.requestPictureInPicture();
      } else {
        const target = !state.alwaysOnTop;
        state.alwaysOnTop = target;
        syncSwitchesUI();
        const pinned = api.setAlwaysOnTop ? await api.setAlwaysOnTop(target) : await api.toggleAlwaysOnTop();
        state.alwaysOnTop = pinned;
        syncSwitchesUI();
        savePreferences();
        showToast(pinned ? 'Pinned Always on Top' : 'Unpinned Always on Top');
      }
    } catch {
      const target = !state.alwaysOnTop;
      state.alwaysOnTop = target;
      syncSwitchesUI();
      const pinned = api.setAlwaysOnTop ? await api.setAlwaysOnTop(target) : await api.toggleAlwaysOnTop();
      state.alwaysOnTop = pinned;
      syncSwitchesUI();
      savePreferences();
    }
  }

  // ==================== INITIALIZATION & EVENT WIRING ====================
  async function init() {
    initMediaSessionActionHandlers();

    // 1. Inject custom crisp SVGs
    el.btnCone.innerHTML = ICONS.cone;
    el.btnMenu.innerHTML = ICONS.dots;
    el.btnSidebar.innerHTML = ICONS.sidebar;
    el.iconFolderCrumb.innerHTML = ICONS.folderPlay;
    if (el.iconHeaderStream) el.iconHeaderStream.innerHTML = ICONS.stream;
    el.btnPip.innerHTML = ICONS.pip;
    el.btnMinimize.innerHTML = ICONS.minimize;
    el.btnMaximize.innerHTML = ICONS.maximize;
    el.btnFullscreen.innerHTML = ICONS.fullscreen;
    el.btnClose.innerHTML = ICONS.close;
    el.libSearchIcon.innerHTML = ICONS.search;
    if (el.libFolderHeaderIcon) el.libFolderHeaderIcon.innerHTML = ICONS.folderPlay || '';
    el.emptyCone.innerHTML = ICONS.cone;
    if (el.shortcutBannerIcon) el.shortcutBannerIcon.innerHTML = ICONS.cone;
    if (el.resumePromptIcon) el.resumePromptIcon.innerHTML = ICONS.play;
    if (el.queuePromptIcon) el.queuePromptIcon.innerHTML = ICONS.queue;

    el.btnPrev.innerHTML = ICONS.prev;
    el.btnPlay.innerHTML = ICONS.play;
    el.btnNext.innerHTML = ICONS.next;
    el.btnMute.innerHTML = ICONS.speaker;
    el.btnAudioPop.innerHTML = ICONS.audioWave;
    el.btnSubPop.innerHTML = ICONS.subtitles;
    el.btnGearPop.innerHTML = ICONS.gearPlay;
    el.btnQueueDrawer.innerHTML = ICONS.queue;
    el.btnCloseSettings.innerHTML = ICONS.close;

    if (el.btnBottomStepBack) el.btnBottomStepBack.innerHTML = ICONS.stepBack;
    if (el.btnBottomStepFwd) el.btnBottomStepFwd.innerHTML = ICONS.stepFwd;
    if (el.btnBottomShuffle) el.btnBottomShuffle.innerHTML = ICONS.shuffle;
    if (el.btnBottomRepeat) el.btnBottomRepeat.innerHTML = ICONS.repeat;
    if (el.btnBottomAb) el.btnBottomAb.innerHTML = ICONS.abLoop;
    if (el.btnBottomNight) el.btnBottomNight.innerHTML = ICONS.nightMode;
    if (el.btnBottomSnapshot) el.btnBottomSnapshot.innerHTML = ICONS.snapshot;
    if (el.previewThumbCone) el.previewThumbCone.innerHTML = ICONS.cone;
    if (el.previewThumbPaw) el.previewThumbPaw.innerHTML = ICONS.catPaw;

    if (el.streamIconBadge) el.streamIconBadge.innerHTML = ICONS.stream || '';
    if (el.btnStreamPlayIcon) el.btnStreamPlayIcon.innerHTML = ICONS.play || '';

    // 2. Build 9 Accent Swatches in Settings Modal
    Object.entries(ACCENT_PRESETS).forEach(([key, preset]) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'swatch-btn';
      btn.dataset.accent = key;
      btn.style.background = preset.hex;
      btn.title = preset.label;
      btn.addEventListener('click', () => applyAccent(key, true));
      el.accentSwatches.appendChild(btn);
    });

    // 3. Load saved preferences & apply initial UI
    loadPreferences();
    setSpeed(1.0, false);
    applyThemeMode(state.themeMode, false);
    applyAccent(state.accentKey === 'custom' ? state.customAccentHex : state.accentKey, false);
    applyVolumeToEngine();
    applyVideoAppearance();
    syncSwitchesUI();
    syncRepeatUI();
    syncNightModeUI();
    syncBottomBarIconsUI(false);
    syncSpeedChipsUI(false);
    applySeekbarThumbStyle(state.seekbarThumbStyle, false);
    updateBottomSpeedBadge();
    applySubtitleAppearance(false);
    syncHistoryBadge();
    setSidebarTab('library');
    if (el.selVisualizerStyle) el.selVisualizerStyle.value = state.visualizerStyle;
    if (el.rngGhostOpacity) {
      el.rngGhostOpacity.value = String(state.ghostOpacity);
      if (el.lblGhostOpacity) el.lblGhostOpacity.textContent = `${state.ghostOpacity}%`;
    }
    if (state.alwaysOnTop && api.setAlwaysOnTop) {
      await api.setAlwaysOnTop(true).catch(() => {});
    }

    const initWs = await api.getWindowState();
    if (initWs) {
      state.isMaximized = Boolean(initWs.maximized);
      state.isFullscreen = Boolean(initWs.fullscreen);
      if (typeof initWs.alwaysOnTop === 'boolean') {
        state.alwaysOnTop = initWs.alwaysOnTop;
      }
      state.aiPort = initWs.aiPort || 4500;
      if (typeof initWs.mediaToken === 'string') state.mediaToken = initWs.mediaToken;
      state.hasFfmpeg = Boolean(initWs.hasFfmpeg);
      updateChromeSolidity();
    }

    // 4. Populate Customizable Shortcuts in Left Sidebar
    const defaultQuickFolders = await api.getQuickFolders();
    if (!Array.isArray(state.sidebarShortcuts)) {
      state.sidebarShortcuts = defaultQuickFolders.map((q) => ({ label: q.label, path: q.path }));
    }
    renderSidebarShortcuts();

    el.btnPinShortcut.addEventListener('click', async () => {
      const curFolder = state.libraryFolder;
      const alreadyPinned = curFolder && state.sidebarShortcuts.some(
        (s) => s.path.toLowerCase() === curFolder.folderPath.toLowerCase()
      );

      let targetFolder = null;
      if (curFolder && !alreadyPinned) {
        targetFolder = curFolder;
      } else {
        state.dialogOpen = true;
        syncSidebarAutoCollapse();
        try {
          targetFolder = await api.openFolder();
        } finally {
          state.dialogOpen = false;
          syncSidebarAutoCollapse();
        }
      }
      if (!targetFolder || !targetFolder.folderPath) return;

      const exists = state.sidebarShortcuts.some(
        (s) => s.path.toLowerCase() === targetFolder.folderPath.toLowerCase()
      );
      if (exists) {
        showToast(`"${targetFolder.folderName}" is already pinned`);
        return;
      }

      state.sidebarShortcuts.push({
        label: targetFolder.folderName || targetFolder.folderPath,
        path: targetFolder.folderPath
      });
      state.libraryFolder = targetFolder;
      if (el.libFolderHeader) el.libFolderHeader.style.display = 'flex';
      el.libFolderLabel.textContent = targetFolder.folderName || 'Folder';
      el.libFolderLabel.title = targetFolder.folderPath || '';
      savePreferences();
      renderSidebarShortcuts();
      renderLibraryList({ scrollToTop: true, force: true });
      showToast(`Pinned shortcut: ${targetFolder.folderName}`);
    });

    el.btnResetShortcuts.addEventListener('click', () => {
      state.sidebarShortcuts = defaultQuickFolders.map((q) => ({ label: q.label, path: q.path }));
      savePreferences();
      renderSidebarShortcuts();
      showToast('Sidebar shortcuts reset to default');
    });

    // Open external links safely via shell.openExternal
    document.addEventListener('click', (e) => {
      const link = e.target.closest('a[target="_blank"]');
      if (link && link.href) {
        e.preventDefault();
        api.openExternal(link.href);
      }
    });

    // 5. Window controls & IPC listeners
    el.btnMinimize.addEventListener('click', () => api.minimize());
    el.btnMaximize.addEventListener('click', () => api.maximize());
    el.btnFullscreen.addEventListener('click', () => api.toggleFullscreen());
    el.btnClose.addEventListener('click', () => api.close());
    el.btnPip.addEventListener('click', togglePictureInPicture);
    if (el.topBar) {
      el.topBar.addEventListener('dblclick', (e) => {
        if (e.target.closest('button, .icon-btn, .folder-crumb-btn')) return;
        api.maximize();
      });

      // Drag-from-fullscreen handler
      let fsDragActive = false;
      let fsDragStart = null;
      let fsDragOffset = { x: 0, y: 0 };
      let dragMoveRaf = null;
      let pendingDragMove = null;

      el.topBar.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        if (e.target.closest('button, .icon-btn, .folder-crumb-btn')) return;

        if (state.isFullscreen) {
          fsDragStart = {
            screenX: e.screenX,
            screenY: e.screenY,
            ratioX: e.clientX / Math.max(1, window.innerWidth)
          };
          fsDragActive = false;
        }
      });

      window.addEventListener('pointermove', async (e) => {
        if (!fsDragStart) return;
        if (e.buttons === 0) {
          if (dragMoveRaf) {
            cancelAnimationFrame(dragMoveRaf);
            dragMoveRaf = null;
          }
          pendingDragMove = null;
          fsDragStart = null;
          fsDragActive = false;
          return;
        }

        if (!fsDragActive) {
          const dist = Math.hypot(e.screenX - fsDragStart.screenX, e.screenY - fsDragStart.screenY);
          if (dist >= 6) {
            fsDragActive = true;
            try {
              const res = await api.exitFullscreenToDrag({
                screenX: e.screenX,
                screenY: e.screenY,
                ratioX: fsDragStart.ratioX
              });
              if (res) {
                fsDragOffset = {
                  x: e.screenX - res.x,
                  y: e.screenY - res.y
                };
              }
            } catch (err) {
              console.error('Failed to exit fullscreen to drag:', err);
            }
          }
        } else {
          pendingDragMove = {
            x: e.screenX - fsDragOffset.x,
            y: e.screenY - fsDragOffset.y
          };
          if (!dragMoveRaf) {
            dragMoveRaf = requestAnimationFrame(() => {
              if (pendingDragMove) {
                api.dragMove(pendingDragMove);
              }
              dragMoveRaf = null;
            });
          }
        }
      });

      window.addEventListener('pointerup', (e) => {
        if (dragMoveRaf) {
          cancelAnimationFrame(dragMoveRaf);
          dragMoveRaf = null;
        }
        pendingDragMove = null;
        if (fsDragActive) {
          if (e.screenY <= 4) {
            api.maximize();
          }
        }
        fsDragStart = null;
        fsDragActive = false;
      });

      window.addEventListener('pointercancel', (e) => {
        if (dragMoveRaf) {
          cancelAnimationFrame(dragMoveRaf);
          dragMoveRaf = null;
        }
        pendingDragMove = null;
        if (e.buttons === 0) {
          fsDragStart = null;
          fsDragActive = false;
        }
      });
    }

    function handleWindowMinimized() {
      const isPip = Boolean(document.pictureInPictureElement);
      if (state.autoPauseOnMinimize && !isPip) {
        if (state.playing || !el.video.paused) {
          state.wasPlayingBeforeMinimize = true;
          isAutoPausingForMinimize = true;
          pauseMedia();
          isAutoPausingForMinimize = false;
          showToast('Auto-Paused (Window Minimized)');
        }
      }
    }

    function handleWindowRestored() {
      if (state.bossKeySuppressedResume) {
        state.bossKeySuppressedResume = false;
        state.wasPlayingBeforeMinimize = false;
        return;
      }
      if (state.autoPauseOnMinimize && state.wasPlayingBeforeMinimize && !document.pictureInPictureElement) {
        state.wasPlayingBeforeMinimize = false;
        if (el.video.paused) {
          playMedia();
          showToast('Resumed Playback');
        }
      }
    }

    if (api.onWindowMinimize) {
      api.onWindowMinimize(handleWindowMinimized);
    }
    if (api.onWindowRestore) {
      api.onWindowRestore(handleWindowRestored);
    }

    api.onWindowState((ws) => {
      state.isMaximized = ws.maximized;
      state.isFullscreen = ws.fullscreen;
      state.alwaysOnTop = ws.alwaysOnTop;
      if (typeof ws.minimized === 'boolean') {
        const wasMin = Boolean(state.isMinimized);
        state.isMinimized = ws.minimized;
        if (!wasMin && state.isMinimized) {
          handleWindowMinimized();
        } else if (wasMin && !state.isMinimized) {
          handleWindowRestored();
        }
      }
      if (typeof ws.hasFfmpeg === 'boolean') state.hasFfmpeg = ws.hasFfmpeg;
      if (typeof ws.mediaToken === 'string' && ws.mediaToken) state.mediaToken = ws.mediaToken;
      if (ws.aiPort && ws.aiPort !== state.aiPort) {
        state.aiPort = ws.aiPort;
        el.aiEndpointBox.textContent =
          `Endpoint: http://127.0.0.1:${ws.aiPort}\n` +
          `Status:   GET  http://127.0.0.1:${ws.aiPort}/api/status\n` +
          `Control:  POST http://127.0.0.1:${ws.aiPort}/api/control`;
        el.aiSampleCmd.textContent =
          `Invoke-RestMethod -Method Post -Uri http://127.0.0.1:${ws.aiPort}/api/control -ContentType 'application/json' -Body '{"action":"setAccent","value":"cyan"}'`;
      }
      el.btnPip.classList.toggle('active', Boolean(document.pictureInPictureElement) || state.alwaysOnTop);
      state.hoveringTopBar = false;
      syncSwitchesUI();
      updateChromeSolidity();
      applyVideoAppearance();
      resetFullscreenIdle();
    });

    api.onPipExitRequested(() => {
      if (document.pictureInPictureElement) {
        document.exitPictureInPicture().catch(() => {});
      }
    });

    let hasLoadedMediaOnStartup = false;

    api.onInitialMedia((data) => {
      if (data?.item) {
        hasLoadedMediaOnStartup = true;
        ingestOpenedBundle({ items: [data.item], folder: data.folder }, true);
      }
    });

    if (api.getInitialMedia) {
      api.getInitialMedia().then((data) => {
        const currentPath = state.currentItem?.filePath || state.currentItem?.path;
        const incomingPath = data?.item?.filePath || data?.item?.path;
        if (data?.item && (!state.currentItem || currentPath !== incomingPath)) {
          hasLoadedMediaOnStartup = true;
          ingestOpenedBundle({ items: [data.item], folder: data.folder }, true);
        } else if (!hasLoadedMediaOnStartup && !state.currentItem && state.resumeLastVideo && state.savedLastItem && state.savedLastFolder) {
          // Reopen last session if enabled in Settings (will prompt to continue where left off)
          const targetFolder = state.savedLastFolder;
          if (targetFolder && targetFolder.folderPath && (!Array.isArray(targetFolder.items) || targetFolder.items.length === 0) && api && api.scanFolder) {
            api.scanFolder(targetFolder.folderPath).then((scanned) => {
              if (scanned) {
                state.savedLastFolder = scanned;
              }
              if (!hasLoadedMediaOnStartup && !state.currentItem) {
                ingestOpenedBundle({ items: [state.savedLastItem], folder: state.savedLastFolder }, false);
              }
            }).catch(() => {
              if (!hasLoadedMediaOnStartup && !state.currentItem) {
                ingestOpenedBundle({ items: [state.savedLastItem], folder: state.savedLastFolder }, false);
              }
            });
          } else {
            ingestOpenedBundle({ items: [state.savedLastItem], folder: state.savedLastFolder }, false);
          }
        }
      }).catch(() => {});
    }

    window.addEventListener('beforeunload', () => {
      state.speed = 1.0;
      savePreferences();
      destroyActiveHls();
      if (api && api.stopStream) {
        api.stopStream().catch(() => {});
      }
      if (visualizerRaf) {
        cancelAnimationFrame(visualizerRaf);
        visualizerRaf = null;
      }
      if (fsIdleTimer) {
        clearTimeout(fsIdleTimer);
        fsIdleTimer = null;
      }
      if (streamSeekDebounceTimer) {
        clearTimeout(streamSeekDebounceTimer);
        streamSeekDebounceTimer = null;
      }
      if (deltaSeekDebounceTimer) {
        clearTimeout(deltaSeekDebounceTimer);
        deltaSeekDebounceTimer = null;
      }
      if (resumePromptTimer) {
        clearTimeout(resumePromptTimer);
        resumePromptTimer = null;
      }
      if (queuePromptTimer) {
        clearTimeout(queuePromptTimer);
        queuePromptTimer = null;
      }
      if (hold2xState.timer) {
        clearTimeout(hold2xState.timer);
        hold2xState.timer = null;
      }
    });

    if (api && api.onAiCommand) {
      api.onAiCommand(handleAiCommand);
    }

    // 6. Top bar, sidebar & bottom bar hover tracking
    el.topBar.addEventListener('mouseenter', () => {
      state.hoveringTopBar = true;
      updateChromeSolidity();
      resetFullscreenIdle();
    });
    el.topBar.addEventListener('mouseleave', () => {
      state.hoveringTopBar = false;
      updateChromeSolidity();
      resetFullscreenIdle();
    });
    el.bottomBar.addEventListener('mouseenter', () => {
      state.hoveringBottomBar = true;
      resetFullscreenIdle();
    });
    el.bottomBar.addEventListener('mouseleave', () => {
      state.hoveringBottomBar = false;
      resetFullscreenIdle();
    });

    el.librarySidebar.addEventListener('mouseenter', () => {
      state.hoveringLeftSidebar = true;
      syncSidebarAutoCollapse();
      resetFullscreenIdle();
    });
    el.librarySidebar.addEventListener('mouseleave', () => {
      state.hoveringLeftSidebar = false;
      syncSidebarAutoCollapse();
      resetFullscreenIdle();
    });
    el.librarySidebar.addEventListener('transitionend', (e) => {
      if (e.propertyName === 'margin-left') applyVideoAppearance();
    });

    el.rightDrawer.addEventListener('mouseenter', () => {
      state.hoveringRightDrawer = true;
      syncSidebarAutoCollapse();
      resetFullscreenIdle();
    });
    el.rightDrawer.addEventListener('mouseleave', () => {
      state.hoveringRightDrawer = false;
      syncSidebarAutoCollapse();
      resetFullscreenIdle();
    });
    el.rightDrawer.addEventListener('transitionend', (e) => {
      if (e.propertyName === 'margin-right') applyVideoAppearance();
    });

    el.bottomPopover.addEventListener('mouseenter', () => {
      state.hoveringBottomPopover = true;
      syncSidebarAutoCollapse();
      resetFullscreenIdle();
    });
    el.bottomPopover.addEventListener('mouseleave', () => {
      state.hoveringBottomPopover = false;
      syncSidebarAutoCollapse();
      resetFullscreenIdle();
    });
    el.bottomPopover.addEventListener('pointerdown', (e) => {
      state.interactingBottomPopover = true;
      if (e.target.closest('select')) {
        state.bottomPopoverSelectOpen = true;
      }
      syncSidebarAutoCollapse();
      resetFullscreenIdle();
    });
    ['input', 'change', 'click', 'keydown', 'wheel'].forEach((evName) => {
      el.bottomPopover.addEventListener(
        evName,
        (e) => {
          if (evName === 'change' && e.target.closest('select')) {
            state.bottomPopoverSelectOpen = false;
          }
          syncSidebarAutoCollapse();
          resetFullscreenIdle();
        },
        { passive: true }
      );
    });
    [el.selVideoFit, el.selEqPreset].forEach((sel) => {
      sel.addEventListener('blur', () => {
        if (state.bottomPopoverSelectOpen) {
          state.bottomPopoverSelectOpen = false;
          syncSidebarAutoCollapse();
        }
      });
    });
    const endPopoverPointerInteraction = () => {
      if (state.interactingBottomPopover) {
        state.interactingBottomPopover = false;
        syncSidebarAutoCollapse();
      }
    };
    window.addEventListener('pointerup', endPopoverPointerInteraction);
    window.addEventListener('pointercancel', endPopoverPointerInteraction);

    el.btnCone.addEventListener('click', () => toggleSettingsModal());
    el.btnMenu.addEventListener('click', (e) => {
      e.stopPropagation();
      closeBottomPopover();
      el.headerMenu.classList.toggle('open');
      updateChromeSolidity();
    });

    el.btnSidebar.addEventListener('click', () => {
      const collapsed = el.librarySidebar.classList.toggle('collapsed');
      el.btnSidebar.classList.toggle('active', !collapsed);
      state.leftOpenedByEdge = false;
      if (collapsed) {
        state.leftEdgeCooldownUntil = Date.now() + 450;
      } else {
        if (state.sidebarTab === 'details') {
          renderVideoDetailsView();
        } else if (state.libraryDirty || (el.libList && !el.libList.children.length)) {
          renderLibraryList();
        }
      }
      updateChromeSolidity();
    });

    el.btnFolderCrumb.addEventListener('click', async () => {
      const targetFolder =
        (el.btnFolderCrumb.dataset && el.btnFolderCrumb.dataset.folderPath) ||
        state.libraryFolder?.folderPath ||
        state.currentItem?.folderPath ||
        '';
      if (targetFolder && api && api.openFolderInExplorer) {
        const opened = await api.openFolderInExplorer(targetFolder);
        if (!opened) {
          showToast('Could not open folder in Explorer');
        }
      } else {
        openFolderDialog();
      }
    });

    if (el.btnHeaderStream) {
      el.btnHeaderStream.addEventListener('click', () => {
        openSettingsTab('stream');
        if (el.streamUrlInput) {
          setTimeout(() => el.streamUrlInput.focus(), 100);
        }
      });
    }

    el.menuOpenFile.addEventListener('click', () => {
      el.headerMenu.classList.remove('open');
      updateChromeSolidity();
      openFileDialog(false);
    });
    el.menuOpenMulti.addEventListener('click', () => {
      el.headerMenu.classList.remove('open');
      updateChromeSolidity();
      enqueueFilesDialog();
    });
    el.menuOpenFolder.addEventListener('click', () => {
      el.headerMenu.classList.remove('open');
      updateChromeSolidity();
      openFolderDialog();
    });
    el.menuOpenSub.addEventListener('click', () => {
      el.headerMenu.classList.remove('open');
      updateChromeSolidity();
      openSubtitleDialog();
    });
    if (el.menuCycleAudio) {
      el.menuCycleAudio.addEventListener('click', () => {
        el.headerMenu.classList.remove('open');
        updateChromeSolidity();
        cycleAudioTrack();
      });
    }
    el.menuSnapshot.addEventListener('click', () => {
      el.headerMenu.classList.remove('open');
      updateChromeSolidity();
      captureSnapshot();
    });
    if (el.menuCycleAspect) {
      el.menuCycleAspect.addEventListener('click', () => {
        el.headerMenu.classList.remove('open');
        updateChromeSolidity();
        cycleAspectRatio();
      });
    }
    el.menuReveal.addEventListener('click', () => {
      el.headerMenu.classList.remove('open');
      updateChromeSolidity();
      const cur = getCurrentItem();
      if (cur) api.revealInExplorer(cur.filePath);
      else showToast('No media file currently open');
    });
    el.menuAlwaysTop.addEventListener('click', async () => {
      el.headerMenu.classList.remove('open');
      updateChromeSolidity();
      const target = !state.alwaysOnTop;
      state.alwaysOnTop = target;
      syncSwitchesUI();
      const confirmed = api.setAlwaysOnTop ? await api.setAlwaysOnTop(target) : await api.toggleAlwaysOnTop();
      state.alwaysOnTop = confirmed;
      syncSwitchesUI();
      savePreferences();
      showToast(state.alwaysOnTop ? 'Always on Top: Pinned' : 'Always on Top: Unpinned');
    });
    el.menuSettings.addEventListener('click', () => toggleSettingsModal(true));

    // 7. Library Sidebar & Empty State actions
    let libSearchTimer = null;
    el.libSearchInput.addEventListener('input', () => {
      state.libraryFilter = el.libSearchInput.value;
      if (el.btnLibSearchClear) {
        el.btnLibSearchClear.style.display = el.libSearchInput.value ? 'inline-flex' : 'none';
      }
      if (libSearchTimer) clearTimeout(libSearchTimer);
      libSearchTimer = setTimeout(() => {
        libSearchTimer = null;
        renderLibraryList();
      }, 120);
    });
    if (el.btnLibSearchClear) {
      el.btnLibSearchClear.addEventListener('click', () => {
        state.libraryFilter = '';
        el.libSearchInput.value = '';
        el.btnLibSearchClear.style.display = 'none';
        el.libSearchInput.focus();
        renderLibraryList();
      });
    }
    el.libSearchInput.addEventListener('focus', syncSidebarAutoCollapse);
    el.libSearchInput.addEventListener('blur', syncSidebarAutoCollapse);
    el.btnLibOpenFolder.addEventListener('click', () => openFolderDialog({ browseOnly: true }));
    el.btnLibOpenFiles.addEventListener('click', enqueueFilesDialog);
    el.btnEmptyOpenFile.addEventListener('click', () => openFileDialog(false));
    el.btnEmptyOpenFolder.addEventListener('click', () => openFolderDialog());

    // 8. Right Queue & Bookmarks Drawer
    el.btnQueueDrawer.addEventListener('click', () => {
      const collapsed = el.rightDrawer.classList.toggle('collapsed');
      el.btnQueueDrawer.classList.toggle('active', !collapsed);
      state.rightOpenedByEdge = false;
      if (collapsed) {
        state.rightEdgeCooldownUntil = Date.now() + 450;
      } else if (state.rightDrawerDirty) {
        renderRightDrawer();
      }
      updateChromeSolidity();
    });
    document.querySelectorAll('[data-drawer-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.drawerTab = btn.dataset.drawerTab;
        renderRightDrawer();
      });
    });
    document.querySelectorAll('[data-sidebar-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        setSidebarTab(btn.dataset.sidebarTab);
      });
    });
    el.btnDrawerAdd.addEventListener('click', enqueueFilesDialog);
    el.btnDrawerBookmark.addEventListener('click', addBookmark);
    el.btnDrawerClear.addEventListener('click', async () => {
      if (state.drawerTab === 'queue') {
        state.queue = [];
        state.queueIndex = -1;
        state.queuedNextIndex = -1;
        state.watchedQueuePaths = [];
        state.savedLastQueue = null;
        state.savedLastQueueWatched = [];
        savePreferences();
        if (state.playbackSource === 'queue') {
          await resetPlayerToIdle();
        }
        renderRightDrawer();
        showToast('Cleared queue');
      } else if (state.drawerTab === 'bookmarks') {
        state.bookmarks = [];
        showToast('Cleared bookmarks');
      } else if (state.drawerTab === 'history') {
        state.history = [];
        syncHistoryBadge();
        showToast('Cleared recent playback history');
      }
      renderLibraryList();
      renderRightDrawer();
      pushPlayerStatus();
      savePreferences();
    });

    // 9. Transport, Video Events, Popup Mini Player & Automatic Codec Fallback
    el.btnPlay.addEventListener('click', togglePlay);
    el.btnPrev.addEventListener('click', playPrev);
    el.btnNext.addEventListener('click', playNext);
    if (el.btnBottomStepBack) el.btnBottomStepBack.addEventListener('click', () => stepFrame(-1));
    if (el.btnBottomStepFwd) el.btnBottomStepFwd.addEventListener('click', () => stepFrame(1));
    if (el.btnBottomShuffle) el.btnBottomShuffle.addEventListener('click', () => toggleShuffle());
    if (el.btnBottomRepeat) el.btnBottomRepeat.addEventListener('click', () => cycleRepeatMode());
    if (el.btnBottomAb) el.btnBottomAb.addEventListener('click', () => cycleAbLoop());
    if (el.btnBottomNight) el.btnBottomNight.addEventListener('click', () => toggleNightMode());
    if (el.btnBottomSnapshot) el.btnBottomSnapshot.addEventListener('click', () => copySnapshotToClipboard());
    if (el.bottomSpeedBadge) {
      el.bottomSpeedBadge.addEventListener('click', () => {
        setSpeed(1.0, true);
      });
    }
    el.timeTotal.addEventListener('click', () => {
      state.showRemainingTime = !state.showRemainingTime;
      updateTimelineUI();
      savePreferences();
    });

    el.video.addEventListener('play', () => {
      updateTransportUI();
      syncSidebarAutoCollapse();
      resetFullscreenIdle();
      pushPlayerStatus();
    });
    el.video.addEventListener('pause', () => {
      state.lastPauseAt = Date.now();
      updateTransportUI();
      syncSidebarAutoCollapse();
      resetFullscreenIdle();
      pushPlayerStatus();
    });
    el.video.addEventListener('loadedmetadata', () => {
      applyVideoAppearance();
      updateTimelineUI();
      renderSubtitleBlocksOnSeekbar();
      syncAudioTracksDropdown();
      applyLanguagePreferencesOnLoad();
      if (state.sidebarTab === 'details') {
        renderVideoDetailsView();
      }
      if (!state.currentSegments || state.currentSegments.length === 0 || (state.currentChapters && state.currentChapters.length > 0)) {
        state.currentSegments = classifySegments(state.currentChapters || [], getDuration(), getCurrentItem());
        renderChapterMarkersOnSeekbar();
      }
      pushPlayerStatus();
    });
    el.video.addEventListener('timeupdate', updateTimelineUI);

    // Popup Mini Player (PiP): enlarge slightly & auto-minimize main app on open, restore on return
    el.video.addEventListener('enterpictureinpicture', () => {
      el.btnPip.classList.add('active');
      const vw = el.video.videoWidth || 16;
      const vh = el.video.videoHeight || 9;
      const aspect = vh > 0 ? vw / vh : 16 / 9;
      api.enterPip({ aspect });
    });

    el.video.addEventListener('leavepictureinpicture', () => {
      el.btnPip.classList.toggle('active', state.alwaysOnTop);
      const closedViaX = el.video.paused && Date.now() - state.lastPauseAt < 180;
      api.leavePip({ restore: !closedViaX });
    });

    // MediaSession integration for Popup Mini Player & hardware media keys
    if ('mediaSession' in navigator) {
      try {
        navigator.mediaSession.setActionHandler('play', () => playMedia());
        navigator.mediaSession.setActionHandler('pause', () => pauseMedia());
        navigator.mediaSession.setActionHandler('previoustrack', () => playPrev());
        navigator.mediaSession.setActionHandler('nexttrack', () => playNext());
        navigator.mediaSession.setActionHandler('seekbackward', () => seekByDelta(-10));
        navigator.mediaSession.setActionHandler('seekforward', () => seekByDelta(10));
        navigator.mediaSession.setActionHandler('seekto', (details) => {
          if (typeof details?.seekTime === 'number') {
            seekToSeconds(details.seekTime, !el.video.paused);
          }
        });
      } catch {}
    }

    // Zero-CPU idle sleep wiring for audio visualizers
    el.video.addEventListener('play', checkResumeVisualizer);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        checkResumeVisualizer();
      } else if (visualizerRaf) {
        cancelAnimationFrame(visualizerRaf);
        visualizerRaf = null;
      }
    });

    // Automatic reactive fallback if any native container/codec or Hi10P stream fails
    el.video.addEventListener('error', () => {
      if (audioEngine) audioEngine.stopVisualizer();
      hideSkipSegmentPrompt();
      if (activeHls) return;
      const item = getCurrentItem();
      if (!item || !state.hasFfmpeg) return;

      if (!state.streamMode && !state.fallbackAttempted) {
        state.fallbackAttempted = true;
        startFfmpegStreamPlayback(item, 0, true, false);
      } else if (state.streamMode && !state.streamForceTranscode) {
        // Fallback for 10-bit H.264 (Hi10P) or unusual profiles -> transcode video to yuv420p
        startFfmpegStreamPlayback(item, state.streamOffset, true, true);
      }
    });

    el.video.addEventListener('ended', () => {
      state.wasPlayingBeforeMinimize = false;
      hideSkipSegmentPrompt();
      if (audioEngine) audioEngine.stopVisualizer();
      if (state.playbackSource === 'queue' && state.currentItem && state.currentItem.filePath) {
        markQueueItemWatched(state.currentItem.filePath);
      }
      if (state.stopAfterCurrent) {
        state.stopAfterCurrent = false;
        pauseMedia();
        showToast('Playback stopped (Stop After Episode)');
        updateTransportUI();
        pushPlayerStatus();
        return;
      }
      if (state.repeatMode === 'one' || state.loop) {
        if (state.streamMode) {
          reloadStreamAt(0, true);
        } else {
          el.video.currentTime = 0;
          playMedia();
        }
        return;
      }
      if (
        state.playbackSource !== 'queue' &&
        state.queuedNextIndex >= 0 &&
        state.queuedNextIndex < state.queue.length
      ) {
        const startIdx = state.queuedNextIndex;
        state.queuedNextIndex = -1;
        loadQueueItemAtIndex(startIdx, true);
      } else if (state.playbackSource === 'queue' && state.queue.length > 0) {
        if (state.shuffle && state.queue.length > 1) {
          let nextIdx;
          do {
            nextIdx = Math.floor(Math.random() * state.queue.length);
          } while (nextIdx === state.queueIndex && state.queue.length > 1);
          loadQueueItemAtIndex(nextIdx, true);
        } else if (state.queueIndex < state.queue.length - 1) {
          loadQueueItemAtIndex(state.queueIndex + 1, true);
        } else if (state.repeatMode === 'all') {
          loadQueueItemAtIndex(0, true);
        } else {
          updateTransportUI();
          pushPlayerStatus();
        }
      } else if (state.playbackSource === 'folder' && state.folderPlaylist.length > 0) {
        if (state.shuffle && state.folderPlaylist.length > 1) {
          let nextIdx;
          do {
            nextIdx = Math.floor(Math.random() * state.folderPlaylist.length);
          } while (nextIdx === state.folderPlayIndex && state.folderPlaylist.length > 1);
          loadFolderItemAtIndex(nextIdx, true);
        } else if (state.folderPlayIndex < state.folderPlaylist.length - 1) {
          loadFolderItemAtIndex(state.folderPlayIndex + 1, true);
        } else if (state.repeatMode === 'all') {
          loadFolderItemAtIndex(0, true);
        } else {
          updateTransportUI();
          pushPlayerStatus();
        }
      } else {
        if (state.repeatMode === 'all') {
          seekToSeconds(0, true);
        } else {
          updateTransportUI();
          pushPlayerStatus();
        }
      }
    });

    // Stage click (immediately close open sidebars, Audio/Subtitles/Playback popover & menus; otherwise single-click play/pause, double-click fullscreen)
    let stageClickTimer = null;
    let suppressDblClickUntil = 0;
    let dismissedOverlayOnPointerDown = false;

    const dismissOpenStageOverlays = () => {
      const leftOpen = !el.librarySidebar.classList.contains('collapsed');
      const rightOpen = !el.rightDrawer.classList.contains('collapsed');
      const headerMenuOpen = el.headerMenu.classList.contains('open');
      const bottomPopOpen = el.bottomPopover.classList.contains('open');

      if (!leftOpen && !rightOpen && !headerMenuOpen && !bottomPopOpen) {
        return false;
      }

      if (stageClickTimer) {
        clearTimeout(stageClickTimer);
        stageClickTimer = null;
      }
      if (leftOpen) {
        clearTimeout(leftSidebarIdleTimer);
        el.librarySidebar.classList.add('collapsed');
        el.btnSidebar.classList.remove('active');
        state.leftOpenedByEdge = false;
        state.hoveringLeftSidebar = false;
        state.leftEdgeCooldownUntil = Date.now() + 450;
      }
      if (rightOpen) {
        clearTimeout(rightDrawerIdleTimer);
        el.rightDrawer.classList.add('collapsed');
        el.btnQueueDrawer.classList.remove('active');
        state.rightOpenedByEdge = false;
        state.hoveringRightDrawer = false;
        state.rightEdgeCooldownUntil = Date.now() + 450;
      }
      if (headerMenuOpen) {
        el.headerMenu.classList.remove('open');
      }
      if (bottomPopOpen) {
        closeBottomPopover();
      }
      suppressDblClickUntil = Date.now() + 550;
      updateChromeSolidity();
      applyVideoAppearance();
      resetFullscreenIdle();
      return true;
    };

    el.videoStage.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('button')) return;
      dismissedOverlayOnPointerDown = dismissOpenStageOverlays();
      if (dismissedOverlayOnPointerDown) return;
      if (e.target.closest('.empty-state, .bottom-bar, .top-bar, .bottom-popover, .queue-prompt-banner, .resume-prompt-banner, .shortcut-banner, .osd-toast, #subtitle-overlay span')) return;
      if (getCurrentItem()) {
        startHold2x('pointer');
      }
    });

    window.addEventListener('pointerup', (e) => {
      if (e.button === 0) {
        stopHold2x('pointer');
      }
    });

    window.addEventListener('pointercancel', () => {
      stopHold2x('pointer');
    });

    el.videoStage.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      if (Date.now() < hold2xState.suppressClickUntil) {
        return;
      }
      if (dismissedOverlayOnPointerDown) {
        dismissedOverlayOnPointerDown = false;
        return;
      }
      if (dismissOpenStageOverlays()) return;

      if (e.target.closest('.empty-state')) return;
      if (!getCurrentItem()) return;

      if (stageClickTimer) {
        clearTimeout(stageClickTimer);
        stageClickTimer = null;
        return;
      }
      stageClickTimer = setTimeout(() => {
        stageClickTimer = null;
        togglePlay();
      }, 200);
    });

    el.videoStage.addEventListener('dblclick', (e) => {
      if (e.target.closest('button')) return;
      if (Date.now() < suppressDblClickUntil) {
        suppressDblClickUntil = 0;
        return;
      }
      if (e.target.closest('.empty-state')) return;
      if (stageClickTimer) {
        clearTimeout(stageClickTimer);
        stageClickTimer = null;
      }
      api.toggleFullscreen();
    });

    // Mouse wheel volume on video stage & volume cone
    const onVolumeWheel = (e) => {
      e.preventDefault();
      ensureAudioGraph();
      state.muted = false;
      const step = e.deltaY < 0 ? 5 : -5;
      state.volume = Math.max(0, Math.min(200, state.volume + step));
      applyVolumeToEngine();
      savePreferences();
      showToast(`Volume: ${state.volume}%`);
      pushPlayerStatus();
    };
    el.videoStage.addEventListener('wheel', onVolumeWheel, { passive: false });
    el.volConeSlider.addEventListener('wheel', onVolumeWheel, { passive: false });

    // 10. Thick Seekbar Scrubbing & Live Hover Preview Card
    let isScrubbing = false;
    let wasPlayingBeforeScrub = false;

    const calcSeekRatio = (clientX, trackRect = null) => {
      const rect = trackRect || el.seekbarTrack.getBoundingClientRect();
      return Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    };

    const updateHoverPreview = (clientX, trackRect = null) => {
      const dur = getDuration();
      if (!Number.isFinite(dur) || dur <= 0 || !getCurrentItem()) {
        el.seekHoverCard.classList.remove('visible');
        return;
      }
      const rect = trackRect || el.seekbarTrack.getBoundingClientRect();
      const ratio = calcSeekRatio(clientX, rect);
      const hoverSec = ratio * dur;

      const cardHalf = 90;
      const localX = Math.max(cardHalf, Math.min(rect.width - cardHalf, clientX - rect.left));
      el.seekHoverCard.style.left = `${localX}px`;
      el.hoverTimeText.textContent = formatTime(hoverSec, dur >= 3600);
      el.hoverPreviewCanvas.style.display = state.showHoverThumb ? 'block' : 'none';
      el.seekHoverCard.classList.add('visible');

      if (state.showHoverThumb) {
        requestThumbAt(hoverSec);
      }
    };

    el.seekbarTrack.addEventListener('pointerdown', (e) => {
      const dur = getDuration();
      if (!getCurrentItem() || dur <= 0) return;
      isScrubbing = true;
      wasPlayingBeforeScrub = !el.video.paused;
      el.seekbarTrack.setPointerCapture(e.pointerId);

      const rect = el.seekbarTrack.getBoundingClientRect();
      const targetSec = calcSeekRatio(e.clientX, rect) * dur;
      state.scrubPreviewTime = targetSec;
      updateTimelineUI();
      updateHoverPreview(e.clientX, rect);
    });

    el.seekbarTrack.addEventListener('pointermove', (e) => {
      const rect = el.seekbarTrack.getBoundingClientRect();
      updateHoverPreview(e.clientX, rect);
      if (!isScrubbing) return;
      const dur = getDuration();
      if (dur <= 0) return;
      const targetSec = calcSeekRatio(e.clientX, rect) * dur;
      state.scrubPreviewTime = targetSec;
      updateTimelineUI();
    });

    el.seekbarTrack.addEventListener('pointerup', (e) => {
      if (!isScrubbing) return;
      isScrubbing = false;
      el.seekbarTrack.releasePointerCapture(e.pointerId);

      const dur = getDuration();
      const rect = el.seekbarTrack.getBoundingClientRect();
      const fallbackSec = dur > 0 ? calcSeekRatio(e.clientX, rect) * dur : 0;
      const finalSec = state.scrubPreviewTime !== null ? state.scrubPreviewTime : fallbackSec;
      state.scrubPreviewTime = null;
      seekToSeconds(finalSec, wasPlayingBeforeScrub);
    });

    el.seekbarTrack.addEventListener('pointerleave', () => {
      cancelThumbDebounce();
      if (!isScrubbing) el.seekHoverCard.classList.remove('visible');
    });

    // Mini subtitle sync buttons next to seekbar
    const adjustSubOffset = (deltaMs) => {
      state.subOffsetMs += deltaMs;
      renderSubtitleBlocksOnSeekbar();
      updateActiveSubtitleCue();
      showToast(`Subtitle Sync: ${state.subOffsetMs >= 0 ? '+' : ''}${state.subOffsetMs} ms`);
    };

    // 11. Horizontal Cone Volume Slider Dragging
    let isDraggingVol = false;
    const setVolFromPointer = (clientX) => {
      ensureAudioGraph();
      const rect = el.volConeSlider.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
      state.muted = false;
      state.volume = Math.round(ratio * 200);
      applyVolumeToEngine();
      showToast(`Volume: ${state.volume}%`);
    };

    el.volConeSlider.addEventListener('pointerdown', (e) => {
      isDraggingVol = true;
      el.volConeSlider.setPointerCapture(e.pointerId);
      setVolFromPointer(e.clientX);
    });
    el.volConeSlider.addEventListener('pointermove', (e) => {
      if (isDraggingVol) setVolFromPointer(e.clientX);
    });
    el.volConeSlider.addEventListener('pointerup', (e) => {
      if (isDraggingVol) {
        isDraggingVol = false;
        el.volConeSlider.releasePointerCapture(e.pointerId);
        savePreferences();
        pushPlayerStatus();
      }
    });

    el.btnMute.addEventListener('click', () => {
      state.muted = !state.muted;
      applyVolumeToEngine();
      showToast(state.muted ? 'Muted' : `Volume: ${state.volume}%`);
      pushPlayerStatus();
    });

    // 12. Bottom-Right 4-Tab Popover Controls
    el.btnAudioPop.addEventListener('click', (e) => {
      e.stopPropagation();
      openPopoverTab('audio');
    });
    el.btnSubPop.addEventListener('click', (e) => {
      e.stopPropagation();
      openPopoverTab('subtitles');
    });
    el.btnGearPop.addEventListener('click', (e) => {
      e.stopPropagation();
      openPopoverTab('playback');
    });

    document.querySelectorAll('.pop-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        const name = tab.dataset.popTab;
        document.querySelectorAll('.pop-tab').forEach((b) => b.classList.toggle('active', b === tab));
        document.querySelectorAll('.pop-panel').forEach((p) => {
          p.classList.toggle('active', p.dataset.popPanel === name);
        });
        syncPopoverButtonsActive();
        syncSidebarAutoCollapse();
      });
    });

    el.rngSpeed.addEventListener('input', () => setSpeed(Number(el.rngSpeed.value), false));
    document.querySelectorAll('.speed-chip').forEach((chip) => {
      chip.addEventListener('click', () => setSpeed(Number(chip.dataset.speed), true));
    });

    if (el.btnRepeatModeCycle) el.btnRepeatModeCycle.addEventListener('click', () => cycleRepeatMode());
    if (el.swShuffle) el.swShuffle.addEventListener('click', () => toggleShuffle());
    if (el.btnAbSetA) el.btnAbSetA.addEventListener('click', () => setAbLoopPoint('A'));
    if (el.btnAbSetB) el.btnAbSetB.addEventListener('click', () => setAbLoopPoint('B'));
    if (el.btnAbClear) el.btnAbClear.addEventListener('click', () => clearAbLoop());

    el.btnPopSnapshot.addEventListener('click', captureSnapshot);

    el.selVideoFit.addEventListener('change', () => {
      setAspectRatio(el.selVideoFit.value, false);
      showToast(`Video Fit: ${el.selVideoFit.options[el.selVideoFit.selectedIndex].text}`);
    });
    el.rngBrightness.addEventListener('input', () => {
      state.brightness = Number(el.rngBrightness.value);
      applyVideoAppearance();
    });
    el.rngBrightness.addEventListener('change', () => {
      savePreferences();
    });
    el.rngContrast.addEventListener('input', () => {
      state.contrast = Number(el.rngContrast.value);
      applyVideoAppearance();
    });
    el.rngContrast.addEventListener('change', () => {
      savePreferences();
    });
    el.rngSaturation.addEventListener('input', () => {
      state.saturation = Number(el.rngSaturation.value);
      applyVideoAppearance();
    });
    el.rngSaturation.addEventListener('change', () => {
      savePreferences();
    });
    el.btnResetVideo.addEventListener('click', () => {
      state.videoFit = 'contain';
      state.brightness = 100;
      state.contrast = 100;
      state.saturation = 100;
      el.selVideoFit.value = 'contain';
      el.rngBrightness.value = '100';
      el.rngContrast.value = '100';
      el.rngSaturation.value = '100';
      applyVideoAppearance();
      savePreferences();
      showToast('Video filters reset');
    });

    el.rngVolumePop.addEventListener('input', () => {
      ensureAudioGraph();
      state.muted = false;
      state.volume = Number(el.rngVolumePop.value);
      applyVolumeToEngine();
      savePreferences();
    });
    if (el.swNightMode) el.swNightMode.addEventListener('click', () => toggleNightMode());
    if (el.btnAudioMinus25) el.btnAudioMinus25.addEventListener('click', () => adjustAudioDelay(-25));
    if (el.btnAudioPlus25) el.btnAudioPlus25.addEventListener('click', () => adjustAudioDelay(25));
    if (el.btnAudioReset) el.btnAudioReset.addEventListener('click', () => adjustAudioDelay(0));

    if (el.selAudioTrack) {
      el.selAudioTrack.addEventListener('change', () => {
        setAudioTrack(Number(el.selAudioTrack.value), true, true);
      });
    }

    if (el.selSubTrack) {
      el.selSubTrack.addEventListener('change', async () => {
        const idx = parseInt(el.selSubTrack.value, 10);
        const subTracks = state.probedSubtitleTracks || [];
        if (idx < 0) {
          state.activeEmbeddedSubTrackIndex = -1;
          state.subEnabled = false;
          state.userExplicitSubState = false;
          syncSwitchesUI();
          if (el.subtitleOverlay) {
            el.subtitleOverlay.classList.remove('visible');
            el.subtitleOverlay.textContent = '';
          }
          if (el.lblSubTrack) el.lblSubTrack.textContent = 'Subtitles Off';
          syncSubtitleTracksDropdown();
          showToast('Subtitles Off');
        } else if (subTracks.length > 0 && subTracks[idx] && !subTracks[idx].isForced) {
          await selectEmbeddedSubtitleTrack(idx, true, true);
        } else if (state.loadedExternalSubData) {
          state.subEnabled = true;
          state.userExplicitSubState = true;
          syncSwitchesUI();
          loadSubtitleData(state.loadedExternalSubData, true, true);
        }
      });
    }

    el.selEqPreset.addEventListener('change', () => {
      ensureAudioGraph();
      state.eqPreset = el.selEqPreset.value;
      applyEqualizer();
      updateVisualizerVisibility();
      savePreferences();
      showToast(`Equalizer: ${el.selEqPreset.options[el.selEqPreset.selectedIndex].text}`);
    });
    el.swVisualizer.addEventListener('click', () => {
      ensureAudioGraph();
      state.visualizerEnabled = !state.visualizerEnabled;
      syncSwitchesUI();
      updateVisualizerVisibility();
      savePreferences();
    });

    el.swSubEnabled.addEventListener('click', async () => {
      state.subEnabled = !state.subEnabled;
      state.userExplicitSubState = state.subEnabled;
      syncSwitchesUI();
      syncPopoverButtonsActive();
      if (state.subEnabled) {
        const allSubs = state.probedSubtitleTracks || [];
        const nonForced = filterDialogueSubtitleTracks(allSubs);
        if ((!state.subCues || state.subCues.length === 0) && nonForced.length > 0) {
          const targetSubLang = state.activeSessionSubLang || (state.preferredAudioLang !== 'none' ? state.preferredAudioLang : 'en');
          let matchIdx = nonForced.findIndex((s) => matchesLanguage(s, targetSubLang));
          if (matchIdx < 0) matchIdx = nonForced.findIndex((s) => matchesLanguage(s, 'en'));
          if (matchIdx < 0) matchIdx = 0;
          const targetTrack = nonForced[matchIdx];
          const arrayIdx = allSubs.indexOf(targetTrack);
          await selectEmbeddedSubtitleTrack(arrayIdx >= 0 ? arrayIdx : 0, true, false);
        } else if (el.subtitleOverlay && state.subCues && state.subCues.length > 0) {
          el.subtitleOverlay.style.display = 'block';
        }
      } else {
        if (el.subtitleOverlay) {
          if (state.settings?.showForcedSubtitles === false || !state.forcedSubCues || state.forcedSubCues.length === 0) {
            el.subtitleOverlay.style.display = 'none';
            el.subtitleOverlay.classList.remove('visible');
            el.subtitleOverlay.textContent = '';
            lastActiveSubCue = null;
          }
        }
      }
      renderSubtitleBlocksOnSeekbar();
      updateActiveSubtitleCue();
      syncSubtitleTracksDropdown();
      savePreferences();
    });

    if (el.swForcedSubEnabled) {
      el.swForcedSubEnabled.addEventListener('click', async () => {
        const current = state.settings?.showForcedSubtitles !== false;
        const next = !current;
        if (!state.settings) state.settings = {};
        state.settings.showForcedSubtitles = next;
        syncSwitchesUI();
        savePreferences();

        if (next) {
          showToast('Insert / Forced Subtitles Enabled');
          await syncForcedSubtitlesInBackground();
        } else {
          showToast('Insert / Forced Subtitles Disabled');
          state.forcedSubCues = [];
          if (!state.subEnabled && el.subtitleOverlay) {
            el.subtitleOverlay.classList.remove('visible');
            el.subtitleOverlay.textContent = '';
            lastActiveSubCue = null;
          }
          syncSubtitleTracksDropdown();
        }
        updateActiveSubtitleCue();
      });
    }
    el.btnLoadSub.addEventListener('click', openSubtitleDialog);
    el.rngSubSize.addEventListener('input', () => {
      state.subSizePx = Number(el.rngSubSize.value);
      el.lblSubSize.textContent = `${state.subSizePx}px`;
      el.subtitleOverlay.style.fontSize = `${state.subSizePx}px`;
      savePreferences();
    });

    if (el.selSubFont) {
      el.selSubFont.addEventListener('change', () => {
        state.subFont = el.selSubFont.value;
        applySubtitleAppearance(true);
      });
    }
    if (el.selSubBg) {
      el.selSubBg.addEventListener('change', () => {
        state.subBgStyle = el.selSubBg.value;
        applySubtitleAppearance(true);
      });
    }
    if (el.subColorSwatches) {
      el.subColorSwatches.querySelectorAll('.sub-color-pill').forEach((pill) => {
        pill.addEventListener('click', () => {
          if (pill.dataset.color) {
            state.subColor = pill.dataset.color;
            applySubtitleAppearance(true);
          }
        });
      });
    }

    if (el.btnThumbCone) el.btnThumbCone.addEventListener('click', () => applySeekbarThumbStyle('cone', true));
    if (el.btnThumbPaw) el.btnThumbPaw.addEventListener('click', () => applySeekbarThumbStyle('paw', true));
    if (el.btnThumbPill) el.btnThumbPill.addEventListener('click', () => applySeekbarThumbStyle('pill', true));

    if (el.selVisualizerStyle) {
      el.selVisualizerStyle.addEventListener('change', () => {
        state.visualizerStyle = el.selVisualizerStyle.value;
        savePreferences();
      });
    }

    if (el.swGhostMode) el.swGhostMode.addEventListener('click', () => toggleGhostMode());
    if (el.rngGhostOpacity) {
      el.rngGhostOpacity.addEventListener('input', () => {
        setGhostOpacity(Number(el.rngGhostOpacity.value), false);
      });
      el.rngGhostOpacity.addEventListener('change', () => {
        setGhostOpacity(Number(el.rngGhostOpacity.value), true);
      });
    }

    const barChks = [
      { chk: el.chkBarStep, key: 'step' },
      { chk: el.chkBarShuffle, key: 'shuffle' },
      { chk: el.chkBarRepeat, key: 'repeat' },
      { chk: el.chkBarAb, key: 'ab' },
      { chk: el.chkBarNight, key: 'night' },
      { chk: el.chkBarSnapshot, key: 'snapshot' }
    ];
    barChks.forEach(({ chk, key }) => {
      if (chk) {
        chk.addEventListener('change', () => {
          state.bottomBarIcons[key] = chk.checked;
          syncBottomBarIconsUI(true);
        });
      }
    });

    if (el.btnSpeedChipsAll) {
      el.btnSpeedChipsAll.addEventListener('click', () => {
        state.speedChipsVisible = ['0.5', '0.75', '1', '1.25', '1.5', '2'];
        syncSpeedChipsUI(true);
      });
    }
    if (el.btnSpeedChipsNone) {
      el.btnSpeedChipsNone.addEventListener('click', () => {
        state.speedChipsVisible = [];
        syncSpeedChipsUI(true);
      });
    }
    document.querySelectorAll('.chk-speed-chip').forEach((chk) => {
      chk.addEventListener('change', () => {
        const checkedSpeeds = [];
        document.querySelectorAll('.chk-speed-chip').forEach((c) => {
          if (c.checked && c.dataset.speed) checkedSpeeds.push(c.dataset.speed);
        });
        state.speedChipsVisible = checkedSpeeds;
        syncSpeedChipsUI(true);
      });
    });

    el.btnOpenGlobalPrefs.addEventListener('click', () => toggleSettingsModal(true));

    // 13. Global Settings Modal Navigation & Switches
    el.btnCloseSettings.addEventListener('click', () => toggleSettingsModal(false));
    el.settingsBackdrop.addEventListener('click', (e) => {
      if (e.target === el.settingsBackdrop) toggleSettingsModal(false);
    });

    document.querySelectorAll('.settings-nav-btn').forEach((navBtn) => {
      navBtn.addEventListener('click', () => {
        const target = navBtn.dataset.settingsTab;
        document.querySelectorAll('.settings-nav-btn').forEach((b) =>
          b.classList.toggle('active', b === navBtn)
        );
        document.querySelectorAll('.settings-panel').forEach((p) => {
          p.style.display = p.dataset.settingsPanel === target ? 'flex' : 'none';
        });
        el.settingsTitle.textContent = navBtn.innerText.trim();
        if (target === 'shortcuts') {
          syncHotkeyInputsUI();
          renderHotkeysTable();
        } else if (target === 'stream') {
          if (el.streamUrlInput) setTimeout(() => el.streamUrlInput.focus(), 80);
        }
      });
    });

    if (el.btnResetAllSettings) {
      el.btnResetAllSettings.addEventListener('click', resetAllSettingsToDefault);
    }

    if (el.btnThemeDark) {
      el.btnThemeDark.addEventListener('click', () => {
        applyThemeMode('dark', true);
        showToast('Theme: Dark Mode');
      });
    }
    if (el.btnThemeLight) {
      el.btnThemeLight.addEventListener('click', () => {
        applyThemeMode('light', true);
        showToast('Theme: Light Mode');
      });
    }
    if (el.menuToggleTheme) {
      el.menuToggleTheme.addEventListener('click', () => {
        const next = state.themeMode === 'dark' ? 'light' : 'dark';
        applyThemeMode(next, true);
        el.headerMenu.classList.remove('open');
        updateChromeSolidity();
        showToast(`Theme: ${next === 'dark' ? 'Dark Mode' : 'Light Mode'}`);
      });
    }

    el.inpCustomAccent.addEventListener('input', () => {
      applyAccent(el.inpCustomAccent.value, true);
    });
    el.swHoverThumb.addEventListener('click', () => {
      state.showHoverThumb = !state.showHoverThumb;
      syncSwitchesUI();
      savePreferences();
    });
    el.swAutohideFs.addEventListener('click', () => {
      state.autoHideFs = !state.autoHideFs;
      syncSwitchesUI();
      savePreferences();
    });
    el.swAlwaysOnTop.addEventListener('click', async () => {
      const target = !state.alwaysOnTop;
      state.alwaysOnTop = target;
      syncSwitchesUI();
      const confirmed = api.setAlwaysOnTop ? await api.setAlwaysOnTop(target) : await api.toggleAlwaysOnTop();
      state.alwaysOnTop = confirmed;
      syncSwitchesUI();
      savePreferences();
      showToast(state.alwaysOnTop ? 'Always on Top: Pinned' : 'Always on Top: Disabled');
    });
    el.swAutoloadFolder.addEventListener('click', () => {
      state.autoLoadFolder = !state.autoLoadFolder;
      syncSwitchesUI();
      savePreferences();
    });
    el.swAutoloadSub.addEventListener('click', () => {
      state.autoLoadSub = !state.autoLoadSub;
      syncSwitchesUI();
      savePreferences();
    });
    if (el.swAutoplaySubtitles) {
      el.swAutoplaySubtitles.addEventListener('click', () => {
        state.autoPlaySubtitles = !state.autoPlaySubtitles;
        state.userExplicitSubState = state.autoPlaySubtitles;
        syncSwitchesUI();
        savePreferences();
        showToast(state.autoPlaySubtitles ? 'Autoplay Subtitles: ON' : 'Autoplay Subtitles: OFF');
      });
    }
    if (el.selPreferredAudioLang) {
      el.selPreferredAudioLang.addEventListener('change', () => {
        state.preferredAudioLang = el.selPreferredAudioLang.value;
        state.activeSessionAudioLang = el.selPreferredAudioLang.value;
        state.activeSessionAudioTrackName = null;
        savePreferences();
        const selectedLabel = el.selPreferredAudioLang.options[el.selPreferredAudioLang.selectedIndex]?.textContent || state.preferredAudioLang;
        showToast(`Preferred Audio: ${selectedLabel}`);
      });
    }
    if (el.swFallbackSubtitles) {
      el.swFallbackSubtitles.addEventListener('click', () => {
        state.fallbackSubtitles = !state.fallbackSubtitles;
        syncSwitchesUI();
        savePreferences();
        showToast(state.fallbackSubtitles ? 'Fallback Subtitles: Enabled' : 'Fallback Subtitles: Disabled');
        if (state.fallbackSubtitles && !state.subEnabled && state.currentItem) {
          languagePreferenceAppliedSub = false;
          applyLanguagePreferencesOnLoad(state.currentMediaProbe);
        }
      });
    }
    el.swRememberState.addEventListener('click', () => {
      state.rememberState = !state.rememberState;
      syncSwitchesUI();
      savePreferences();
    });
    if (el.swResumePlayback) {
      el.swResumePlayback.addEventListener('click', () => {
        state.resumeLastVideo = !state.resumeLastVideo;
        syncSwitchesUI();
        savePreferences();
        showToast(state.resumeLastVideo ? 'Resume on Startup: Enabled' : 'Resume on Startup: Disabled (Starts with clean Cat)');
      });
    }
    if (el.swAutoPauseMinimize) {
      el.swAutoPauseMinimize.addEventListener('click', () => {
        state.autoPauseOnMinimize = !state.autoPauseOnMinimize;
        syncSwitchesUI();
        savePreferences();
        showToast(state.autoPauseOnMinimize ? 'Auto-Pause on Minimize: Enabled' : 'Auto-Pause on Minimize: Disabled');
      });
    }


    if (el.btnSkipSegment) {
      const onSkipClick = (e) => {
        if (e) {
          e.preventDefault();
          e.stopPropagation();
        }
        triggerCurrentSegmentSkip();
      };
      el.btnSkipSegment.addEventListener('click', onSkipClick);
      el.btnSkipSegment.addEventListener('pointerdown', (e) => e.stopPropagation());
      el.btnSkipSegment.addEventListener('mousedown', (e) => e.stopPropagation());
    }

    if (el.btnUpNextPlay) {
      el.btnUpNextPlay.addEventListener('click', (e) => {
        e.stopPropagation();
        hideUpNextBanner();
        playNext();
      });
    }

    if (el.btnUpNextDismiss) {
      el.btnUpNextDismiss.addEventListener('click', (e) => {
        e.stopPropagation();
        state.upNextDismissed = true;
        hideUpNextBanner();
      });
    }

    const onSkipModeChanged = (val) => {
      state.skipMode = val;
      syncSwitchesUI();
      savePreferences();
      const labels = {
        prompt: 'Prompt to Skip',
        never: 'Always Play Full Video',
        skip_ending: 'Skip Ending & Credits',
        skip_all: 'Skip Opening, Ending & Credits'
      };
      showToast(`Skipping Mode: ${labels[val] || val}`);
      if (val === 'never') {
        hideSkipSegmentPrompt();
      } else {
        checkSegmentSkipping(getCurrentTime(), getDuration());
      }
    };

    if (el.selSkipMode) {
      el.selSkipMode.addEventListener('change', () => onSkipModeChanged(el.selSkipMode.value));
    }
    if (el.selPopSkipMode) {
      el.selPopSkipMode.addEventListener('change', () => onSkipModeChanged(el.selPopSkipMode.value));
    }
    if (el.swAniSkipEnabled) {
      el.swAniSkipEnabled.addEventListener('click', () => {
        state.aniSkipEnabled = !state.aniSkipEnabled;
        syncSwitchesUI();
        savePreferences();
        if (!state.aniSkipEnabled) {
          if (state.chaptersSource === 'aniskip') {
            state.currentChapters = [];
            state.currentSegments = [];
            state.chaptersSource = 'none';
            state.lastSkippedSegmentId = null;
            hideSkipSegmentPrompt();
            renderChapterMarkersOnSeekbar();
          }
          showToast('Online AniSkip Fallback: Disabled');
        } else {
          showToast('Online AniSkip Fallback: Enabled');
          const curItem = getCurrentItem();
          if (curItem && state.currentChapters.length === 0) {
            maybeResolveAniSkipChapters(curItem, getDuration());
          }
        }
      });
    }
    if (el.selSleepTimer) {
      el.selSleepTimer.addEventListener('change', () => {
        setSleepTimer(parseInt(el.selSleepTimer.value, 10));
      });
    }

    if (el.btnCopyAiCmd) {
      el.btnCopyAiCmd.addEventListener('click', () => {
        navigator.clipboard.writeText(el.aiSampleCmd.textContent).then(() => {
          showToast('Copied PowerShell AI Control command');
        });
      });
    }

    if (el.btnCopyFullAiPrompt) {
      el.btnCopyFullAiPrompt.addEventListener('click', () => {
        const promptText = `You can control CopyCat Media Player on this PC via its local HTTP bridge at http://127.0.0.1:4500.

IMPORTANT: Do not launch CopyCat with Start-Process directly, because background service terminals are blocked by Windows from creating interactive GUI desktop windows.

Instead, launch or open media onto my visible desktop using:
(New-Object -ComObject Shell.Application).ShellExecute("C:\\path\\to\\CopyCat media player.exe", "C:\\path\\to\\video.mp4", "", "open", 1)

Or use the global CLI command:
copycat "C:\\path\\to\\video.mp4"

Wait 2 seconds, then send playback or speed commands via HTTP:
Invoke-RestMethod -Uri "http://127.0.0.1:4500/api/control" -Method Post -ContentType "application/json" -Body '{"action":"openFile","filePath":"C:\\\\path\\\\to\\\\video.mp4"}'
Invoke-RestMethod -Uri "http://127.0.0.1:4500/api/control" -Method Post -ContentType "application/json" -Body '{"action":"speed","value":1.25}'`;
        navigator.clipboard.writeText(promptText).then(() => {
          showToast('Copied ready-to-paste AI Prompt to clipboard!');
        });
      });
    }

    if (el.btnInstallAiSkill) {
      el.btnInstallAiSkill.addEventListener('click', async () => {
        if (!api.setDefaultPlayer) return;
        showToast('Installing AI Skill & CLI command...');
        // The registration script installs the skill and the CLI command together with the associations.
        const res = await api.setDefaultPlayer();
        if (res && res.ok) {
          showToast('AI Skill "copycat-player" and CLI "copycat" installed!');
        } else {
          showToast('AI integration updated');
        }
      });
    }

    // Desktop Shortcut creation handlers
    async function triggerCreateShortcut() {
      if (!api.createDesktopShortcut) return;
      const res = await api.createDesktopShortcut();
      if (res && res.success) {
        showToast('Desktop shortcut "CopyCat media player" created!');
        if (el.shortcutBanner) el.shortcutBanner.classList.remove('visible');
      } else {
        showToast(`Shortcut error: ${res?.error || 'failed'}`);
      }
    }

    if (el.btnBannerCreateShortcut) {
      el.btnBannerCreateShortcut.addEventListener('click', triggerCreateShortcut);
    }
    if (el.btnCreateDesktopShortcut) {
      el.btnCreateDesktopShortcut.addEventListener('click', triggerCreateShortcut);
    }
    if (el.btnBannerDismissShortcut) {
      el.btnBannerDismissShortcut.addEventListener('click', () => {
        state.dismissShortcutPrompt = true;
        savePreferences();
        if (el.shortcutBanner) el.shortcutBanner.classList.remove('visible');
      });
    }

    // Resume Playback Prompt Banner handlers
    if (el.btnResumeContinue) {
      el.btnResumeContinue.addEventListener('click', () => {
        const resumePos = Math.max(0, state.savedLastPosition - 5);
        if (state.savedLastPosition > 0 && state.currentItem) {
          if (state.streamMode) {
            startFfmpegStreamPlayback(state.currentItem, resumePos, true, false);
          } else {
            el.video.currentTime = resumePos;
            playMedia();
          }
          showToast(`Resumed at ${formatTime(resumePos)}`);
        }
        state.savedLastPosition = 0;
        hideResumePrompt();
      });
    }

    // Restore Previous Queue Prompt Banner handlers
    if (el.btnRestoreQueueConfirm) {
      el.btnRestoreQueueConfirm.addEventListener('click', () => {
        if (Array.isArray(state.savedLastQueue) && state.savedLastQueue.length > 0) {
          state.queue = state.savedLastQueue.slice();
          state.watchedQueuePaths = Array.isArray(state.savedLastQueueWatched)
            ? state.savedLastQueueWatched.slice()
            : [];
          const matchIdx = state.queue.findIndex((q) => isSameMediaItem(q, state.currentItem));
          state.queueIndex = matchIdx !== -1 ? matchIdx : 0;
          state.playbackSource = 'queue';
          savePreferences();
          renderRightDrawer();
          showToast(`Restored previous queue (${state.queue.length} videos)`);
        }
        state.savedLastQueue = null;
        state.savedLastQueueWatched = [];
        hideQueuePrompt();
      });
    }

    el.seekbarTrack.addEventListener('pointerdown', hideResumePrompt);

    const btnSetDefaultPlayer = document.getElementById('btn-set-default-player');
    const btnOpenDefaultApps = document.getElementById('btn-open-default-apps');
    if (btnSetDefaultPlayer) {
      btnSetDefaultPlayer.addEventListener('click', async () => {
        if (!api.setDefaultPlayer) return;
        showToast('Setting CopyCat media player as default video player...');
        const res = await api.setDefaultPlayer();
        if (res?.ok) {
          showToast('CopyCat media player is now the default video player!');
        } else {
          showToast(`Default setup: ${res?.error || 'Associations registered'}`);
        }
      });
    }
    if (btnOpenDefaultApps) {
      btnOpenDefaultApps.addEventListener('click', () => {
        if (api.openDefaultAppsSettings) api.openDefaultAppsSettings();
      });
    }

    // ==================== GITHUB AUTO-UPDATER LOGIC ====================
    let sessionDismissedUpdate = false;
    let isDownloadingUpdate = false;

    function renderUpdateDetails(updateInfo) {
      if (!updateInfo) return;
      state.availableUpdate = updateInfo;

      // Reveal Updates tab in Settings
      if (el.navBtnUpdates) el.navBtnUpdates.style.display = 'flex';
      if (el.settingsGroupUpdatesLbl) el.settingsGroupUpdatesLbl.style.display = 'block';

      if (updateInfo.updateAvailable) {
        if (el.settingsUpdateBadge) el.settingsUpdateBadge.style.display = 'inline-block';
        if (el.updateCardTitle) el.updateCardTitle.textContent = `CopyCat Update Available: ${updateInfo.latestVersion}`;
        if (el.updateCardVersions) el.updateCardVersions.textContent = `Current: ${updateInfo.currentVersion} ➔ Latest: ${updateInfo.latestVersion}`;
        if (el.updateStatusPill) {
          el.updateStatusPill.textContent = 'Update Ready';
          el.updateStatusPill.style.color = 'var(--accent)';
          el.updateStatusPill.style.background = 'rgba(var(--accent-rgb), 0.18)';
        }
        if (el.updateCardNotesWrap) el.updateCardNotesWrap.style.display = 'block';
        if (el.updateCardNotes) {
          el.updateCardNotes.textContent = updateInfo.releaseNotes || 'Performance optimizations, bug fixes, and improvements.';
        }
        if (el.btnSettingsUpdateNow) {
          el.btnSettingsUpdateNow.style.display = 'inline-flex';
          el.btnSettingsUpdateNow.disabled = false;
        }
      } else {
        if (el.settingsUpdateBadge) el.settingsUpdateBadge.style.display = 'none';
        if (el.updateCardTitle) el.updateCardTitle.textContent = 'CopyCat Media Player is Up to Date';
        if (el.updateCardVersions) el.updateCardVersions.textContent = `Installed Version: ${updateInfo.currentVersion}`;
        if (el.updateStatusPill) {
          el.updateStatusPill.textContent = 'Latest Version ✓';
          el.updateStatusPill.style.color = '#34D399';
          el.updateStatusPill.style.background = 'rgba(52, 211, 153, 0.18)';
        }
        if (el.updateCardNotesWrap) el.updateCardNotesWrap.style.display = 'none';
        if (el.btnSettingsUpdateNow) el.btnSettingsUpdateNow.style.display = 'none';
      }
    }

    function showUpdatePromptBanner(updateInfo) {
      if (!updateInfo || !updateInfo.updateAvailable) return;
      if (sessionDismissedUpdate) return;
      // If user previously selected "Not Now" / Skip for this specific version, suppress startup prompt
      if (state.ignoredUpdateVersion === updateInfo.latestVersion) {
        renderUpdateDetails(updateInfo);
        return;
      }

      renderUpdateDetails(updateInfo);

      if (el.updatePromptTitle) {
        el.updatePromptTitle.textContent = `Update Available: ${updateInfo.latestVersion}`;
      }
      if (el.updatePromptDesc) {
        const sizeMb = updateInfo.asset?.size ? ` (${(updateInfo.asset.size / (1024 * 1024)).toFixed(1)} MB)` : '';
        el.updatePromptDesc.textContent = `A new version of CopyCat media player is available${sizeMb}.`;
      }
      if (el.updatePromptBanner) {
        el.updatePromptBanner.classList.add('visible');
      }
    }

    function hideUpdatePromptBanner() {
      if (el.updatePromptBanner) {
        el.updatePromptBanner.classList.remove('visible');
      }
    }

    async function triggerUpdateDownload() {
      if (isDownloadingUpdate) return;
      const targetUpdate = state.availableUpdate;
      if (!targetUpdate || !targetUpdate.asset) {
        showToast('No update package found for download');
        return;
      }

      isDownloadingUpdate = true;
      if (el.btnUpdateNow) el.btnUpdateNow.disabled = true;
      if (el.btnSettingsUpdateNow) el.btnSettingsUpdateNow.disabled = true;

      // Show progress in banner
      if (el.updateBannerProgressWrap) el.updateBannerProgressWrap.style.display = 'block';
      if (el.updatePromptActions) el.updatePromptActions.style.display = 'none';

      // Show progress in settings card
      if (el.updateCardProgressWrap) el.updateCardProgressWrap.style.display = 'block';

      showToast(`Downloading update ${targetUpdate.latestVersion}...`);

      if (api.downloadAndInstallUpdate) {
        const res = await api.downloadAndInstallUpdate(targetUpdate.asset);
        if (!res || !res.ok) {
          isDownloadingUpdate = false;
          showToast(`Update error: ${res?.error || 'failed to download'}`);
          if (el.btnUpdateNow) el.btnUpdateNow.disabled = false;
          if (el.btnSettingsUpdateNow) el.btnSettingsUpdateNow.disabled = false;
          if (el.updatePromptActions) el.updatePromptActions.style.display = 'flex';
          if (el.updateBannerProgressWrap) el.updateBannerProgressWrap.style.display = 'none';
          if (el.updateCardProgressWrap) el.updateCardProgressWrap.style.display = 'none';
        }
      }
    }

    if (api.onUpdateDownloadProgress) {
      api.onUpdateDownloadProgress((progress) => {
        const percent = Math.min(100, Math.max(0, progress.percent || 0));
        const transMb = ((progress.transferred || 0) / (1024 * 1024)).toFixed(1);
        const totalMb = ((progress.total || 0) / (1024 * 1024)).toFixed(1);

        if (el.updateBannerProgressFill) el.updateBannerProgressFill.style.width = `${percent}%`;
        if (el.updateBannerProgressText) el.updateBannerProgressText.textContent = `Downloading... ${percent}% (${transMb} MB / ${totalMb} MB)`;

        if (el.updateCardProgressFill) el.updateCardProgressFill.style.width = `${percent}%`;
        if (el.updateCardProgressText) el.updateCardProgressText.textContent = `Downloading update... ${percent}%`;
        if (el.updateCardProgressBytes) el.updateCardProgressBytes.textContent = `${transMb} MB / ${totalMb} MB`;
      });
    }

    if (api.onUpdateDownloadComplete) {
      api.onUpdateDownloadComplete(() => {
        if (el.updateBannerProgressText) el.updateBannerProgressText.textContent = 'Download complete! Starting installer...';
        if (el.updateCardProgressText) el.updateCardProgressText.textContent = 'Download complete! Launching installer...';
        showToast('Download complete. Launching installer...');
      });
    }

    if (api.onUpdateError) {
      api.onUpdateError((err) => {
        isDownloadingUpdate = false;
        showToast(`Update error: ${err?.error || 'Download failed'}`);
        if (el.btnUpdateNow) el.btnUpdateNow.disabled = false;
        if (el.btnSettingsUpdateNow) el.btnSettingsUpdateNow.disabled = false;
        if (el.updatePromptActions) el.updatePromptActions.style.display = 'flex';
        if (el.updateBannerProgressWrap) el.updateBannerProgressWrap.style.display = 'none';
        if (el.updateCardProgressWrap) el.updateCardProgressWrap.style.display = 'none';
      });
    }

    if (el.btnUpdateNow) {
      el.btnUpdateNow.addEventListener('click', triggerUpdateDownload);
    }

    if (el.btnUpdateLater) {
      el.btnUpdateLater.addEventListener('click', () => {
        sessionDismissedUpdate = true;
        hideUpdatePromptBanner();
        if (state.availableUpdate) renderUpdateDetails(state.availableUpdate);
        showToast('Update postponed. Option available in Preferences → Updates.');
      });
    }

    if (el.btnUpdateSkip) {
      el.btnUpdateSkip.addEventListener('click', () => {
        if (state.availableUpdate?.latestVersion) {
          state.ignoredUpdateVersion = state.availableUpdate.latestVersion;
          savePreferences();
        }
        hideUpdatePromptBanner();
        if (state.availableUpdate) renderUpdateDetails(state.availableUpdate);
        showToast(`Don't Ask Again set for ${state.availableUpdate?.latestVersion || 'this version'}. Option remains in Preferences → Updates.`);
      });
    }

    if (el.btnSettingsUpdateNow) {
      el.btnSettingsUpdateNow.addEventListener('click', triggerUpdateDownload);
    }

    if (el.btnSettingsCheckUpdates) {
      el.btnSettingsCheckUpdates.addEventListener('click', async () => {
        el.btnSettingsCheckUpdates.disabled = true;
        el.btnSettingsCheckUpdates.textContent = 'Checking...';
        showToast('Checking for updates on GitHub...');
        try {
          if (api.checkForUpdates) {
            const res = await api.checkForUpdates();
            renderUpdateDetails(res);
            if (res && res.updateAvailable) {
              showToast(`Update available: ${res.latestVersion}`);
            } else {
              showToast(`You are on the latest version (${res?.currentVersion || 'v1.0.6'})`);
            }
          }
        } catch (e) {
          showToast(`Check failed: ${e.message}`);
        } finally {
          el.btnSettingsCheckUpdates.disabled = false;
          el.btnSettingsCheckUpdates.textContent = '🔄 Check for Updates';
        }
      });
    }

    if (api.onUpdateAvailable) {
      api.onUpdateAvailable((updateInfo) => {
        showUpdatePromptBanner(updateInfo);
      });
    }

    // ==========================================
    // Native Stream Subsystem
    // ==========================================
    let lastProbedData = null;

    function openSettingsTab(tabName) {
      toggleSettingsModal(true);
      const navBtn = document.querySelector(`.settings-nav-btn[data-settings-tab="${tabName}"]`);
      if (navBtn) {
        navBtn.click();
      }
    }

    function getSelectedProbeOptions(probe) {
      const rawUrl = el.streamUrlInput ? el.streamUrlInput.value.trim() : '';
      const isCurrent = Boolean(probe && rawUrl && (probe.url === rawUrl || probe.originalUrl === rawUrl));
      if (!isCurrent) {
        return {
          selectedVideoUrl: '',
          selectedAudioUrl: '',
          selectedAudioName: '',
          dualAudio: false,
          selectedSubtitles: []
        };
      }

      const videoSel = document.getElementById('probe-select-video');
      const audioSel = document.getElementById('probe-select-audio');
      const subSel = document.getElementById('probe-select-sub');

      let selectedVideoUrl = '';
      if (videoSel && videoSel.value && Array.isArray(probe?.videoVariants) && probe.videoVariants.some((v) => v.url === videoSel.value)) {
        selectedVideoUrl = videoSel.value;
      } else {
        selectedVideoUrl = probe?.videoUrl || '';
      }

      const rawAudioVal = audioSel ? audioSel.value : '';
      const dualAudio = rawAudioVal === '__DUAL__';
      let selectedAudioUrl = '';
      if (dualAudio) {
        selectedAudioUrl = probe?.audioUrl || '';
      } else if (rawAudioVal && Array.isArray(probe?.audioTracks) && probe.audioTracks.some((a) => a.url === rawAudioVal)) {
        selectedAudioUrl = rawAudioVal;
      } else {
        selectedAudioUrl = probe?.audioUrl || '';
      }

      const selectedAudioTrack = Array.isArray(probe?.audioTracks)
        ? probe.audioTracks.find((t) => t.url === selectedAudioUrl)
        : null;

      let selectedSubtitles = [];
      if (subSel) {
        const val = subSel.value;
        if (val === '__NONE__') {
          selectedSubtitles = [];
        } else if (val === '__ALL__') {
          selectedSubtitles = Array.isArray(probe?.subtitles) ? probe.subtitles : [];
        } else if (val) {
          const found = Array.isArray(probe?.subtitles) ? probe.subtitles.find((s) => s.url === val || s.label === val) : null;
          selectedSubtitles = found ? [found] : (probe?.subtitles || []);
        }
      } else if (Array.isArray(probe?.subtitles) && probe.subtitles.length > 0) {
        selectedSubtitles = probe.subtitles;
      }

      return {
        selectedVideoUrl,
        selectedAudioUrl,
        selectedAudioTrack,
        selectedAudioName: selectedAudioTrack?.name || '',
        dualAudio,
        selectedSubtitles
      };
    }

    async function handleStreamPlayAction() {
      const rawUrl = el.streamUrlInput ? el.streamUrlInput.value.trim() : '';
      if (!rawUrl) {
        showToast('Please paste a stream URL first');
        if (el.streamUrlInput) el.streamUrlInput.focus();
        return;
      }

      if (!rawUrl.startsWith('http://') && !rawUrl.startsWith('https://')) {
        showToast('URL must start with http:// or https://');
        return;
      }

      // Automatically probe & extract stream if not already probed for this URL
      const matchesProbed = lastProbedData && (lastProbedData.url === rawUrl || lastProbedData.originalUrl === rawUrl);
      if (!matchesProbed) {
        showToast('Extracting & resolving stream...');
        await handleStreamProbeAction();
      }

      const probe = lastProbedData;
      if (probe && (probe.url === rawUrl || probe.originalUrl === rawUrl) && probe.isWebpage && !probe.autoExtracted) {
        showToast('Could not extract a playable video stream from this webpage.');
        return;
      }

      const opts = getSelectedProbeOptions(probe);
      let playUrl = opts.selectedVideoUrl || probe?.videoUrl || probe?.url || rawUrl;
      if (opts.selectedAudioTrack && opts.selectedAudioTrack.streamUrl && !opts.dualAudio) {
        playUrl = opts.selectedAudioTrack.streamUrl;
      }
      const audioUrl = opts.selectedAudioUrl || probe?.audioUrl || '';
      const masterUrl = probe?.masterUrl || probe?.url || playUrl;
      const cleanName = probe?.title || 'Network Stream';
      const isHls = Boolean(probe?.isHls || playUrl.includes('.m3u8') || playUrl.includes('/m/'));
      const isDash = Boolean(probe?.isDash || playUrl.includes('.mpd'));

      showToast(`Streaming: ${cleanName}`);
      toggleSettingsModal(false);

      const streamItem = {
        name: cleanName,
        title: cleanName,
        filePath: playUrl,
        fileUrl: playUrl,
        masterUrl,
        audioStreamUrl: audioUrl,
        preferredVideoUrl: opts.selectedVideoUrl,
        preferredAudioUrl: opts.selectedAudioUrl,
        preferredAudioName: opts.selectedAudioName,
        subtitles: probe?.subtitles || [],
        duration: probe?.durationSec || 0,
        videoCodec: 'h264',
        isAudio: false,
        isHls,
        isNetworkStream: true,
        needsStream: Boolean(isHls || isDash || audioUrl),
        folderName: 'Network Stream',
        folderPath: ''
      };

      loadMediaItem(streamItem, { autoPlay: true });
    }

    function buildProbeTrackSelectorsHtml(probe) {
      const hasVideoChoices = Array.isArray(probe.videoVariants) && probe.videoVariants.length > 1;
      const hasAudioChoices = Array.isArray(probe.audioTracks) && probe.audioTracks.length > 1;
      const hasSubs = Array.isArray(probe.subtitles) && probe.subtitles.length > 0;

      const selectStyle = 'background:rgba(255,255,255,0.06);color:var(--text-primary);border:1px solid var(--border-panel);border-radius:6px;padding:4px 8px;font-size:11.5px;outline:none;cursor:pointer;';

      let html = '<div style="display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin-top:8px;padding-top:8px;border-top:1px solid rgba(255,255,255,0.06);">';

      if (hasVideoChoices) {
        const optsHtml = probe.videoVariants.map((v) =>
          `<option value="${escapeHtml(v.url)}" style="background:#181818;color:#fff;">${escapeHtml(v.label)}</option>`
        ).join('');
        html += `
          <label style="display:flex;align-items:center;gap:5px;font-size:11px;color:var(--text-muted);">
            <span>Quality:</span>
            <select id="probe-select-video" style="${selectStyle}">${optsHtml}</select>
          </label>
        `;
      }

      let audioOptsHtml = '';
      if (hasAudioChoices) {
        audioOptsHtml = probe.audioTracks.map((a) => {
          let label = a.name;
          const isTrackEng = /english|en/i.test(label) || /eng/i.test(a.lang || '');
          const isTrackJpn = /japanese|ja/i.test(label) || /jpn/i.test(a.lang || '');
          if (isTrackJpn) label = 'Japanese (Original)';
          else if (isTrackEng) label = 'English (Dub)';
          else label = label.replace(/\s*\([^)]*\)/g, '').trim() || label;

          const isSelected = Boolean(a.isDefault);
          return `<option value="${escapeHtml(a.url)}" ${isSelected ? 'selected' : ''} style="background:#181818;color:#fff;">${escapeHtml(label)}</option>`;
        }).join('');
      } else if (Array.isArray(probe.audioTracks) && probe.audioTracks.length === 1) {
        let singleLabel = probe.audioTracks[0].name || '';
        if (/japanese|ja/i.test(singleLabel) || /jpn/i.test(probe.audioTracks[0].lang || '')) singleLabel = 'Japanese (Original)';
        else if (/english|en/i.test(singleLabel) || /eng/i.test(probe.audioTracks[0].lang || '')) singleLabel = 'English (Dub)';
        else singleLabel = singleLabel.replace(/\s*\([^)]*\)/g, '').trim() || 'Default Audio';
        audioOptsHtml = `<option value="${escapeHtml(probe.audioTracks[0].url || '')}" selected style="background:#181818;color:#fff;">${escapeHtml(singleLabel)}</option>`;
      } else {
        audioOptsHtml = `<option value="" selected style="background:#181818;color:#fff;">Default Audio</option>`;
      }

      html += `
        <label style="display:flex;align-items:center;gap:5px;font-size:11px;color:var(--text-muted);">
          <span>Audio:</span>
          <select id="probe-select-audio" style="${selectStyle}">${audioOptsHtml}</select>
        </label>
      `;

      if (hasSubs) {
        let subOptsHtml = '';
        if (probe.subtitles.length > 1) {
          subOptsHtml += probe.subtitles.map((s, idx) => {
            let label = s.label || s.name || s.lang || `Track ${idx + 1}`;
            if (/english|en/i.test(label) || /eng/i.test(s.lang || '')) label = 'English';
            else if (/japanese|ja/i.test(label) || /jpn/i.test(s.lang || '')) label = 'Japanese';
            else if (/german|deutsch|de/i.test(label) || /ger|deu/i.test(s.lang || '')) label = 'German';
            const val = s.url || s.label || String(idx);
            return `<option value="${escapeHtml(val)}" style="background:#181818;color:#fff;">${escapeHtml(label)}</option>`;
          }).join('');
          subOptsHtml += `<option value="__NONE__" style="background:#181818;color:#aaa;">No Subtitles (Skip)</option>`;
        } else {
          const s = probe.subtitles[0];
          let label = s.label || s.name || s.lang || 'Subtitle';
          if (/english|en/i.test(label) || /eng/i.test(s.lang || '')) label = 'English';
          else if (/japanese|ja/i.test(label) || /jpn/i.test(s.lang || '')) label = 'Japanese';
          else if (/german|deutsch|de/i.test(label) || /ger|deu/i.test(s.lang || '')) label = 'German';
          subOptsHtml += `<option value="${escapeHtml(s.url || '0')}" selected style="background:#181818;color:var(--accent);font-weight:600;">${escapeHtml(label)}</option>`;
          subOptsHtml += `<option value="__NONE__" style="background:#181818;color:#aaa;">No Subtitles (Skip)</option>`;
        }

        html += `
          <label style="display:flex;align-items:center;gap:5px;font-size:11px;color:var(--text-muted);">
            <span>Subtitles:</span>
            <select id="probe-select-sub" style="${selectStyle}">${subOptsHtml}</select>
          </label>
        `;
      } else {
        html += `
          <span style="font-size:11px;color:var(--text-muted);background:rgba(255,255,255,0.05);padding:2px 7px;border-radius:5px;border:1px solid var(--border-panel);">
            Subtitles: None in stream manifest
          </span>
        `;
      }

      html += '</div>';
      return html;
    }

    let lastHandledStreamUrl = '';
    let lastHandledStreamTime = 0;

    function extractUrlFromText(text) {
      if (!text || typeof text !== 'string') return null;
      const trimmed = text.trim();
      const clean = trimmed.replace(/^["'<([]+|["'>)\]]+$/g, '').trim();
      if (/^https?:\/\//i.test(clean)) {
        const firstLine = clean.split(/\r?\n/).map(l => l.trim()).find(l => /^https?:\/\//i.test(l));
        return firstLine || clean;
      }
      const match = trimmed.match(/https?:\/\/[^\s"'<>]+/i);
      return match ? match[0] : null;
    }

    function handleIncomingStreamUrl(rawUrl) {
      const url = extractUrlFromText(rawUrl);
      if (!url) return false;

      const now = Date.now();
      if (lastHandledStreamUrl === url && now - lastHandledStreamTime < 1000) {
        return true;
      }
      lastHandledStreamUrl = url;
      lastHandledStreamTime = now;

      openSettingsTab('stream');

      if (el.streamUrlInput) {
        el.streamUrlInput.value = url;
        el.streamUrlInput.focus();
        el.streamUrlInput.select();
      }

      if (el.streamProbeResult) {
        el.streamProbeResult.innerHTML = '<span style="color:var(--text-muted);font-size:12px;">Analyzing stream manifest &amp; renditions...</span>';
        el.streamProbeResult.style.display = 'block';
      }

      showToast('Stream URL detected — analyzing stream...');
      handleStreamProbeAction();
      return true;
    }

    async function handleStreamProbeAction() {
      const rawUrl = el.streamUrlInput ? el.streamUrlInput.value.trim() : '';
      if (!rawUrl) {
        showToast('Please paste a stream URL first');
        if (el.streamUrlInput) el.streamUrlInput.focus();
        return;
      }

      if (el.btnStreamProbe) el.btnStreamProbe.textContent = 'Probing...';
      lastProbedData = null;
      if (el.streamProbeResult) {
        el.streamProbeResult.innerHTML = '<span style="color:var(--text-muted);font-size:12px;">Analyzing stream manifest &amp; renditions...</span>';
        el.streamProbeResult.style.display = 'block';
      }
      try {
        const probe = await api.probeStreamUrl(rawUrl);
        lastProbedData = probe;
        if (el.streamProbeResult) {
          el.streamProbeResult.style.display = 'block';
          const durInfo = probe.durationFormatted ? ` • Duration: <strong style="color:var(--text-primary);">${probe.durationFormatted}</strong>` : '';
          const selectorsHtml = buildProbeTrackSelectorsHtml(probe);
          if (probe.autoExtracted) {
            el.streamProbeResult.innerHTML = `
              <div style="font-weight:600;color:var(--accent);margin-bottom:3px;display:flex;align-items:center;gap:6px;">
                <span>✓</span>
                <span>Direct Media Stream Auto-Extracted!</span>
              </div>
              <div style="font-size:12px;color:var(--text-primary);font-weight:600;margin-bottom:3px;">${escapeHtml(probe.title)}</div>
              <div style="font-size:11.5px;color:var(--text-muted);">
                Format: <strong style="color:var(--text-primary);">${probe.format}</strong>${durInfo} • 
                Ready to <strong style="color:var(--accent);">Play</strong>
              </div>
              ${selectorsHtml}
            `;
            showToast('Stream auto-extracted from webpage!');
          } else if (probe.isWebpage) {
            el.streamProbeResult.innerHTML = `
              <div style="font-weight:600;color:#ffaa00;margin-bottom:4px;display:flex;align-items:center;gap:6px;">
                <span>⚠️</span>
                <span>Website Page (HTML) Detected</span>
              </div>
              <div style="font-size:11.5px;color:var(--text-secondary);line-height:1.5;">
                This link points to a website page, not a direct video stream.<br>
                To stream, copy the direct <strong>.m3u8</strong> or <strong>.mp4</strong> stream URL from the browser's Developer Tools (Network tab &rarr; filter <code>m3u8</code>).
              </div>
            `;
            showToast('Webpage detected (direct media stream link needed)');
          } else {
            el.streamProbeResult.innerHTML = `
              <div style="font-weight:600;color:var(--accent);margin-bottom:2px;">${escapeHtml(probe.title)}</div>
              <div style="font-size:11.5px;color:var(--text-muted);">
                Format: <strong style="color:var(--text-primary);">${probe.format}</strong>${durInfo} • 
                Size: <strong style="color:var(--text-primary);">${probe.sizeFormatted}</strong> • 
                Type: <code>${probe.isHls ? 'HLS Playlist (.m3u8)' : (probe.isDash ? 'DASH (.mpd)' : 'Direct Video')}</code>
              </div>
              ${selectorsHtml}
            `;
            showToast('Stream verified!');
          }
        }
      } catch (err) {
        if (el.streamProbeResult) {
          el.streamProbeResult.style.display = 'block';
          el.streamProbeResult.innerHTML = `<span style="color:#ff6b6b;">Error probing stream: ${escapeHtml(err.message)}</span>`;
        }
      } finally {
        if (el.btnStreamProbe) el.btnStreamProbe.textContent = 'Probe';
      }
    }

    if (el.menuOpenStream) {
      el.menuOpenStream.addEventListener('click', () => {
        el.headerMenu.classList.remove('open');
        updateChromeSolidity();
        openSettingsTab('stream');
      });
    }

    if (el.btnStreamPaste) {
      el.btnStreamPaste.addEventListener('click', async () => {
        try {
          const text = await navigator.clipboard.readText();
          if (text && el.streamUrlInput) {
            el.streamUrlInput.value = text.trim();
            showToast('Pasted URL from clipboard');
            handleStreamProbeAction();
          } else {
            showToast('Clipboard is empty');
          }
        } catch {
          showToast('Could not access clipboard');
        }
      });
    }

    if (el.btnStreamProbe) {
      el.btnStreamProbe.addEventListener('click', handleStreamProbeAction);
    }
    if (el.btnStreamPlay) {
      el.btnStreamPlay.addEventListener('click', handleStreamPlayAction);
    }
    if (el.btnStreamNextEp) {
      el.btnStreamNextEp.addEventListener('click', async () => {
        const rawUrl = el.streamUrlInput ? el.streamUrlInput.value.trim() : '';
        if (!rawUrl) {
          showToast('Paste or enter an episode URL first');
          return;
        }
        if (!api.incrementEpisodeUrl) return;
        const nextUrl = await api.incrementEpisodeUrl(rawUrl, 1);
        if (!nextUrl || nextUrl === rawUrl) {
          showToast('No episode number found in URL to increment');
          return;
        }
        el.streamUrlInput.value = nextUrl;
        lastProbedData = null;
        if (el.streamProbeResult) {
          el.streamProbeResult.innerHTML = '';
          el.streamProbeResult.style.display = 'none';
        }
        showToast('Incremented to next episode (+1)');
      });
    }

    if (el.streamUrlInput) {
      el.streamUrlInput.addEventListener('input', () => {
        const val = el.streamUrlInput.value.trim();
        if (!lastProbedData || (lastProbedData.url !== val && lastProbedData.originalUrl !== val)) {
          lastProbedData = null;
          if (el.streamProbeResult) {
            el.streamProbeResult.innerHTML = '';
            el.streamProbeResult.style.display = 'none';
          }
        }
      });
      el.streamUrlInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') handleStreamPlayAction();
      });
    }

    document.querySelectorAll('.portal-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        const portalUrl = btn.dataset.portal;
        if (portalUrl && api.openExternal) {
          api.openExternal(portalUrl);
        }
      });
    });

    // Hotkey Step & Tuning inputs
    function setupHotkeyTuning() {
      syncHotkeyInputsUI();
      renderHotkeysTable();

      function updateTuneVol() {
        const val = Math.max(1, Math.min(25, Math.round(Number(el.inpTuneVol.value) || 5)));
        el.inpTuneVol.value = val;
        state.hotkeySettings.volumeStep = val;
        savePreferences();
        showToast(`Volume Step: ${val}%`);
      }
      function updateTuneSeekSmall() {
        const val = Math.max(1, Math.min(60, Math.round(Number(el.inpTuneSeekSmall.value) || 5)));
        el.inpTuneSeekSmall.value = val;
        state.hotkeySettings.seekSmallSec = val;
        savePreferences();
        showToast(`Seek Small: ${val}s`);
      }
      function updateTuneSeekLarge() {
        const val = Math.max(5, Math.min(300, Math.round(Number(el.inpTuneSeekLarge.value) || 15)));
        el.inpTuneSeekLarge.value = val;
        state.hotkeySettings.seekLargeSec = val;
        savePreferences();
        showToast(`Seek Large: ${val}s`);
      }
      function updateTuneSpeed() {
        const raw = Math.max(0.01, Math.min(0.50, Number(el.inpTuneSpeed.value) || 0.10));
        const val = parseFloat(raw.toFixed(2));
        el.inpTuneSpeed.value = val.toFixed(2);
        state.hotkeySettings.speedStep = val;
        savePreferences();
        showToast(`Speed Increment: ${val}x`);
      }

      if (el.inpTuneVol) el.inpTuneVol.addEventListener('change', updateTuneVol);
      if (el.inpTuneSeekSmall) el.inpTuneSeekSmall.addEventListener('change', updateTuneSeekSmall);
      if (el.inpTuneSeekLarge) el.inpTuneSeekLarge.addEventListener('change', updateTuneSeekLarge);
      if (el.inpTuneSpeed) el.inpTuneSpeed.addEventListener('change', updateTuneSpeed);

      if (el.btnResetHotkeys) {
        el.btnResetHotkeys.addEventListener('click', () => {
          state.keybindings = cloneDefaultKeybindings();
          state.hotkeySettings = { ...DEFAULT_HOTKEY_SETTINGS };
          syncHotkeyInputsUI();
          recordingState = null;
          renderHotkeysTable();
          savePreferences();
          showToast('Keyboard shortcuts & steps reset to factory defaults');
        });
      }
    }
    setupHotkeyTuning();

    // Close floating menus when clicking outside
    document.addEventListener('click', (e) => {
      if (!e.target.closest('#header-menu') && !e.target.closest('#btn-menu')) {
        if (el.headerMenu.classList.contains('open')) {
          el.headerMenu.classList.remove('open');
          updateChromeSolidity();
        }
      }
      if (
        !e.target.closest('#bottom-popover') &&
        !e.target.closest('#btn-audio-pop') &&
        !e.target.closest('#btn-sub-pop') &&
        !e.target.closest('#btn-gear-pop')
      ) {
        closeBottomPopover();
      }
    });

    // 14. External File Drag & Drop: Auto-Open Queue Bar + Player Refresh vs. Positional Queue Insert
    let wasQueueCollapsedBeforeExtDrag = false;
    let externalDropSlot = 0;
    let externalLastClientY = 0;
    let externalOverQueue = false;
    let externalDropLineEl = null;
    let externalScrollRaf = null;

    const isExternalDrag = (ev) => {
      const types = Array.from(ev.dataTransfer?.types || []);
      return types.includes('Files') || types.includes('text/uri-list') || types.includes('text/plain') || types.includes('URL');
    };
    const isExternalFileDrag = isExternalDrag;

    function isOverRightQueueZone(clientX, clientY, target) {
      if (el.rightDrawer.classList.contains('collapsed')) return false;
      if (target?.closest?.('#right-drawer')) return true;
      const drawerRect = el.rightDrawer.getBoundingClientRect();
      return (
        clientX >= drawerRect.left &&
        clientX <= drawerRect.right &&
        clientY >= drawerRect.top &&
        clientY <= drawerRect.bottom
      );
    }

    function updateExternalQueueDropIndicator(clientY) {
      const rows = Array.from(el.drawerBody.querySelectorAll('.queue-row'));
      if (!rows.length) {
        externalDropSlot = 0;
        if (externalDropLineEl) externalDropLineEl.style.opacity = '0';
        return;
      }

      let slot = rows.length;
      for (let i = 0; i < rows.length; i++) {
        const rRect = rows[i].getBoundingClientRect();
        const midY = rRect.top + rRect.height / 2;
        if (clientY < midY) {
          slot = i;
          break;
        }
      }
      externalDropSlot = slot;

      let lineTop;
      if (slot === 0) {
        lineTop = rows[0].getBoundingClientRect().top - 1;
      } else if (slot >= rows.length) {
        lineTop = rows[rows.length - 1].getBoundingClientRect().bottom + 1;
      } else {
        const prevBottom = rows[slot - 1].getBoundingClientRect().bottom;
        const nextTop = rows[slot].getBoundingClientRect().top;
        lineTop = (prevBottom + nextTop) / 2;
      }

      if (!externalDropLineEl) {
        externalDropLineEl = document.createElement('div');
        externalDropLineEl.className = 'queue-drop-line';
        document.body.appendChild(externalDropLineEl);
      }

      const drawerWidth = el.rightDrawer.offsetWidth || 280;
      const drawerRect = el.drawerBody.getBoundingClientRect();
      const targetLeft = Math.min(drawerRect.left, window.innerWidth - drawerWidth) + 10;
      const clampedTop = Math.max(drawerRect.top + 2, Math.min(drawerRect.bottom - 2, lineTop));

      externalDropLineEl.style.left = `${Math.round(targetLeft)}px`;
      externalDropLineEl.style.width = `${Math.max(40, Math.round(drawerWidth - 20))}px`;
      externalDropLineEl.style.top = `${Math.round(clampedTop)}px`;
      externalDropLineEl.style.opacity = '1';
    }

    function externalAutoScrollTick() {
      if (!state.externalFileDragActive) {
        externalScrollRaf = null;
        return;
      }
      if (externalOverQueue) {
        const drawerRect = el.drawerBody.getBoundingClientRect();
        const edgeZone = 38;
        let delta = 0;

        if (externalLastClientY < drawerRect.top + edgeZone) {
          delta = -Math.ceil(((drawerRect.top + edgeZone - externalLastClientY) / edgeZone) * 9);
        } else if (externalLastClientY > drawerRect.bottom - edgeZone) {
          delta = Math.ceil(((externalLastClientY - (drawerRect.bottom - edgeZone)) / edgeZone) * 9);
        }

        if (delta !== 0) {
          const prevScroll = el.drawerBody.scrollTop;
          el.drawerBody.scrollTop += delta;
          if (el.drawerBody.scrollTop !== prevScroll) {
            updateExternalQueueDropIndicator(externalLastClientY);
          }
        }
      }
      externalScrollRaf = requestAnimationFrame(externalAutoScrollTick);
    }

    function beginExternalFileDrag() {
      if (state.externalFileDragActive) return;
      state.externalFileDragActive = true;
      wasQueueCollapsedBeforeExtDrag = el.rightDrawer.classList.contains('collapsed');

      if (state.drawerTab !== 'queue') {
        state.drawerTab = 'queue';
        renderRightDrawer();
      }
      if (wasQueueCollapsedBeforeExtDrag) {
        el.rightDrawer.classList.remove('collapsed');
        el.btnQueueDrawer.classList.add('active');
        if (state.rightDrawerDirty) renderRightDrawer();
      }

      el.dropOverlay.textContent = 'Drop media file or stream URL to play';
      resetFullscreenIdle();
      updateChromeSolidity();
      externalScrollRaf = requestAnimationFrame(externalAutoScrollTick);
    }

    function endExternalFileDrag({ restoreCollapsed = false, hoveringQueue = false } = {}) {
      if (!state.externalFileDragActive) return;
      state.externalFileDragActive = false;
      externalOverQueue = false;

      if (externalScrollRaf) {
        cancelAnimationFrame(externalScrollRaf);
        externalScrollRaf = null;
      }
      if (externalDropLineEl) {
        externalDropLineEl.remove();
        externalDropLineEl = null;
      }

      el.rightDrawer.classList.remove('drop-target-active');
      el.dropOverlay.classList.remove('active');

      if (restoreCollapsed && wasQueueCollapsedBeforeExtDrag) {
        el.rightDrawer.classList.add('collapsed');
        el.btnQueueDrawer.classList.remove('active');
        state.hoveringRightDrawer = false;
      } else {
        state.hoveringRightDrawer = hoveringQueue;
      }

      wasQueueCollapsedBeforeExtDrag = false;
      updateChromeSolidity();
      applyVideoAppearance();
    }

    window.addEventListener('dragenter', (e) => {
      if (!isExternalFileDrag(e)) return;
      e.preventDefault();
      beginExternalFileDrag();
    });

    window.addEventListener('dragover', (e) => {
      if (!isExternalFileDrag(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';

      beginExternalFileDrag();
      externalLastClientY = e.clientY;
      externalOverQueue = isOverRightQueueZone(e.clientX, e.clientY, e.target);

      if (externalOverQueue) {
        el.dropOverlay.classList.remove('active');
        el.rightDrawer.classList.add('drop-target-active');
        updateExternalQueueDropIndicator(e.clientY);
      } else {
        el.rightDrawer.classList.remove('drop-target-active');
        if (externalDropLineEl) externalDropLineEl.style.opacity = '0';
        el.dropOverlay.classList.add('active');
      }
    });

    window.addEventListener('dragleave', (e) => {
      if (!state.externalFileDragActive) return;
      if (!e.relatedTarget || !document.documentElement.contains(e.relatedTarget)) {
        endExternalFileDrag({ restoreCollapsed: true, hoveringQueue: false });
      }
    });

    window.addEventListener('drop', async (e) => {
      e.preventDefault();
      const droppedOnQueue = isOverRightQueueZone(e.clientX, e.clientY, e.target);
      if (droppedOnQueue) updateExternalQueueDropIndicator(e.clientY);
      const targetSlot = externalDropSlot;
      endExternalFileDrag({ restoreCollapsed: !droppedOnQueue, hoveringQueue: droppedOnQueue });

      let droppedText = '';
      if (e.dataTransfer) {
        droppedText = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('URL') || e.dataTransfer.getData('text/plain') || '';
      }
      const streamUrl = extractUrlFromText(droppedText);

      const files = Array.from(e.dataTransfer?.files || []);
      const paths = files.map((f) => api.getPathForFile(f)).filter(Boolean);

      // If a URL was dropped without local files, open Network & Online Stream panel
      if (!paths.length && streamUrl) {
        handleIncomingStreamUrl(streamUrl);
        return;
      }

      if (!paths.length) return;



      const resolved = await api.resolvePaths(paths);
      if (!resolved) {
        showToast('Unsupported file format');
        return;
      }

      if (resolved.streamUrl) {
        handleIncomingStreamUrl(resolved.streamUrl);
        return;
      }

      if (resolved.subtitleOnly) {
        loadSubtitleData(resolved.subtitleOnly, true);
        return;
      }

      if (droppedOnQueue) {
        insertItemsIntoQueueAt(resolved.items, targetSlot, {
          playFirstIfIdle: false,
          toast: true
        });
      } else {
        ingestOpenedBundle(resolved, true);
      }
    });

    // 15. Keyboard Shortcuts, Edge-Hover Auto-Open & Fullscreen Mouse Activity
    let leftEdgeHoverTimer = null;
    let rightEdgeHoverTimer = null;
    let leftEdgeOpenedAt = 0;
    let rightEdgeOpenedAt = 0;
    let lastClientX = -1;
    let lastClientY = -1;
    let pointerInWindow = false;

    const clearEdgeHoverTimers = () => {
      if (leftEdgeHoverTimer) {
        clearTimeout(leftEdgeHoverTimer);
        leftEdgeHoverTimer = null;
      }
      if (rightEdgeHoverTimer) {
        clearTimeout(rightEdgeHoverTimer);
        rightEdgeHoverTimer = null;
      }
    };

    const isPointInElement = (elem, x, y) => {
      if (!pointerInWindow || x < 0 || y < 0) return false;
      const r = elem.getBoundingClientRect();
      return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    };

    const handleEdgeAutoOpen = (e) => {
      if (
        isScrubbing ||
        isDraggingVol ||
        state.draggingQueueItem ||
        state.externalFileDragActive ||
        state.dialogOpen ||
        el.settingsBackdrop.classList.contains('open')
      ) {
        clearEdgeHoverTimers();
        return;
      }

      const EDGE_PX = 16;
      const inVerticalZone = e.clientY > 40 && e.clientY < window.innerHeight - 52;

      // Left edge -> auto-open Folder sidebar
      const nearLeftEdge =
        inVerticalZone &&
        e.clientX >= 0 &&
        e.clientX <= EDGE_PX &&
        el.librarySidebar.classList.contains('collapsed') &&
        Date.now() > state.leftEdgeCooldownUntil;

      if (nearLeftEdge) {
        if (!leftEdgeHoverTimer) {
          leftEdgeHoverTimer = setTimeout(() => {
            leftEdgeHoverTimer = null;
            if (
              !pointerInWindow ||
              !el.librarySidebar.classList.contains('collapsed') ||
              Date.now() <= state.leftEdgeCooldownUntil ||
              state.dialogOpen ||
              el.settingsBackdrop.classList.contains('open')
            ) {
              return;
            }
            el.librarySidebar.classList.remove('collapsed');
            el.btnSidebar.classList.add('active');
            state.leftOpenedByEdge = true;
            state.hoveringLeftSidebar = true;
            leftEdgeOpenedAt = Date.now();
            if (state.sidebarTab === 'details') {
              renderVideoDetailsView();
            } else if (state.libraryDirty || (el.libList && !el.libList.children.length)) {
              renderLibraryList();
            }
            updateChromeSolidity();
            resetFullscreenIdle();

            setTimeout(() => {
              if (!el.librarySidebar.classList.contains('collapsed')) {
                const inside = isPointInElement(el.librarySidebar, lastClientX, lastClientY);
                if (state.hoveringLeftSidebar !== inside) {
                  state.hoveringLeftSidebar = inside;
                  syncSidebarAutoCollapse();
                }
              }
            }, 260);
          }, 85);
        }
      } else if (leftEdgeHoverTimer) {
        clearTimeout(leftEdgeHoverTimer);
        leftEdgeHoverTimer = null;
      }

      // Right edge -> auto-open Queue / Bookmarks drawer
      const nearRightEdge =
        inVerticalZone &&
        e.clientX >= window.innerWidth - EDGE_PX &&
        e.clientX <= window.innerWidth &&
        el.rightDrawer.classList.contains('collapsed') &&
        Date.now() > state.rightEdgeCooldownUntil;

      if (nearRightEdge) {
        if (!rightEdgeHoverTimer) {
          rightEdgeHoverTimer = setTimeout(() => {
            rightEdgeHoverTimer = null;
            if (
              !pointerInWindow ||
              !el.rightDrawer.classList.contains('collapsed') ||
              Date.now() <= state.rightEdgeCooldownUntil ||
              state.dialogOpen ||
              el.settingsBackdrop.classList.contains('open')
            ) {
              return;
            }
            el.rightDrawer.classList.remove('collapsed');
            el.btnQueueDrawer.classList.add('active');
            state.rightOpenedByEdge = true;
            state.hoveringRightDrawer = true;
            rightEdgeOpenedAt = Date.now();
            if (state.rightDrawerDirty) renderRightDrawer();
            updateChromeSolidity();
            resetFullscreenIdle();

            setTimeout(() => {
              if (!el.rightDrawer.classList.contains('collapsed')) {
                const inside = isPointInElement(el.rightDrawer, lastClientX, lastClientY);
                if (state.hoveringRightDrawer !== inside) {
                  state.hoveringRightDrawer = inside;
                  syncSidebarAutoCollapse();
                }
              }
            }, 260);
          }, 85);
        }
      } else if (rightEdgeHoverTimer) {
        clearTimeout(rightEdgeHoverTimer);
        rightEdgeHoverTimer = null;
      }
    };

    let mouseMovePending = false;
    let lastMouseMoveEvt = null;

    window.addEventListener('mousemove', (e) => {
      pointerInWindow = true;
      lastClientX = e.clientX;
      lastClientY = e.clientY;
      lastMouseMoveEvt = e;

      if (mouseMovePending) return;
      mouseMovePending = true;

      requestAnimationFrame(() => {
        mouseMovePending = false;
        const evt = lastMouseMoveEvt;
        if (!evt) return;

        if (state.externalFileDragActive) {
          endExternalFileDrag({ restoreCollapsed: true, hoveringQueue: false });
        }
        if (!el.librarySidebar.classList.contains('collapsed') && Date.now() - leftEdgeOpenedAt > 260) {
          const insideLeft = el.librarySidebar.contains(evt.target);
          if (state.hoveringLeftSidebar !== insideLeft) {
            state.hoveringLeftSidebar = insideLeft;
            syncSidebarAutoCollapse();
          }
        }
        if (!el.rightDrawer.classList.contains('collapsed') && Date.now() - rightEdgeOpenedAt > 260) {
          const insideRight = el.rightDrawer.contains(evt.target);
          if (state.hoveringRightDrawer !== insideRight) {
            state.hoveringRightDrawer = insideRight;
            syncSidebarAutoCollapse();
          }
        }
        if (el.bottomPopover.classList.contains('open')) {
          const insidePop = el.bottomPopover.contains(evt.target);
          if (state.hoveringBottomPopover !== insidePop) {
            state.hoveringBottomPopover = insidePop;
            syncSidebarAutoCollapse();
          }
        }
        handleEdgeAutoOpen(evt);
        resetFullscreenIdle();
      });
    }, { passive: true });
    document.addEventListener('mouseleave', () => {
      pointerInWindow = false;
      clearEdgeHoverTimers();
      state.hoveringLeftSidebar = false;
      state.hoveringRightDrawer = false;
      state.hoveringBottomPopover = false;
      syncSidebarAutoCollapse();
    });
    window.addEventListener('resize', () => {
      applyVideoAppearance();
      if (CHAPTER_ENGINE.updateSkipSegmentPosition && el.btnSkipSegment && !el.btnSkipSegment.classList.contains('hidden')) {
        CHAPTER_ENGINE.updateSkipSegmentPosition(el.btnSkipSegment, el.seekbarTrack, el.videoStage);
      }
    });
    window.addEventListener('blur', () => {
      stopHold2x('space');
      stopHold2x('pointer');
      pointerInWindow = false;
      clearEdgeHoverTimers();
      state.hoveringTopBar = false;
      state.hoveringBottomBar = false;
      state.hoveringLeftSidebar = false;
      state.hoveringRightDrawer = false;
      state.hoveringBottomPopover = false;
      updateChromeSolidity();
    });
    window.addEventListener('beforeunload', () => savePreferencesSync());

    // Global Paste Listener: Instantly open & probe stream URL pasted anywhere in player
    window.addEventListener('paste', (e) => {
      const activeTag = document.activeElement?.tagName;
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || document.activeElement?.isContentEditable) {
        return;
      }

      let pastedText = e.clipboardData?.getData('text') || '';
      const streamUrl = extractUrlFromText(pastedText);
      if (streamUrl) {
        e.preventDefault();
        handleIncomingStreamUrl(streamUrl);
      }
    });

    window.addEventListener('keydown', (e) => {
      resetFullscreenIdle();

      // If currently recording a custom shortcut key
      if (recordingState) {
        if (e.key === 'Escape') {
          e.preventDefault();
          recordingState = null;
          renderHotkeysTable();
          showToast('Key recording cancelled');
          return;
        }
        const combo = normalizeKeyCombo(e);
        if (!combo) return; // Modifier only (Ctrl, Alt, Shift), wait for complete combination
        e.preventDefault();
        const { actionId, index } = recordingState;

        if (HOTKEY_ENGINE.bindKeyCombo) {
          HOTKEY_ENGINE.bindKeyCombo(state.keybindings, actionId, index, combo);
        } else {
          for (const act of Object.keys(state.keybindings)) {
            state.keybindings[act] = (state.keybindings[act] || []).filter((c) => c !== combo);
          }
          if (!Array.isArray(state.keybindings[actionId])) {
            state.keybindings[actionId] = [];
          }
          if (index >= 0 && index < state.keybindings[actionId].length) {
            state.keybindings[actionId][index] = combo;
          } else {
            state.keybindings[actionId].push(combo);
          }
        }

        const actDef = (HOTKEY_ENGINE.getActionDefinition ? HOTKEY_ENGINE.getActionDefinition(actionId) : null) || ACTION_DEFINITIONS.find((a) => a.id === actionId);
        recordingState = null;
        if (HOTKEY_ENGINE.cancelRecording) HOTKEY_ENGINE.cancelRecording();
        savePreferences();
        renderHotkeysTable();
        showToast(`Bound "${actDef?.label || actionId}" to ${formatKeyCombo(combo)}`);
        return;
      }

      // Ignore regular typing in text inputs or selects
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') {
        if (e.key === 'Escape') {
          e.target.blur();
          if (el.bottomPopover.contains(e.target)) {
            closeBottomPopover();
          }
        } else if (e.code === 'F12') {
          e.preventDefault();
          e.target.blur();
          triggerBossKey();
        }
        return;
      }

      // Global Ctrl+V / Cmd+V stream URL paste shortcut
      if ((e.ctrlKey || e.metaKey) && (e.code === 'KeyV' || e.key === 'v' || e.key === 'V')) {
        if (navigator.clipboard?.readText) {
          navigator.clipboard.readText().then((clipText) => {
            const streamUrl = extractUrlFromText(clipText);
            if (streamUrl) {
              handleIncomingStreamUrl(streamUrl);
            }
          }).catch(() => {});
        }
      }

      // Escape key handles closing modals and fullscreen
      if (e.code === 'Escape') {
        if (el.settingsBackdrop.classList.contains('open')) {
          toggleSettingsModal(false);
        } else if (el.bottomPopover.classList.contains('open') || el.headerMenu.classList.contains('open')) {
          closeBottomPopover();
          el.headerMenu.classList.remove('open');
          updateChromeSolidity();
        } else if (state.isFullscreen) {
          api.toggleFullscreen();
        }
        return;
      }

      // Look up current key combo in configured keybindings
      const combo = normalizeKeyCombo(e);
      if (!combo) return;

      if (!state.keybindings) {
        state.keybindings = cloneDefaultKeybindings();
      }

      // Special handling for Spacebar: Hold to speed up 2x, tap to toggle play/pause
      const isSpaceTogglePlay = combo === 'Space' && Array.isArray(state.keybindings.togglePlay) && state.keybindings.togglePlay.includes('Space');
      if (isSpaceTogglePlay) {
        e.preventDefault();
        if (e.repeat) {
          if (hold2xState.pending) {
            triggerActiveHold2x();
          }
          return;
        }
        if (!getCurrentItem()) {
          executeHotkeyAction('togglePlay');
          return;
        }
        startHold2x('space');
        return;
      }

      const matchedAction = HOTKEY_ENGINE.findActionForCombo
        ? HOTKEY_ENGINE.findActionForCombo(state.keybindings, combo)
        : null;
      if (matchedAction) {
        e.preventDefault();
        executeHotkeyAction(matchedAction);
        return;
      }

      for (const [actionId, keys] of Object.entries(state.keybindings)) {
        if (Array.isArray(keys) && keys.includes(combo)) {
          e.preventDefault();
          executeHotkeyAction(actionId);
          return;
        }
      }
    });

    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') {
        if (hold2xState.source === 'space') {
          const wasActiveHold = stopHold2x('space');
          e.preventDefault();
          if (!wasActiveHold) {
            togglePlay();
          }
        }
      }
    });



    // Check if desktop shortcut exists; if missing and not dismissed, show prompt banner
    setTimeout(async () => {
      try {
        if (!state.dismissShortcutPrompt && !state.currentItem && api.hasDesktopShortcut) {
          const has = await api.hasDesktopShortcut();
          if (!has && el.shortcutBanner && !state.currentItem) {
            el.shortcutBanner.classList.add('visible');
          }
        }
      } catch (err) {
        console.warn('Desktop shortcut check:', err);
      }
    }, 600);
  }

  init();
})();
