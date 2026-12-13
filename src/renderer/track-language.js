// src/renderer/track-language.js
// Audio/subtitle track language detection, labels and preference decisions for CopyCat.
// Pure functions only (no DOM, no player state): app.js passes in the tracks and settings.
// Universal Module Definition: runs in the Node.js test runner and in the Electron renderer.

(() => {
  'use strict';

  // Word boundaries everywhere: "French" must not match English, "Default" not German.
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

  // Titles that suggest anime (original Japanese audio, English as the dub).
  const ANIME_TITLE_PATTERN = /(?:\[.*?\]|\b(?:ep(?:isode)?\.?\s*\d+|s\d+\s*e\d+|season\s*\d+|owarimonogatari|monogatari|naruto|piece|bleach|jujutsu|frieren|knight|elaina|witch|slime|re:zero|titan|hero|dungeon|isekai|danmachi|sword|art|online|shield|solo|leveling)\b)/i;

  function formatLanguageTag(langCode) {
    if (!langCode || typeof langCode !== 'string') return '';
    const clean = langCode.trim().toLowerCase();
    if (!clean || clean === 'und') return '';
    return ISO_LANG_TAGS[clean] || (clean.length <= 4 ? clean.toUpperCase() : '');
  }

  function formatLabelWithTag(baseName, langCode) {
    const label = (baseName || '').trim();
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

  /**
   * Whether the current media looks like anime, from its title and what the player already knows.
   * @param {string} title
   * @param {{hasChapters?: boolean, hasSegments?: boolean, hasSubtitleCues?: boolean}} [hints]
   */
  function isLikelyAnime(title, hints = {}) {
    const t = String(title || '');
    return ANIME_TITLE_PATTERN.test(t)
      || Boolean(hints.hasChapters)
      || Boolean(hints.hasSegments)
      || Boolean(hints.hasSubtitleCues)
      || /copycat/i.test(t);
  }

  function isDubTitle(title) {
    return /dub/i.test(String(title || ''));
  }

  /**
   * Readable label for an audio track, e.g. "Japanese (Original)", "English (Dub)", "German".
   * @param {string} rawName  container/handler name of the track
   * @param {string} langCode probed or inferred language code
   * @param {number} idx      track position
   * @param {number} totalTracks
   * @param {{isAnime?: boolean, isDub?: boolean}} context
   */
  function resolveAudioTrackLabel(rawName, langCode, idx, totalTracks, context = {}) {
    const isAnime = Boolean(context.isAnime);
    const isDub = Boolean(context.isDub);
    const englishLabel = (isAnime || isDub) ? 'English (Dub)' : 'English';
    const name = rawName || '';
    let lang = (langCode || '').toLowerCase().trim();
    if (!lang || lang === 'und') {
      const inferred = detectLanguageCodeFromTrack(name);
      if (inferred) lang = inferred;
    }
    if (/^(?:jpn|ja)\b/i.test(lang)) return 'Japanese (Original)';
    if (/^(?:eng|en)\b/i.test(lang)) return englishLabel;
    if (/^(?:ger|deu|de)\b/i.test(lang)) return 'German';
    if (/hungarian|magyar|\bhun?\b/i.test(lang)) return 'Hungarian';
    if (/^(?:fra|fre|fr)\b/i.test(lang)) return 'French';
    if (/^(?:spa|es)\b/i.test(lang)) return 'Spanish';
    if (/^(?:ita|it)\b/i.test(lang)) return 'Italian';
    if (/^(?:rus|ru)\b/i.test(lang)) return 'Russian';
    if (/^(?:por|pt)\b/i.test(lang)) return 'Portuguese';
    if (/^(?:pol|pl)\b/i.test(lang)) return 'Polish';
    if (/^(?:tur|tr)\b/i.test(lang)) return 'Turkish';
    if (/^(?:chi|zho|zh)\b/i.test(lang)) return 'Chinese';
    if (/^(?:kor|ko)\b/i.test(lang)) return 'Korean';

    if (/japanese|\bja-jp\b|\bjpn\b/i.test(name)) return 'Japanese (Original)';
    if (/english|\ben-us\b|\beng\b/i.test(name)) return englishLabel;
    if (/hungarian|magyar|\bhun\b/i.test(name)) return 'Hungarian';
    if (/german|deutsch|\b(?:ger|deu)\b/i.test(name)) return 'German';
    if (/french|français|\b(?:fre|fra)\b/i.test(name)) return 'French';
    if (/spanish|español|\bspa\b/i.test(name)) return 'Spanish';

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
  }

  /**
   * Language code for an audio track with no metadata: anime puts Japanese first (English first for dubs).
   */
  function guessAnimeTrackLanguage(idx, context = {}) {
    if (!context.isAnime) return '';
    if (context.isDub) return idx === 0 ? 'eng' : 'jpn';
    return idx === 0 ? 'jpn' : 'eng';
  }

  /**
   * Index of the audio track to switch to on load, or -1.
   * The track name remembered for this session wins over the language preference.
   */
  function pickPreferredAudioIndex(audioTracks, { sessionTrackName = '', preferredLang = 'en' } = {}) {
    if (!Array.isArray(audioTracks) || audioTracks.length === 0 || preferredLang === 'none') return -1;
    if (sessionTrackName) {
      const wanted = String(sessionTrackName).toLowerCase();
      const byName = audioTracks.findIndex((t) => t && t.name && t.name.toLowerCase() === wanted);
      if (byName >= 0) return byName;
    }
    return audioTracks.findIndex((t) => matchesLanguage(t, preferredLang));
  }

  /**
   * Fallback Subtitles: the preferred audio language is missing, so subtitles in that language
   * should be turned on. Only when the file's audio languages are actually known.
   */
  function needsFallbackSubtitles(audioTracks, preferredLang, fallbackEnabled) {
    if (!fallbackEnabled || !preferredLang || preferredLang === 'none') return false;
    if (!Array.isArray(audioTracks) || audioTracks.length === 0) return false;
    if (audioTracks.some((t) => matchesLanguage(t, preferredLang))) return false;
    return audioTracks.length > 1 || audioTracks.some((t) => Boolean(detectLanguageCodeFromTrack(t)));
  }

  /**
   * Whether subtitles start switched on for a newly loaded file: the user's explicit on/off for this
   * session wins, else the "auto-play subtitles" setting; Fallback Subtitles always turn them on.
   * @param {{userExplicitSubState: boolean|null, autoPlaySubtitles: boolean, needsFallback: boolean}} opts
   */
  function wantsSubtitlesOnLoad({ userExplicitSubState = null, autoPlaySubtitles = false, needsFallback = false } = {}) {
    const base = (userExplicitSubState !== null && userExplicitSubState !== undefined)
      ? Boolean(userExplicitSubState)
      : Boolean(autoPlaySubtitles);
    return base || Boolean(needsFallback);
  }

  /**
   * Choose among regular dialogue subtitle tracks: the target language, else English, else the first.
   * Returns the chosen track object, or null.
   */
  function pickDialogueSubtitleTrack(dialogueTracks, targetLang) {
    if (!Array.isArray(dialogueTracks) || dialogueTracks.length === 0) return null;
    if (targetLang && targetLang !== 'none') {
      const match = dialogueTracks.find((s) => matchesLanguage(s, targetLang));
      if (match) return match;
    }
    return dialogueTracks.find((s) => matchesLanguage(s, 'en')) || dialogueTracks[0];
  }

  /**
   * Choose the Inserts/Forced track: the preferred language, else English, else the first.
   */
  function pickForcedSubtitleTrack(forcedTracks, preferredLang) {
    if (!Array.isArray(forcedTracks) || forcedTracks.length === 0) return null;
    let chosen = forcedTracks.find((t) => matchesLanguage(t, preferredLang));
    if (!chosen && preferredLang !== 'en') {
      chosen = forcedTracks.find((t) => matchesLanguage(t, 'en'));
    }
    return chosen || forcedTracks[0];
  }

  /**
   * Language the Inserts/Forced subtitles should follow: the active audio language, unless that
   * is Japanese (original audio needs no inserts in a foreign language), then the subtitle preference.
   * @param {{lang?: string, name?: string}|null} activeAudio
   * @param {string} sessionSubLang
   */
  function resolveForcedSubtitleLanguage(activeAudio, sessionSubLang) {
    let audioLang = '';
    if (activeAudio) {
      const name = activeAudio.name || '';
      if (activeAudio.lang) audioLang = activeAudio.lang.toLowerCase();
      else if (/english|\beng\b|\bdub/i.test(name)) audioLang = 'eng';
      else if (/japanese|\bjpn\b|\borig/i.test(name)) audioLang = 'jpn';
      else if (/german|deutsch|\b(?:ger|deu)\b/i.test(name)) audioLang = 'deu';
      else if (/hungarian|magyar|\bhun\b/i.test(name)) audioLang = 'hun';
    }
    const normAudioLang = audioLang ? (normalizeLangCode(audioLang) || audioLang) : '';
    if (normAudioLang && normAudioLang !== 'ja' && normAudioLang !== 'jpn') {
      return normAudioLang;
    }
    return sessionSubLang || 'en';
  }

  const CopyCatTrackLanguage = {
    LANG_PATTERNS,
    ISO_LANG_TAGS,
    formatLanguageTag,
    formatLabelWithTag,
    detectLanguageCodeFromTrack,
    normalizeLangCode,
    matchesLanguage,
    isLikelyAnime,
    isDubTitle,
    resolveAudioTrackLabel,
    guessAnimeTrackLanguage,
    pickPreferredAudioIndex,
    needsFallbackSubtitles,
    wantsSubtitlesOnLoad,
    pickDialogueSubtitleTrack,
    pickForcedSubtitleTrack,
    resolveForcedSubtitleLanguage
  };

  // Node.js CommonJS export
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = CopyCatTrackLanguage;
  }

  // Browser global export
  if (typeof window !== 'undefined') {
    window.CopyCatTrackLanguage = CopyCatTrackLanguage;
  }
})();
