// src/chapter-engine.js
// Timeline Chapter Markers, Segment Classification, AniSkip Engine & Skip Undo Actions for CopyCat Media Player
// Universal Module Definition: Runs in Browser / Electron Renderer and Node.js Test Runner

(() => {
  'use strict';

  let lastSkippedUndoRecord = null;
  let isSkipPromptVisible = false;

  /**
   * Formats seconds into HH:MM:SS or MM:SS
   * @param {number} sec
   * @param {boolean} [forceHours=false]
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
   * Classifies encoded or detected chapters into Opening, Ending, Credits, and After-Credits segments
   * @param {Array<{start: number, end: number, title?: string}>} chapters
   * @param {number} [duration=0]
   * @param {object} [item=null]
   * @returns {Array<object>}
   */
  function classifySegments(chapters = [], duration = 0, item = null) {
    const segments = [];
    const dur = duration > 0 ? duration : 0;

    if (!Array.isArray(chapters) || chapters.length === 0) {
      return segments;
    }

    const opRegex = /(^|\b|_)(op|opening|intro|theme)(\b|_|\d|$)/i;
    const edRegex = /(^|\b|_)(ed|ending|outro|credits?|closing)(\b|_|\d|$)/i;
    const postCreditsRegex = /(^|\b|_)(preview|after[- _]?credits?|post[- _]?credits?|stinger|epilogue|next\s*episode|omake)(\b|_|\d|$)/i;
    const genericChapterRegex = /^chapter\s*\d+$/i;

    let foundOp = false;
    let foundEd = false;

    // 1. Explicit chapter title matching
    for (let i = 0; i < chapters.length; i++) {
      const ch = chapters[i];
      const title = (ch.title || '').trim();

      if (!foundOp && !postCreditsRegex.test(title) && opRegex.test(title)) {
        foundOp = true;
        segments.push({
          id: `op_${i}`,
          index: i,
          type: 'opening',
          label: title || 'Opening',
          start: ch.start,
          end: ch.end,
          skipTarget: ch.end,
          hasAfterCredits: false
        });
        continue;
      }

      if (!foundEd && !postCreditsRegex.test(title) && edRegex.test(title)) {
        foundEd = true;
        const nextCh = chapters[i + 1];
        let hasAfter = false;
        let target = ch.end;

        if (nextCh && (dur <= 0 || nextCh.start < dur - 4)) {
          const nextTitle = nextCh.title || '';
          const isNextPostCredits = postCreditsRegex.test(nextTitle);
          if (isNextPostCredits || !edRegex.test(nextTitle)) {
            hasAfter = true;
            target = nextCh.start;
          }
        }

        segments.push({
          id: `ed_${i}`,
          index: i,
          type: title.toLowerCase().includes('credit') ? 'credits' : 'ending',
          label: title || 'Ending',
          start: ch.start,
          end: ch.end,
          skipTarget: target,
          hasAfterCredits: hasAfter
        });
        continue;
      }
    }

    // 2. Generic anime chapter patterns (e.g. Chapter 1, Chapter 2... where OP/ED are standard ~90s)
    if (!foundOp || !foundEd) {
      for (let i = 0; i < chapters.length; i++) {
        const ch = chapters[i];
        const title = (ch.title || '').trim();
        const isGeneric = !title || genericChapterRegex.test(title);
        const chDur = ch.end - ch.start;

        if (!foundOp && isGeneric && chDur >= 75 && chDur <= 105 && ch.start <= 360) {
          foundOp = true;
          segments.push({
            id: `op_gen_${i}`,
            index: i,
            type: 'opening',
            label: 'Opening',
            start: ch.start,
            end: ch.end,
            skipTarget: ch.end,
            hasAfterCredits: false
          });
        }

        if (!foundEd && isGeneric && chDur >= 75 && chDur <= 105 && dur > 600 && ch.start >= dur - 420) {
          foundEd = true;
          const nextCh = chapters[i + 1];
          let hasAfter = false;
          let target = ch.end;
          if (nextCh && nextCh.start < dur - 4) {
            hasAfter = true;
            target = nextCh.start;
          }
          segments.push({
            id: `ed_gen_${i}`,
            index: i,
            type: 'ending',
            label: 'Ending',
            start: ch.start,
            end: ch.end,
            skipTarget: target,
            hasAfterCredits: hasAfter
          });
        }
      }
    }

    segments.sort((a, b) => a.start - b.start);
    return segments;
  }

  /**
   * Finds the chapter at the specified timestamp
   * @param {Array<{start: number, end: number, title?: string}>} chapters
   * @param {number} time
   * @returns {object|null}
   */
  function findChapterAtTime(chapters, time) {
    if (!Array.isArray(chapters) || !Number.isFinite(time) || time < 0) return null;
    for (let i = 0; i < chapters.length; i++) {
      const ch = chapters[i];
      const end = typeof ch.end === 'number' ? ch.end : Infinity;
      if (time >= ch.start && time < end) {
        return ch;
      }
    }
    return null;
  }

  /**
   * Resolves adjacent chapter based on current playback time and direction
   * @param {Array<{start: number, end: number, title?: string}>} chapters
   * @param {number} time
   * @param {'next'|'prev'} direction
   * @returns {object|null}
   */
  function getAdjacentChapter(chapters, time, direction = 'next') {
    if (!Array.isArray(chapters) || chapters.length === 0) return null;
    const cur = Number.isFinite(time) ? time : 0;

    if (direction === 'next') {
      return chapters.find((c) => c.start > cur + 0.5) || null;
    }

    if (direction === 'prev') {
      const prevChapters = chapters.filter((c) => c.start < cur - 1.5);
      if (prevChapters.length > 0) {
        return prevChapters[prevChapters.length - 1];
      }
      if (cur > 0) {
        return { start: 0, title: 'Start of video' };
      }
      return null;
    }

    return null;
  }

  /**
   * High-level chapter seek navigation (next, previous, or index)
   * @param {Array} chapters
   * @param {'next'|'prev'|number|object} target
   * @param {object} context { getCurrentTime, getDuration, seekToSeconds, seekRelative, showToast, formatTime }
   * @returns {object|null}
   */
  function seekToChapter(chapters, target, context = {}) {
    const timeFn = context.formatTime || formatTime;
    const getCur = context.getCurrentTime || (() => 0);
    const getDur = context.getDuration || (() => 0);
    const seekTo = context.seekToSeconds || (() => {});
    const seekRel = context.seekRelative || (() => {});
    const toast = context.showToast || (() => {});

    const cur = getCur();
    const dur = getDur();

    if (!Array.isArray(chapters) || chapters.length === 0) {
      if (target === 'next') seekRel(30);
      else if (target === 'prev') seekRel(-30);
      return null;
    }

    if (target === 'next') {
      const nextCh = getAdjacentChapter(chapters, cur, 'next');
      if (nextCh) {
        seekTo(nextCh.start, true);
        toast(`Chapter: ${nextCh.title || timeFn(nextCh.start, dur >= 3600)}`);
        return nextCh;
      }
      toast('End of chapters');
      return null;
    }

    if (target === 'prev') {
      const prevCh = getAdjacentChapter(chapters, cur, 'prev');
      if (prevCh) {
        seekTo(prevCh.start, true);
        toast(prevCh.start === 0 && !prevCh.title ? 'Start of video' : `Chapter: ${prevCh.title || timeFn(prevCh.start, dur >= 3600)}`);
        return prevCh;
      }
      seekTo(0, true);
      toast('Start of video');
      return { start: 0, title: 'Start of video' };
    }

    if (typeof target === 'number') {
      if (target >= 0 && target < chapters.length) {
        const ch = chapters[target];
        seekTo(ch.start, true);
        toast(`Chapter: ${ch.title || timeFn(ch.start, dur >= 3600)}`);
        return ch;
      }
    } else if (typeof target === 'object' && target !== null && typeof target.start === 'number') {
      seekTo(target.start, true);
      toast(`Chapter: ${target.title || timeFn(target.start, dur >= 3600)}`);
      return target;
    }

    return null;
  }

  /**
   * Pure evaluation of segment skipping decision matrix
   * @param {Array<object>} segments
   * @param {number} cur Current playback timestamp
   * @param {number} dur Media duration
   * @param {object} [options] { skipMode, lastSkippedSegmentId }
   * @returns {{ active: boolean, segment: object|null, action: 'none'|'prompt'|'skip', targetTime: number, isEndingOrCredits: boolean, hasAfterCredits: boolean, alreadySkipped: boolean }}
   */
  function evaluateSegmentSkip(segments, cur, dur, options = {}) {
    const skipMode = options.skipMode || 'prompt';
    const lastSkippedId = options.lastSkippedSegmentId || null;

    if (!Array.isArray(segments) || segments.length === 0 || !Number.isFinite(dur) || dur <= 0) {
      return {
        active: false,
        segment: null,
        action: 'none',
        targetTime: 0,
        isEndingOrCredits: false,
        hasAfterCredits: false,
        alreadySkipped: false
      };
    }

    const activeSeg = segments.find((s) => cur >= s.start && cur < (s.end - 0.25));

    if (!activeSeg) {
      return {
        active: false,
        segment: null,
        action: 'none',
        targetTime: 0,
        isEndingOrCredits: false,
        hasAfterCredits: false,
        alreadySkipped: false
      };
    }

    const isEndingOrCredits = activeSeg.type === 'ending' || activeSeg.type === 'credits';
    const hasAfterCredits = Boolean(activeSeg.hasAfterCredits);
    const targetTime = typeof activeSeg.skipTarget === 'number' ? activeSeg.skipTarget : activeSeg.end;

    if (lastSkippedId === activeSeg.id) {
      return {
        active: true,
        segment: activeSeg,
        action: 'none',
        targetTime,
        isEndingOrCredits,
        hasAfterCredits,
        alreadySkipped: true
      };
    }

    if (skipMode === 'never') {
      return {
        active: true,
        segment: activeSeg,
        action: 'none',
        targetTime,
        isEndingOrCredits,
        hasAfterCredits,
        alreadySkipped: false
      };
    }

    if (skipMode === 'skip_all') {
      return {
        active: true,
        segment: activeSeg,
        action: 'skip',
        targetTime,
        isEndingOrCredits,
        hasAfterCredits,
        alreadySkipped: false
      };
    }

    if (skipMode === 'skip_ending') {
      if (isEndingOrCredits) {
        return {
          active: true,
          segment: activeSeg,
          action: 'skip',
          targetTime,
          isEndingOrCredits,
          hasAfterCredits,
          alreadySkipped: false
        };
      }
      if (activeSeg.type === 'opening') {
        return {
          active: true,
          segment: activeSeg,
          action: 'prompt',
          targetTime,
          isEndingOrCredits: false,
          hasAfterCredits: false,
          alreadySkipped: false
        };
      }
      return {
        active: true,
        segment: activeSeg,
        action: 'none',
        targetTime,
        isEndingOrCredits: false,
        hasAfterCredits: false,
        alreadySkipped: false
      };
    }

    if (skipMode === 'prompt') {
      return {
        active: true,
        segment: activeSeg,
        action: 'prompt',
        targetTime,
        isEndingOrCredits,
        hasAfterCredits,
        alreadySkipped: false
      };
    }

    return {
      active: true,
      segment: activeSeg,
      action: 'prompt',
      targetTime,
      isEndingOrCredits,
      hasAfterCredits,
      alreadySkipped: false
    };
  }

  /**
   * Positions the skip segment prompt button right above the seekbar track
   * @param {HTMLElement} btnEl
   * @param {HTMLElement} seekbarTrackEl
   * @param {HTMLElement} stageEl
   */
  function updateSkipSegmentPosition(btnEl, seekbarTrackEl, stageEl) {
    if (!btnEl || !seekbarTrackEl || !stageEl) return;
    try {
      const seekbarRect = seekbarTrackEl.getBoundingClientRect();
      const stageRect = stageEl.getBoundingClientRect();
      const leftOffset = seekbarRect.left - stageRect.left;
      if (Number.isFinite(leftOffset)) {
        btnEl.style.left = `${Math.round(Math.max(16, leftOffset))}px`;
      }
    } catch {}
  }

  /**
   * Displays the on-screen skip prompt button for the active segment
   * @param {object} elements
   * @param {object} state
   * @param {object} seg
   */
  function showSkipSegmentPrompt(elements, state, seg) {
    if (!elements || !state || !seg) return;
    if (state.activeSkipSegment && state.activeSkipSegment.id === seg.id && isSkipPromptVisible) {
      return;
    }
    state.activeSkipSegment = seg;
    if (!elements.btnSkipSegment) return;

    let targetText = 'Skip Segment';
    if (seg.hasAfterCredits) {
      targetText = 'Jump to After-Credits';
    } else if (seg.type === 'opening') {
      targetText = 'Skip Opening';
    } else if (seg.type === 'ending') {
      targetText = 'Skip Ending';
    } else if (seg.type === 'credits') {
      targetText = 'Skip Credits';
    } else if (seg.label) {
      targetText = `Skip ${seg.label}`;
    }

    if (elements.skipSegmentLabel && elements.skipSegmentLabel.textContent !== targetText) {
      elements.skipSegmentLabel.textContent = targetText;
    }

    updateSkipSegmentPosition(elements.btnSkipSegment, elements.seekbarTrack, elements.videoStage);

    if (!isSkipPromptVisible) {
      elements.btnSkipSegment.classList.remove('hidden');
      isSkipPromptVisible = true;
    }
  }

  /**
   * Hides the on-screen skip prompt button
   * @param {object} elements
   * @param {object} state
   */
  function hideSkipSegmentPrompt(elements, state) {
    if (!elements || !state) return;
    if (!isSkipPromptVisible && state.activeSkipSegment === null) return;
    state.activeSkipSegment = null;
    isSkipPromptVisible = false;
    if (elements.btnSkipSegment) {
      elements.btnSkipSegment.classList.add('hidden');
    }
  }

  /**
   * Shows a notification toast with an optional Undo action button
   * @param {object} segment
   * @param {number} fromTime
   * @param {number} toTime
   * @param {object} context
   */
  function showSkipToastWithUndo(segment, fromTime, toTime, context = {}) {
    const st = context.state || {};
    const record = {
      segment,
      fromTime,
      toTime,
      timestamp: Date.now()
    };
    lastSkippedUndoRecord = record;
    st.lastSkippedSegmentUndo = record;

    let msg = 'Skipped Segment';
    if (segment.hasAfterCredits) {
      msg = 'Jumped to After-Credits Scene';
    } else if (segment.type === 'opening') {
      msg = 'Skipped Opening';
    } else if (segment.type === 'ending') {
      msg = 'Skipped Ending';
    } else if (segment.label) {
      msg = `Skipped ${segment.label}`;
    }

    if (typeof context.showToast === 'function') {
      context.showToast(msg, {
        actionText: 'Undo',
        onAction: () => undoSegmentSkip(context)
      });
    }
  }

  /**
   * Undoes the last skipped segment, jumping back to the pre-skip timestamp
   * @param {object} context
   * @returns {boolean}
   */
  function undoSegmentSkip(context = {}) {
    const st = context.state || {};
    const record = st.lastSkippedSegmentUndo || lastSkippedUndoRecord;
    if (!record || !Number.isFinite(record.fromTime)) return false;

    const timeFn = context.formatTime || formatTime;
    const seekTo = context.seekToSeconds || (() => {});
    const toast = context.showToast || (() => {});

    seekTo(record.fromTime, true);
    st.lastSkippedSegmentId = null;
    st.lastSkippedSegmentUndo = null;
    lastSkippedUndoRecord = null;

    toast(`Undid skip (returned to ${timeFn(record.fromTime)})`);
    return true;
  }

  /**
   * Periodic segment skip inspector invoked on video timeupdate
   * @param {number} cur
   * @param {number} dur
   * @param {object} context
   */
  function checkSegmentSkip(cur, dur, context = {}) {
    const elements = context.elements || {};
    const state = context.state || {};
    const seekTo = context.seekToSeconds || (() => {});
    const pause = context.pauseMedia || (() => {});
    const playNext = context.playNext || (() => {});
    const showToast = context.showToast || (() => {});
    const updateUI = context.updateTransportUI || (() => {});
    const pushStatus = context.pushPlayerStatus || (() => {});

    const evalResult = evaluateSegmentSkip(state.currentSegments, cur, dur, {
      skipMode: state.skipMode,
      lastSkippedSegmentId: state.lastSkippedSegmentId
    });

    if (!evalResult.active) {
      hideSkipSegmentPrompt(elements, state);
      if (state.lastSkippedSegmentId && Array.isArray(state.currentSegments)) {
        const skippedSeg = state.currentSegments.find((s) => s.id === state.lastSkippedSegmentId);
        if (!skippedSeg || cur > skippedSeg.end + 2 || cur < skippedSeg.start - 2) {
          state.lastSkippedSegmentId = null;
        }
      }
      return;
    }

    if (evalResult.alreadySkipped) {
      return;
    }

    if (evalResult.action === 'none') {
      hideSkipSegmentPrompt(elements, state);
      return;
    }

    if (evalResult.action === 'prompt') {
      showSkipSegmentPrompt(elements, state, evalResult.segment);
      return;
    }

    if (evalResult.action === 'skip') {
      state.lastSkippedSegmentId = evalResult.segment.id;
      hideSkipSegmentPrompt(elements, state);

      const target = evalResult.targetTime;
      if (target >= dur - 1 && !evalResult.hasAfterCredits) {
        if (state.stopAfterCurrent) {
          state.stopAfterCurrent = false;
          pause();
          seekTo(dur, false, true);
          showToast('Playback stopped (Stop After Episode)');
          updateUI();
          pushStatus();
        } else {
          playNext();
        }
      } else {
        seekTo(target, true, true);
        showSkipToastWithUndo(evalResult.segment, cur, target, context);
      }
    }
  }

  /**
   * Executes immediate skip for active or current segment (e.g. Tab hotkey or button click)
   * @param {object} context
   */
  function triggerCurrentSegmentSkip(context = {}) {
    const elements = context.elements || {};
    const state = context.state || {};
    const cur = typeof context.getCurrentTime === 'function' ? context.getCurrentTime() : 0;
    const dur = typeof context.getDuration === 'function' ? context.getDuration() : 0;
    const seekTo = context.seekToSeconds || (() => {});
    const pause = context.pauseMedia || (() => {});
    const playNext = context.playNext || (() => {});
    const showToast = context.showToast || (() => {});
    const updateUI = context.updateTransportUI || (() => {});
    const pushStatus = context.pushPlayerStatus || (() => {});
    const markWatched = context.markQueueItemWatched || (() => {});

    let seg = state.activeSkipSegment;
    if (!seg && state.currentSegments && state.currentSegments.length > 0) {
      seg = state.currentSegments.find((s) => cur >= s.start && cur < s.end);
    }

    if (!seg) {
      seekToChapter(state.currentChapters, 'next', context);
      return;
    }

    state.lastSkippedSegmentId = seg.id;
    hideSkipSegmentPrompt(elements, state);

    const target = typeof seg.skipTarget === 'number' ? seg.skipTarget : (typeof seg.end === 'number' ? seg.end : 0);
    if (state.playbackSource === 'queue' && state.currentItem && state.currentItem.filePath) {
      if (seg.type === 'ending' || seg.type === 'credits' || target >= dur - 1) {
        markWatched(state.currentItem.filePath);
      }
    }

    if (target >= dur - 1 && !seg.hasAfterCredits) {
      if (state.stopAfterCurrent) {
        state.stopAfterCurrent = false;
        pause();
        seekTo(dur, false, true);
        showToast('Playback stopped (Stop After Episode)');
        updateUI();
        pushStatus();
      } else {
        playNext();
      }
    } else {
      seekTo(target, true, true);
      showSkipToastWithUndo(seg, cur, target, context);
    }
  }

  /**
   * Renders chapter ticks and AniSkip segment zones on the seekbar container
   * @param {HTMLElement} seekbarChaptersEl
   * @param {Array} chapters
   * @param {Array} segments
   * @param {number} duration
   * @param {object} [options] { onSeek, formatTime }
   */
  function renderChapterMarkersOnSeekbar(seekbarChaptersEl, chapters, segments, duration, options = {}) {
    if (!seekbarChaptersEl) return;
    seekbarChaptersEl.innerHTML = '';
    const dur = Number.isFinite(duration) ? duration : 0;
    if (dur <= 0) return;

    const timeFn = options.formatTime || formatTime;
    const onSeek = options.onSeek || (() => {});
    const toast = options.showToast || (() => {});
    const frag = document.createDocumentFragment();

    // Render chapters if present
    if (Array.isArray(chapters) && chapters.length > 1) {
      chapters.forEach((ch, idx) => {
        if (idx === 0 && ch.start === 0) return;
        const pct = Math.max(0, Math.min(100, (ch.start / dur) * 100));
        const tick = document.createElement('div');
        tick.className = 'seekbar-chapter-tick';
        tick.style.left = `${pct}%`;
        tick.title = `${ch.title ? ch.title + ' — ' : ''}${timeFn(ch.start, dur >= 3600)}`;
        tick.addEventListener('click', (e) => {
          e.stopPropagation();
          onSeek(ch.start, true);
          toast(`Chapter: ${ch.title || timeFn(ch.start, dur >= 3600)}`);
        });
        frag.appendChild(tick);
      });
    }

    // Render segment highlight zones
    if (Array.isArray(segments) && segments.length > 0) {
      segments.forEach((seg) => {
        const leftPct = Math.max(0, Math.min(100, (seg.start / dur) * 100));
        const widthPct = Math.max(0.5, Math.min(100 - leftPct, ((seg.end - seg.start) / dur) * 100));
        const zone = document.createElement('div');
        zone.className = `seekbar-segment-zone seg-${seg.type}`;
        zone.style.left = `${leftPct}%`;
        zone.style.width = `${widthPct}%`;
        zone.title = `${seg.label}: ${timeFn(seg.start, dur >= 3600)} - ${timeFn(seg.end, dur >= 3600)}`;
        frag.appendChild(zone);
      });
    }

    seekbarChaptersEl.appendChild(frag);
  }

  const CopyCatChapterEngine = {
    formatTime,
    classifySegments,
    findChapterAtTime,
    getAdjacentChapter,
    seekToChapter,
    evaluateSegmentSkip,
    updateSkipSegmentPosition,
    showSkipSegmentPrompt,
    hideSkipSegmentPrompt,
    showSkipToastWithUndo,
    undoSegmentSkip,
    checkSegmentSkip,
    triggerCurrentSegmentSkip,
    renderChapterMarkersOnSeekbar
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = CopyCatChapterEngine;
  }
  if (typeof window !== 'undefined') {
    window.CopyCatChapterEngine = CopyCatChapterEngine;
  }
})();
