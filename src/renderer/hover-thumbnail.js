// src/renderer/hover-thumbnail.js
// Seekbar hover preview for CopyCat: frames come from a hidden <video> (local files the browser
// can decode) or from the FFmpeg /api/thumb route (stream mode). Only one seek or fetch runs at a
// time; the newest hover position waits as "pending" and runs when the current one finishes.
// Universal Module Definition: runs in the Node.js test runner and in the Electron renderer.

(() => {
  'use strict';

  const DEBOUNCE_MS = 90;
  const STREAM_STEP_SEC = 0.5;       // stream thumbnails are rounded to half seconds
  const STREAM_REFETCH_MIN_SEC = 1.0; // a pending stream request runs only if it moved at least this far
  const VIDEO_RESEEK_MIN_SEC = 0.15;

  /**
   * @param {object} deps
   * @param {HTMLCanvasElement} deps.canvas preview canvas
   * @param {function(): object|null} deps.getCurrentItem
   * @param {function(): {showHoverThumb: boolean, streamMode: boolean}} deps.getSettings
   * @param {function(item: object, sec: number): string} deps.buildStreamThumbUrl
   * @param {function(): HTMLVideoElement} [deps.createVideo]
   * @param {function(): HTMLImageElement} [deps.createImage]
   * @param {function} [deps.setTimeoutFn]
   * @param {function} [deps.clearTimeoutFn]
   */
  function createHoverThumbnailController(deps) {
    const canvas = deps.canvas;
    const ctx = canvas.getContext('2d');
    const getCurrentItem = deps.getCurrentItem;
    const getSettings = deps.getSettings;
    const buildStreamThumbUrl = deps.buildStreamThumbUrl;
    const setTimeoutFn = deps.setTimeoutFn || setTimeout;
    const clearTimeoutFn = deps.clearTimeoutFn || clearTimeout;

    const thumbVideo = deps.createVideo ? deps.createVideo() : document.createElement('video');
    thumbVideo.muted = true;
    thumbVideo.preload = 'auto';
    thumbVideo.playsInline = true;

    const streamThumbImg = deps.createImage ? deps.createImage() : new Image();
    streamThumbImg.crossOrigin = 'anonymous';

    let thumbSeeking = false;
    let pendingThumbTime = null;
    let streamThumbLoading = false;
    let pendingStreamThumbSec = null;
    let lastStreamThumbSec = -999;
    let debounceTimer = null;

    // When the source changes (next file, autoplay) while a hover seek is in flight, 'seeked'
    // never fires. Without this reset thumbSeeking stayed true and hover thumbnails froze for
    // the rest of the session.
    const resetThumbSeekState = () => {
      thumbSeeking = false;
      pendingThumbTime = null;
    };
    for (const evt of ['emptied', 'loadstart', 'error', 'abort']) {
      thumbVideo.addEventListener(evt, resetThumbSeekState);
    }

    function drawFittedSource(source, sw, sh) {
      const cw = canvas.width;
      const ch = canvas.height;
      ctx.fillStyle = '#090909';
      ctx.fillRect(0, 0, cw, ch);
      if (!sw || !sh) return;
      const scale = Math.min(cw / sw, ch / sh);
      const dw = sw * scale;
      const dh = sh * scale;
      ctx.drawImage(source, (cw - dw) / 2, (ch - dh) / 2, dw, dh);
    }

    function drawPlaceholder(label) {
      const cw = canvas.width;
      const ch = canvas.height;
      ctx.fillStyle = '#0D0D0D';
      ctx.fillRect(0, 0, cw, ch);
      ctx.fillStyle = '#555555';
      ctx.font = '600 11px Segoe UI, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, cw / 2, ch / 2);
    }

    function seekThumbVideo(t) {
      try {
        thumbVideo.currentTime = t;
      } catch {
        thumbSeeking = false;
      }
    }

    thumbVideo.addEventListener('seeked', () => {
      drawFittedSource(thumbVideo, thumbVideo.videoWidth, thumbVideo.videoHeight);
      if (pendingThumbTime !== null && Math.abs(pendingThumbTime - thumbVideo.currentTime) > VIDEO_RESEEK_MIN_SEC) {
        const nextT = pendingThumbTime;
        pendingThumbTime = null;
        seekThumbVideo(nextT);
      } else {
        pendingThumbTime = null;
        thumbSeeking = false;
      }
    });

    function fetchStreamThumb(sec) {
      const item = getCurrentItem();
      if (!item) return;
      streamThumbLoading = true;
      lastStreamThumbSec = sec;
      streamThumbImg.src = buildStreamThumbUrl(item, sec);
    }

    streamThumbImg.addEventListener('load', () => {
      drawFittedSource(streamThumbImg, streamThumbImg.naturalWidth, streamThumbImg.naturalHeight);
      if (pendingStreamThumbSec !== null && Math.abs(pendingStreamThumbSec - lastStreamThumbSec) >= STREAM_REFETCH_MIN_SEC) {
        const nextSec = pendingStreamThumbSec;
        pendingStreamThumbSec = null;
        fetchStreamThumb(nextSec);
      } else {
        pendingStreamThumbSec = null;
        streamThumbLoading = false;
      }
    });

    streamThumbImg.addEventListener('error', () => {
      streamThumbLoading = false;
      pendingStreamThumbSec = null;
    });

    function cancelPending() {
      if (debounceTimer) {
        clearTimeoutFn(debounceTimer);
        debounceTimer = null;
      }
    }

    function executeRequestAt(seconds) {
      const item = getCurrentItem();
      const settings = getSettings();
      if (!item || item.isAudio || !settings.showHoverThumb) return;

      if (settings.streamMode) {
        const rounded = Math.round(seconds / STREAM_STEP_SEC) * STREAM_STEP_SEC;
        if (Math.abs(rounded - lastStreamThumbSec) < STREAM_STEP_SEC) return;
        if (!streamThumbLoading) {
          fetchStreamThumb(rounded);
        } else {
          pendingStreamThumbSec = rounded;
        }
        return;
      }

      if (!thumbVideo.src || thumbVideo.readyState < 1) {
        drawPlaceholder('LOADING...');
        return;
      }
      const clampedT = Math.max(0, Math.min(seconds, (thumbVideo.duration || seconds) - 0.05));
      if (!thumbSeeking) {
        thumbSeeking = true;
        seekThumbVideo(clampedT);
      } else {
        pendingThumbTime = clampedT;
      }
    }

    /** Show the frame at `seconds` (debounced). */
    function requestAt(seconds) {
      const item = getCurrentItem();
      cancelPending();
      if (!item || item.isAudio || !getSettings().showHoverThumb) {
        drawPlaceholder(item?.isAudio ? 'AUDIO TRACK' : 'PREVIEW');
        return;
      }
      debounceTimer = setTimeoutFn(() => {
        debounceTimer = null;
        executeRequestAt(seconds);
      }, DEBOUNCE_MS);
    }

    /** Point the hidden preview video at a new file (null clears it, e.g. audio or stream mode). */
    function setVideoSource(url) {
      if (url) {
        thumbVideo.src = url;
      } else {
        thumbVideo.removeAttribute('src');
      }
    }

    /** Forget the last stream thumbnail position (new stream or new file). */
    function resetStreamPosition() {
      lastStreamThumbSec = -999;
    }

    function getDebugState() {
      return { thumbSeeking, pendingThumbTime, streamThumbLoading, pendingStreamThumbSec, lastStreamThumbSec };
    }

    return {
      thumbVideo,
      requestAt,
      cancelPending,
      setVideoSource,
      resetStreamPosition,
      drawPlaceholder,
      getDebugState
    };
  }

  const CopyCatHoverThumbnail = { createHoverThumbnailController };

  // Node.js CommonJS export
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = CopyCatHoverThumbnail;
  }

  // Browser global export
  if (typeof window !== 'undefined') {
    window.CopyCatHoverThumbnail = CopyCatHoverThumbnail;
  }
})();
