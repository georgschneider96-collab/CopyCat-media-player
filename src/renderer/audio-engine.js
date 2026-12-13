// src/renderer/audio-engine.js
// Web Audio API DSP Subsystem for CopyCat Media Player
// Universal Module Definition: Runs in Browser / Electron Renderer and Node.js Test Runner

(() => {
  'use strict';

  const EQ_PRESETS = {
    flat:   [0, 0, 0],
    bass:   [7.5, 0.5, 1.5],
    cinema: [5.5, -1.0, 4.0],
    vocal:  [-2.5, 5.5, 2.0],
    night:  [-4.5, 2.0, -3.0]
  };

  class AudioEngine {
    constructor(options = {}) {
      this.video = options.video || null;
      this.canvas = options.canvas || null;
      this.audioCtx = null;
      this.source = null;
      this.bass = null;
      this.mid = null;
      this.treble = null;
      this.compressorNode = null;
      this.delayNode = null;
      this.analyserNode = null;
      this.gainNode = null;
      this.limiterNode = null;
      this.softClipperNode = null;
      this.eqNodes = null;
      this.visCtx = null;
      this.visualizerRaf = null;
      this.cachedVisWaveData = null;
      this.cachedVisFreqData = null;
      this.accentRgb = options.accentRgb || '224, 122, 22';
      this.EQ_PRESETS = EQ_PRESETS;
    }

    setElements(video, canvas) {
      if (video) this.video = video;
      if (canvas) this.canvas = canvas;
    }

    setAccentRgb(rgb) {
      if (rgb) this.accentRgb = rgb;
    }

    ensureAudioGraph() {
      if (this.audioCtx) {
        if (this.audioCtx.state === 'suspended' || this.audioCtx.state === 'interrupted') {
          this.audioCtx.resume().catch(() => {});
        }
        return this.audioCtx;
      }
      if (!this.video || typeof window === 'undefined') return null;
      try {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return null;
        this.audioCtx = new Ctx();
        if (typeof this.audioCtx.addEventListener === 'function') {
          this.audioCtx.addEventListener('statechange', () => {
            if (this.audioCtx && (this.audioCtx.state === 'suspended' || this.audioCtx.state === 'interrupted')) {
              if (this.video && !this.video.paused) {
                this.audioCtx.resume().catch(() => {});
              }
            }
          });
        }
        this.source = this.audioCtx.createMediaElementSource(this.video);

        this.bass = this.audioCtx.createBiquadFilter();
        this.bass.type = 'lowshelf';
        this.bass.frequency.value = 110;

        this.mid = this.audioCtx.createBiquadFilter();
        this.mid.type = 'peaking';
        this.mid.Q.value = 1.0;
        this.mid.frequency.value = 1000;

        this.treble = this.audioCtx.createBiquadFilter();
        this.treble.type = 'highshelf';
        this.treble.frequency.value = 8000;

        this.compressorNode = this.audioCtx.createDynamicsCompressor();
        this.delayNode = this.audioCtx.createDelay(2.0);

        this.analyserNode = this.audioCtx.createAnalyser();
        this.analyserNode.fftSize = 128;
        this.analyserNode.smoothingTimeConstant = 0.82;

        this.gainNode = this.audioCtx.createGain();

        // Downstream Safety Peak Limiter & Soft-Clipper downstream of the 200% Gain Boost:
        this.limiterNode = this.audioCtx.createDynamicsCompressor();
        this.limiterNode.threshold.value = -0.5;
        this.limiterNode.knee.value = 0.0;
        this.limiterNode.ratio.value = 20.0;
        this.limiterNode.attack.value = 0.002;
        this.limiterNode.release.value = 0.05;

        this.softClipperNode = this.audioCtx.createWaveShaper();
        const clipSamples = 1024;
        const clipCurve = new Float32Array(clipSamples);
        const tanhNorm = Math.tanh(1.25);
        for (let i = 0; i < clipSamples; i++) {
          const x = (i * 2) / clipSamples - 1;
          clipCurve[i] = Math.tanh(x * 1.25) / tanhNorm;
        }
        this.softClipperNode.curve = clipCurve;
        this.softClipperNode.oversample = '2x';

        this.source.connect(this.bass);
        this.bass.connect(this.mid);
        this.mid.connect(this.treble);
        this.treble.connect(this.compressorNode);
        this.compressorNode.connect(this.delayNode);
        this.delayNode.connect(this.analyserNode);
        this.analyserNode.connect(this.gainNode);
        this.gainNode.connect(this.limiterNode);
        this.limiterNode.connect(this.softClipperNode);
        this.softClipperNode.connect(this.audioCtx.destination);

        this.eqNodes = [this.bass, this.mid, this.treble];
        return this.audioCtx;
      } catch (err) {
        console.warn('WebAudio fallback active:', err);
        return null;
      }
    }

    applyVolume(volume, isMuted) {
      const clamped = Math.max(0, Math.min(200, Math.round(volume)));
      if (this.gainNode && this.audioCtx) {
        if (this.video) {
          this.video.muted = false;
          this.video.volume = 1.0;
        }
        try {
          this.gainNode.gain.cancelScheduledValues(0);
        } catch {}
        this.gainNode.gain.value = isMuted ? 0 : clamped / 100;
      } else if (this.video) {
        this.video.muted = Boolean(isMuted);
        this.video.volume = Math.min(1, clamped / 100);
      }
      return clamped;
    }

    applyEqualizer(presetKey = 'flat') {
      if (!this.eqNodes) return;
      const gains = EQ_PRESETS[presetKey] || EQ_PRESETS.flat;
      this.eqNodes[0].gain.value = gains[0];
      this.eqNodes[1].gain.value = gains[1];
      this.eqNodes[2].gain.value = gains[2];
    }

    applyNightModeAndDelay(nightMode, audioDelayMs = 0) {
      if (!this.compressorNode || !this.delayNode || !this.audioCtx) return;
      try {
        if (nightMode) {
          this.compressorNode.threshold.setValueAtTime(-24, this.audioCtx.currentTime);
          this.compressorNode.knee.setValueAtTime(30, this.audioCtx.currentTime);
          this.compressorNode.ratio.setValueAtTime(12, this.audioCtx.currentTime);
          this.compressorNode.attack.setValueAtTime(0.003, this.audioCtx.currentTime);
          this.compressorNode.release.setValueAtTime(0.25, this.audioCtx.currentTime);
        } else {
          this.compressorNode.ratio.setValueAtTime(1, this.audioCtx.currentTime);
          this.compressorNode.threshold.setValueAtTime(0, this.audioCtx.currentTime);
        }
        const delaySec = Math.max(0, Math.min(2.0, (audioDelayMs || 0) / 1000));
        this.delayNode.delayTime.setValueAtTime(delaySec, this.audioCtx.currentTime);
      } catch {}
    }

    startVisualizer(style = 'bars', isVisible = true) {
      if (!this.canvas) return;
      if (!isVisible || (this.video && this.video.paused) || (typeof document !== 'undefined' && document.hidden)) {
        this.stopVisualizer();
        return;
      }
      if (this.visualizerRaf) return;

      const loop = () => {
        if (!this.canvas || (this.video && this.video.paused) || (typeof document !== 'undefined' && document.hidden)) {
          this.visualizerRaf = null;
          return;
        }
        this.drawVisualizerFrame(style);
        this.visualizerRaf = requestAnimationFrame(loop);
      };
      this.visualizerRaf = requestAnimationFrame(loop);
    }

    stopVisualizer() {
      if (this.visualizerRaf) {
        cancelAnimationFrame(this.visualizerRaf);
        this.visualizerRaf = null;
      }
    }

    drawVisualizerFrame(style = 'bars') {
      const canvas = this.canvas;
      if (!canvas) return;
      const cw = canvas.clientWidth || 300;
      const ch = canvas.clientHeight || 150;
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw;
        canvas.height = ch;
      }

      if (!this.visCtx) {
        this.visCtx = canvas.getContext('2d');
      }
      const ctx = this.visCtx;
      if (!ctx) return;
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      if (!this.analyserNode) return;
      const accentRgb = this.accentRgb || '224, 122, 22';

      if (style === 'waveform') {
        const bufferLength = this.analyserNode.fftSize;
        if (!this.cachedVisWaveData || this.cachedVisWaveData.length !== bufferLength) {
          this.cachedVisWaveData = new Uint8Array(bufferLength);
        }
        this.analyserNode.getByteTimeDomainData(this.cachedVisWaveData);

        ctx.lineWidth = 2.5;
        ctx.strokeStyle = `rgb(${accentRgb})`;
        ctx.shadowBlur = 10;
        ctx.shadowColor = `rgba(${accentRgb}, 0.75)`;
        ctx.beginPath();

        const sliceWidth = w / bufferLength;
        let x = 0;
        for (let i = 0; i < bufferLength; i++) {
          const v = this.cachedVisWaveData[i] / 128.0;
          const y = (v * h) / 2;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
          x += sliceWidth;
        }
        ctx.stroke();
        ctx.shadowBlur = 0;
      } else if (style === 'aura') {
        const bins = this.analyserNode.frequencyBinCount;
        if (!this.cachedVisFreqData || this.cachedVisFreqData.length !== bins) {
          this.cachedVisFreqData = new Uint8Array(bins);
        }
        this.analyserNode.getByteFrequencyData(this.cachedVisFreqData);

        let sum = 0;
        for (let i = 0; i < bins; i++) sum += this.cachedVisFreqData[i];
        const avg = sum / (bins || 1) / 255;

        const cx = w / 2;
        const cy = h / 2;
        const baseRadius = Math.min(w, h) * 0.16;
        const pulseRadius = baseRadius + avg * (Math.min(w, h) * 0.22);

        const grad = ctx.createRadialGradient(cx, cy, baseRadius * 0.4, cx, cy, pulseRadius * 1.3);
        grad.addColorStop(0, `rgba(${accentRgb}, ${0.55 + avg * 0.4})`);
        grad.addColorStop(0.5, `rgba(${accentRgb}, ${0.25 + avg * 0.3})`);
        grad.addColorStop(1, 'rgba(0, 0, 0, 0)');

        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(cx, cy, pulseRadius * 1.3, 0, Math.PI * 2);
        ctx.fill();

        ctx.lineWidth = 3.5;
        ctx.strokeStyle = `rgba(${accentRgb}, 0.9)`;
        ctx.shadowBlur = 16;
        ctx.shadowColor = `rgba(${accentRgb}, 0.95)`;
        ctx.beginPath();
        ctx.arc(cx, cy, pulseRadius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.shadowBlur = 0;
      } else {
        const bins = this.analyserNode.frequencyBinCount;
        if (!this.cachedVisFreqData || this.cachedVisFreqData.length !== bins) {
          this.cachedVisFreqData = new Uint8Array(bins);
        }
        this.analyserNode.getByteFrequencyData(this.cachedVisFreqData);

        const barCount = 42;
        const gap = 5;
        const totalWidth = Math.min(w * 0.72, 620);
        const barW = Math.max(3, (totalWidth - gap * (barCount - 1)) / barCount);
        const startX = (w - (barW * barCount + gap * (barCount - 1))) / 2;
        const centerY = h / 2;

        for (let i = 0; i < barCount; i++) {
          const val = this.cachedVisFreqData[i % bins] / 255;
          const barH = Math.max(4, val * (h * 0.44));
          const x = startX + i * (barW + gap);
          ctx.fillStyle = `rgba(${accentRgb}, ${0.32 + val * 0.65})`;
          ctx.beginPath();
          if (ctx.roundRect) {
            ctx.roundRect(x, centerY - barH / 2, barW, barH, 3);
          } else {
            ctx.rect(x, centerY - barH / 2, barW, barH);
          }
          ctx.fill();
        }
      }
    }
  }

  const CopyCatAudioEngine = {
    AudioEngine,
    EQ_PRESETS,
    createAudioEngine: (options) => new AudioEngine(options)
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = CopyCatAudioEngine;
  }
  if (typeof window !== 'undefined') {
    window.CopyCatAudioEngine = CopyCatAudioEngine;
  }
})();
