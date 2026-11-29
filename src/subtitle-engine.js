// src/subtitle-engine.js
// Subtitle Parser, Language Detection, Cue Locator & Overlay Engine for CopyCat Media Player
// Universal Module Definition: Runs in Browser / Electron Renderer and Node.js Test Runner

(() => {
  'use strict';

  /**
   * Parse timestamp string to seconds
   * Supports: "00:01:23.456", "00:01:23,456", "01:23.456", "01:23,456"
   * @param {string} str
   * @returns {number}
   */
  function parseTimestampSec(str) {
    if (!str || typeof str !== 'string') return 0;
    const clean = str.trim().replace(',', '.');
    const parts = clean.split(':');
    if (parts.length === 3) {
      return Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2]);
    }
    if (parts.length === 2) {
      return Number(parts[0]) * 60 + Number(parts[1]);
    }
    return 0;
  }

  /**
   * Parse raw SRT, WebVTT, ASS or SSA subtitle string into sorted array of cue objects
   * @param {string} rawText
   * @returns {Array<{start: number, end: number, text: string}>}
   */
  function parseSubtitles(rawText) {
    if (!rawText || typeof rawText !== 'string') return [];
    const normalized = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

    // Fast check for ASS / SSA subtitle format
    if (/^Dialogue:\s*/m.test(normalized) || normalized.includes('[Events]')) {
      const lines = normalized.split('\n');
      const cues = [];
      let formatFields = null;

      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith('Format:')) {
          const colonIdx = trimmed.indexOf(':');
          formatFields = trimmed.slice(colonIdx + 1).split(',').map((f) => f.trim().toLowerCase());
          continue;
        }
        if (!trimmed.startsWith('Dialogue:')) continue;
        const colonIdx = trimmed.indexOf(':');
        const rest = trimmed.slice(colonIdx + 1).trim();
        const parts = rest.split(',');
        if (parts.length < 3) continue;

        let startIdx = 1;
        let endIdx = 2;
        let textIdx = 9;

        if (formatFields) {
          const s = formatFields.indexOf('start');
          const e = formatFields.indexOf('end');
          const t = formatFields.indexOf('text');
          if (s !== -1) startIdx = s;
          if (e !== -1) endIdx = e;
          if (t !== -1) textIdx = t;
        }

        if (parts.length <= textIdx) continue;
        const start = parseTimestampSec(parts[startIdx]);
        const end = parseTimestampSec(parts[endIdx]);
        const textPart = parts.slice(textIdx).join(',')
          .replace(/\{[^}]*\}/g, '')
          .replace(/\\N/gi, '\n')
          .replace(/\\n/g, '\n')
          .replace(/<[^>]+>/g, '')
          .trim();

        if (textPart && end > start) {
          cues.push({ start, end, text: textPart });
        }
      }
      cues.sort((a, b) => a.start - b.start);
      if (cues.length > 0) return cues;
    }

    const blocks = normalized.split(/\n\s*\n/);
    const cues = [];

    for (const block of blocks) {
      const lines = block.trim().split('\n');
      if (!lines.length) continue;
      const arrowIdx = lines.findIndex((l) => l.includes('-->'));
      if (arrowIdx === -1) continue;

      const timeLine = lines[arrowIdx];
      const [startStr, endPart] = timeLine.split('-->');
      if (!startStr || !endPart) continue;
      const endStr = endPart.trim().split(/\s+/)[0];

      const start = parseTimestampSec(startStr);
      const end = parseTimestampSec(endStr);
      const textLines = lines
        .slice(arrowIdx + 1)
        .map((l) => l.replace(/<[^>]+>/g, '').trim())
        .filter(Boolean);

      if (textLines.length && end > start) {
        cues.push({ start, end, text: textLines.join('\n') });
      }
    }
    cues.sort((a, b) => a.start - b.start);
    return cues;
  }

  /**
   * Fast client-side subtitle text language detector
   * @param {string} text
   * @returns {{name: string, lang: string}|null}
   */
  function detectSubtitleLanguage(text) {
    if (!text || typeof text !== 'string') return null;
    const clean = text
      .replace(/^WEBVTT[^\r\n]*\r?\n+/i, '')
      .replace(/\d\d:\d\d(?::\d\d)?(?:\.\d+)?\s*-->\s*\d\d:\d\d(?::\d\d)?(?:\.\d+)?/g, '')
      .replace(/<[^>]+>/g, '')
      .slice(0, 15000);

    if (/[\u0e00-\u0e7f]/.test(clean)) return { name: 'Thai', lang: 'tha' };
    if (/[\u3040-\u30ff]/.test(clean)) return { name: 'Japanese', lang: 'jpn' };
    if (/[\uac00-\ud7af]/.test(clean)) return { name: 'Korean', lang: 'kor' };
    if (/[\u0400-\u04ff]/.test(clean)) return { name: 'Russian', lang: 'rus' };
    if (/[\u0600-\u06ff]/.test(clean)) return { name: 'Arabic', lang: 'ara' };
    if (/[\u4e00-\u9fa5]/.test(clean)) return { name: 'Chinese', lang: 'chi' };

    const huMatches = (clean.match(/\b(hogy|nem|egy|van|volt|lesz|mert|csak|még|már|vagy|mint|kell|tudom|lehet|ebben|abban|akkor|most|mindig|nagyon|után|senki|semmi|köszönöm|szépen|itt|ott|igen|miért|mikor|hogyan|velük|velem|nekem|neked|jó|rossz)\b/gi) || []).length;
    const idMatches = (clean.match(/\b(yang|dan|di|ini|itu|tidak|ada|dari|untuk|kamu|aku|dia|kita|mereka|bisa|sudah|dengan|akan|apa|pada|saya|kau|kami|jangan|bukan)\b/gi) || []).length;
    const deMatches = (clean.match(/\b(und|der|die|das|ich|nicht|sie|ein|eine|ist|wir|haben|mit|dem|den|aber|wie|dass|sich|oder|wenn)\b/gi) || []).length;
    const esMatches = (clean.match(/\b(que|de|no|el|la|es|un|una|los|las|por|con|para|yo|pero|está|como|más|este|esta)\b/gi) || []).length;
    const frMatches = (clean.match(/\b(que|de|ne|pas|le|la|les|un|une|est|et|des|en|du|pour|avec|dans|mais|elle|nous)\b/gi) || []).length;
    const itMatches = (clean.match(/\b(che|di|non|il|la|un|una|per|con|sono|ma|questo|questa|come|cosa|tutto|anche)\b/gi) || []).length;
    const ptMatches = (clean.match(/\b(que|não|os|as|um|uma|com|para|por|em|este|esta|você|isso|mas|então|muito)\b/gi) || []).length;
    const plMatches = (clean.match(/\b(nie|to|że|się|na|jest|jak|co|tak|ale|tylko|czy|już|mnie|bardzo|kiedy)\b/gi) || []).length;
    const trMatches = (clean.match(/\b(bir|ve|bu|için|değil|ama|çok|ne|var|ben|sen|gibi|daha|bana|sana|olan)\b/gi) || []).length;
    const nlMatches = (clean.match(/\b(het|een|van|dat|niet|ik|je|en|op|voor|met|zijn|maar|wat|als|naar|heb)\b/gi) || []).length;
    const enMatches = (clean.match(/\b(the|and|you|that|was|for|are|with|his|they|this|have|from|one|had|not|but|what|all|were|when|your|can|there|out|about)\b/gi) || []).length;

    const scores = [
      { name: 'Hungarian', lang: 'hun', score: huMatches },
      { name: 'English', lang: 'eng', score: enMatches },
      { name: 'Indonesian', lang: 'ind', score: idMatches },
      { name: 'German', lang: 'ger', score: deMatches },
      { name: 'Spanish', lang: 'spa', score: esMatches },
      { name: 'French', lang: 'fra', score: frMatches },
      { name: 'Italian', lang: 'ita', score: itMatches },
      { name: 'Portuguese', lang: 'por', score: ptMatches },
      { name: 'Polish', lang: 'pol', score: plMatches },
      { name: 'Turkish', lang: 'tur', score: trMatches },
      { name: 'Dutch', lang: 'nld', score: nlMatches }
    ].sort((a, b) => b.score - a.score);

    if (scores[0] && scores[0].score >= 2) {
      return { name: scores[0].name, lang: scores[0].lang };
    }
    return null;
  }

  /**
   * Apply font, color, and background styling to subtitle overlay DOM element
   * @param {HTMLElement} overlayEl
   * @param {Object} options { font, color, bgStyle, sizePx }
   */
  function applySubtitleAppearance(overlayEl, options = {}) {
    if (!overlayEl || !overlayEl.style) return;
    const font = options.font || "'Segoe UI Variable Text', system-ui, sans-serif";
    const color = options.color || '#FFFFFF';
    const bgStyle = options.bgStyle || 'shadow';
    const sizePx = typeof options.sizePx === 'number' ? options.sizePx : 28;

    overlayEl.style.fontFamily = font;
    overlayEl.style.color = color;
    overlayEl.style.fontSize = `${sizePx}px`;

    overlayEl.classList.remove('style-shadow', 'style-box-translucent', 'style-box-solid');
    overlayEl.classList.add(`style-${bgStyle}`);
  }

  /**
   * Render subtitle density blocks onto the timeline seekbar container
   * @param {HTMLElement} containerEl
   * @param {Array<{start: number, end: number}>} cues
   * @param {number} duration
   * @param {number} offsetMs
   */
  function renderSubtitleBlocks(containerEl, cues, duration, offsetMs = 0) {
    if (!containerEl) return;
    containerEl.innerHTML = '';
    if (!Array.isArray(cues) || !cues.length || !Number.isFinite(duration) || duration <= 0) {
      return;
    }
    if (typeof document === 'undefined') return;

    const frag = document.createDocumentFragment();
    const step = Math.max(1, Math.ceil(cues.length / 260));
    for (let i = 0; i < cues.length; i += step) {
      const cue = cues[i];
      const s = Math.max(0, cue.start + offsetMs / 1000);
      const e = Math.min(duration, cue.end + offsetMs / 1000);
      if (e <= s || s >= duration) continue;
      const seg = document.createElement('div');
      seg.className = 'sub-block-seg';
      seg.style.left = `${(s / duration) * 100}%`;
      seg.style.width = `${Math.max(0.35, ((e - s) / duration) * 100)}%`;
      frag.appendChild(seg);
    }
    containerEl.appendChild(frag);
  }

  /**
   * SubtitleEngine stateful controller managing cues, overlay DOM, and active time updates
   */
  class SubtitleEngine {
    constructor(options = {}) {
      this.overlay = options.overlay || null;
      this.seekbarBlocks = options.seekbarBlocks || null;
      this.subCues = [];
      this.forcedSubCues = [];
      this.subOffsetMs = 0;
      this.subEnabled = false;
      this.showForcedSubtitles = true;
      this.lastActiveCue = null;
      this.settings = {
        font: "'Segoe UI Variable Text', system-ui, sans-serif",
        color: '#FFFFFF',
        bgStyle: 'shadow',
        sizePx: 28
      };
    }

    setElements(overlay, seekbarBlocks) {
      if (overlay) this.overlay = overlay;
      if (seekbarBlocks) this.seekbarBlocks = seekbarBlocks;
    }

    loadCues(rawText) {
      this.subCues = parseSubtitles(rawText);
      this.lastActiveCue = null;
      return this.subCues;
    }

    loadForcedCues(rawText) {
      this.forcedSubCues = parseSubtitles(rawText);
      this.lastActiveCue = null;
      return this.forcedSubCues;
    }

    clear() {
      this.subCues = [];
      this.forcedSubCues = [];
      this.lastActiveCue = null;
      this.subOffsetMs = 0;
      if (this.overlay) {
        this.overlay.classList.remove('visible');
        this.overlay.textContent = '';
      }
      if (this.seekbarBlocks) {
        this.seekbarBlocks.innerHTML = '';
      }
    }

    applyAppearance(settings = {}) {
      this.settings = { ...this.settings, ...settings };
      applySubtitleAppearance(this.overlay, this.settings);
    }

    renderSeekbarBlocks(duration) {
      if (!this.subEnabled || !this.subCues.length) {
        if (this.seekbarBlocks) this.seekbarBlocks.innerHTML = '';
        return;
      }
      renderSubtitleBlocks(this.seekbarBlocks, this.subCues, duration, this.subOffsetMs);
    }

    updateActiveCue(currentTime) {
      if (!this.overlay) return null;
      const t = currentTime - this.subOffsetMs / 1000;
      const stateObj = {
        subEnabled: this.subEnabled,
        subCues: this.subCues,
        forcedSubCues: this.forcedSubCues,
        settings: { showForcedSubtitles: this.showForcedSubtitles }
      };

      let active = null;
      const helpers = (typeof window !== 'undefined' ? (window.CopyCatHelpers || window.VLC_HELPERS) : null) ||
                      (typeof module !== 'undefined' ? require('./renderer-helpers') : null);
      if (helpers && helpers.resolveActiveCue) {
        active = helpers.resolveActiveCue(stateObj, t);
      } else {
        if (this.subEnabled && this.subCues.length > 0) {
          active = this.subCues.find((c) => t >= c.start && t <= c.end) || null;
        }
        if (!active && this.showForcedSubtitles && this.forcedSubCues.length > 0) {
          active = this.forcedSubCues.find((c) => t >= c.start && t <= c.end) || null;
        }
      }

      if (active === this.lastActiveCue) {
        return active;
      }
      this.lastActiveCue = active;

      if (active) {
        if (this.overlay.style.display === 'none') {
          this.overlay.style.display = 'block';
        }
        this.overlay.textContent = active.text;
        this.overlay.classList.add('visible');
      } else {
        this.overlay.classList.remove('visible');
        this.overlay.textContent = '';
      }
      return active;
    }
  }

  const CopyCatSubtitleEngine = {
    parseTimestampSec,
    parseSubtitles,
    detectSubtitleLanguage,
    applySubtitleAppearance,
    renderSubtitleBlocks,
    SubtitleEngine,
    createSubtitleEngine: (options) => new SubtitleEngine(options)
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = CopyCatSubtitleEngine;
  }
  if (typeof window !== 'undefined') {
    window.CopyCatSubtitleEngine = CopyCatSubtitleEngine;
  }
})();
