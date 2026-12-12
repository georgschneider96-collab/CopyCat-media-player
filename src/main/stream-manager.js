// src/main/stream-manager.js
// Dedicated Stream & Thumbnail Worker Process Lifecycle Manager for VLCopyCat

const fs = require('fs');
const { spawn } = require('child_process');
const { createLogger } = require('./logger');
const { getRequiredHeadersForUrl } = require('./stream-sniffer');

const logger = createLogger('StreamManager');
const MAX_THUMB_CACHE = 120;

/**
 * Local inputs for FFmpeg must be real media files outside sensitive folders.
 * (Mirrors the media:/// protocol rules; FFmpeg would otherwise happily render
 * images or even .txt files from anywhere on disk.)
 */
function isAllowedLocalMediaPath(filePath) {
  try {
    const { MEDIA_EXTENSIONS, isSensitivePath } = require('./media-resolver');
    if (typeof filePath !== 'string' || /[\0\r\n]/.test(filePath)) return false;
    const ext = require('path').extname(filePath).toLowerCase();
    return MEDIA_EXTENSIONS.has(ext) && !isSensitivePath(filePath);
  } catch {
    return false;
  }
}

class StreamProcessManager {
  constructor() {
    this.activeStreamProc = null;
    this.activeThumbProc = null;
    this.thumbCache = new Map();
    this._terminatedPids = new Set();

    // Ensure all spawned workers terminate cleanly if the Node process exits
    if (typeof process !== 'undefined' && process.once) {
      process.once('exit', () => this.killAll());
    }
  }

  /**
   * Universal, robust process terminator with graceful SIGKILL and conditional taskkill fallback
   */
  _terminateProc(proc) {
    if (!proc) return;
    try {
      if (proc._terminated) return;
      proc._terminated = true;

      const pid = proc.pid;
      if (pid && this._terminatedPids.has(pid)) return;

      if (pid) {
        this._terminatedPids.add(pid);
        if (this._terminatedPids.size > 200) {
          const firstKey = this._terminatedPids.values().next().value;
          this._terminatedPids.delete(firstKey);
        }
      }

      if (proc.killed || (proc.exitCode !== null && proc.exitCode !== undefined)) {
        return;
      }

      try { proc.kill('SIGKILL'); } catch {}

      if (process.platform === 'win32' && pid && typeof pid === 'number') {
        let hasExited = Boolean(proc.killed || proc.exitCode !== null);
        const onExit = () => { hasExited = true; };
        if (typeof proc.once === 'function') {
          proc.once('exit', onExit);
          proc.once('close', onExit);
        }

        const taskTimer = setTimeout(() => {
          if (hasExited || proc.exitCode !== null) return;
          try {
            process.kill(pid, 0);
            const killer = spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true });
            killer.on('error', () => {});
            killer.unref();
          } catch {
            // Process already exited cleanly, taskkill avoided
          }
        }, 120);
        if (typeof taskTimer.unref === 'function') {
          taskTimer.unref();
        }
      } else {
        try { proc.kill('SIGKILL'); } catch {}
      }
    } catch (err) {
      logger.debug('Process kill notice:', err.message);
    }
  }

  /**
   * Safely terminate active FFmpeg live stream worker
   */
  killActiveStreamProc() {
    if (this.activeStreamProc) {
      const proc = this.activeStreamProc;
      this.activeStreamProc = null;
      this._terminateProc(proc);
    }
  }

  /**
   * Safely terminate active FFmpeg thumbnail worker
   */
  killActiveThumbProc() {
    if (this.activeThumbProc) {
      const proc = this.activeThumbProc;
      this.activeThumbProc = null;
      this._terminateProc(proc);
    }
  }

  /**
   * Kill all background media worker processes
   */
  killAll() {
    this.killActiveStreamProc();
    this.killActiveThumbProc();
  }

  /**
   * Build anti-hotlink HTTP headers string for FFmpeg network inputs
   */
  _buildNetworkHeaders(targetUrl) {
    const hdrs = getRequiredHeadersForUrl(targetUrl);
    return Object.entries(hdrs).map(([k, v]) => `${k}: ${v}`).join('\r\n') + '\r\n';
  }

  /**
   * Handle incoming HTTP /api/stream requests
   * Streams fragmented MP4 over HTTP using FFmpeg (supports local files and remote HLS/HTTP streams)
   * @param {URL} urlObj
   * @param {http.IncomingMessage} req
   * @param {http.ServerResponse} res
   * @param {Object} mediaService
   */
  handleStreamRequest(urlObj, req, res, mediaService) {
    if (req.destroyed || res.destroyed || req.socket?.destroyed) {
      return;
    }

    const filePath = urlObj.searchParams.get('path') || '';
    const audioPath = urlObj.searchParams.get('audio') || '';
    const rawStart = Number(urlObj.searchParams.get('start'));
    const startSec = (Number.isFinite(rawStart) && rawStart > 0) ? rawStart : 0;
    const vcodec = (urlObj.searchParams.get('vcodec') || '').toLowerCase();
    const forceTranscode = urlObj.searchParams.get('transcode') === '1';

    const ffmpegPath = mediaService.getFfmpegPath();
    const isHttpUrl = /^https?:\/\//i.test(filePath);
    if (!isHttpUrl && filePath && !isAllowedLocalMediaPath(filePath)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden media source');
      return;
    }
    if (!ffmpegPath || !filePath || (!isHttpUrl && !fs.existsSync(filePath))) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Media file or FFmpeg binary not found');
      return;
    }

    this.killActiveStreamProc();

    // Stream-copy only codecs Chromium can decode from fragmented MP4. Remote streams used to be copied
    // whatever their codec, which gave a black picture for HEVC; those are now transcoded like local files.
    const copyableCodecs = ['h264', 'avc1', 'mp4v'];
    const remoteCopyableCodecs = ['vp9', 'vp09', 'av1', 'av01'];
    const canCopyVideo = !forceTranscode && (
      !vcodec ||
      copyableCodecs.includes(vcodec) ||
      (isHttpUrl && remoteCopyableCodecs.includes(vcodec))
    );
    const args = ['-hide_banner', '-loglevel', 'error'];

    if (isHttpUrl) {
      args.push(
        '-reconnect', '1',
        '-reconnect_streamed', '1',
        '-reconnect_delay_max', '5',
        '-extension_picky', '0',
        '-allowed_segment_extensions', 'ALL',
        '-headers', this._buildNetworkHeaders(filePath)
      );
    }

    if (startSec > 0.05) {
      args.push('-ss', startSec.toFixed(3));
    }

    args.push('-i', filePath);

    if (audioPath && /^https?:\/\//i.test(audioPath)) {
      args.push(
        '-reconnect', '1',
        '-reconnect_streamed', '1',
        '-reconnect_delay_max', '5',
        '-extension_picky', '0',
        '-allowed_segment_extensions', 'ALL',
        '-headers', this._buildNetworkHeaders(audioPath)
      );
      if (startSec > 0.05) {
        args.push('-ss', startSec.toFixed(3));
      }
      args.push('-i', audioPath);
      args.push('-map', '0:v:0?', '-map', '1:a:0?');
    } else {
      args.push('-map', '0:v:0?', '-map', '0:a:0?');
    }

    if (canCopyVideo) {
      args.push('-c:v', 'copy');
    } else {
      args.push(
        '-c:v', 'libx264',
        '-preset', 'ultrafast',
        '-tune', 'zerolatency',
        '-crf', '20',
        '-pix_fmt', 'yuv420p'
      );
    }

    args.push(
      '-c:a', 'aac',
      '-b:a', '192k',
      '-ac', '2',
      '-sn',
      '-dn',
      '-avoid_negative_ts', 'make_zero',
      '-threads', '0',
      '-f', 'mp4',
      '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
      'pipe:1'
    );

    res.writeHead(200, {
      'Content-Type': 'video/mp4',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store'
    });

    try {
      req.socket?.setNoDelay?.(true);
      res.socket?.setNoDelay?.(true);
    } catch {}

    const proc = spawn(ffmpegPath, args, { windowsHide: true });
    this.activeStreamProc = proc;

    proc.stdout.pipe(res);
    proc.stdout.on('error', () => cleanup());
    if (proc.stdin) {
      proc.stdin.on('error', () => {});
    }

    let cleanedUp = false;
    const cleanup = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      if (this.activeStreamProc === proc) {
        this.activeStreamProc = null;
      }
      try {
        proc.stdout.unpipe(res);
        proc.stdout.destroy();
      } catch {}
      this._terminateProc(proc);
    };

    req.once('close', cleanup);
    res.once('close', cleanup);
    proc.once('error', (err) => {
      logger.debug('FFmpeg stream worker error:', err.message);
      cleanup();
    });
    proc.once('close', () => {
      if (this.activeStreamProc === proc) {
        this.activeStreamProc = null;
      }
    });
  }

  /**
   * Handle incoming HTTP /api/thumb requests
   * Extracts instant on-demand JPEG frame for timeline hover preview
   * @param {URL} urlObj
   * @param {http.IncomingMessage} req
   * @param {http.ServerResponse} res
   * @param {Object} mediaService
   */
  handleThumbRequest(urlObj, req, res, mediaService) {
    if (req.destroyed || res.destroyed || req.socket?.destroyed) {
      return;
    }

    const filePath = urlObj.searchParams.get('path') || '';
    const rawTime = Number(urlObj.searchParams.get('t'));
    const timeSec = (Number.isFinite(rawTime) && rawTime > 0) ? rawTime : 0;

    const ffmpegPath = mediaService.getFfmpegPath();
    const isHttpUrl = /^https?:\/\//i.test(filePath);
    if (!isHttpUrl && filePath && !isAllowedLocalMediaPath(filePath)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden thumbnail source');
      return;
    }
    if (!ffmpegPath || !filePath || (!isHttpUrl && !fs.existsSync(filePath))) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Thumbnail source not found');
      return;
    }

    const cacheKey = `${filePath}:${timeSec.toFixed(1)}`;
    if (this.thumbCache.has(cacheKey)) {
      const cachedBuf = this.thumbCache.get(cacheKey);
      this.thumbCache.delete(cacheKey);
      this.thumbCache.set(cacheKey, cachedBuf);

      res.writeHead(200, {
        'Content-Type': 'image/jpeg',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'max-age=180',
        'Content-Length': cachedBuf.length
      });
      res.end(cachedBuf);
      return;
    }

    this.killActiveThumbProc();

    const args = [
      '-hide_banner',
      '-loglevel', 'error'
    ];

    if (isHttpUrl) {
      args.push(
        '-extension_picky', '0',
        '-allowed_segment_extensions', 'ALL',
        '-headers', this._buildNetworkHeaders(filePath)
      );
    }

    args.push(
      '-ss', timeSec.toFixed(2),
      '-i', filePath,
      '-an',
      '-sn',
      '-dn',
      '-frames:v', '1',
      '-vf', 'scale=320:-2',
      '-q:v', '5',
      '-threads', '2',
      '-f', 'image2pipe',
      '-vcodec', 'mjpeg',
      'pipe:1'
    );

    const proc = spawn(ffmpegPath, args, { windowsHide: true });
    this.activeThumbProc = proc;

    let finished = false;
    const timer = setTimeout(() => {
      if (!finished) {
        cleanup();
        if (!res.headersSent) {
          try {
            res.writeHead(504, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Thumbnail generation timed out');
          } catch {}
        }
      }
    }, 8000);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }

    const chunks = [];
    proc.stdout.on('data', (c) => chunks.push(c));
    proc.stdout.on('error', () => cleanup());
    if (proc.stdin) {
      proc.stdin.on('error', () => {});
    }

    const cleanup = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (this.activeThumbProc === proc) {
        this.activeThumbProc = null;
      }
      try {
        proc.stdout.destroy();
      } catch {}
      this._terminateProc(proc);
    };

    req.once('close', cleanup);
    res.once('close', cleanup);

    proc.once('close', (code) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (this.activeThumbProc === proc) {
        this.activeThumbProc = null;
      }
      const fullBuf = chunks.length > 0 ? Buffer.concat(chunks) : null;
      if (code === 0 && fullBuf && fullBuf.length > 80) {
        if (this.thumbCache.size >= MAX_THUMB_CACHE) {
          const oldestKey = this.thumbCache.keys().next().value;
          this.thumbCache.delete(oldestKey);
        }
        this.thumbCache.set(cacheKey, fullBuf);

        if (!res.headersSent) {
          res.writeHead(200, {
            'Content-Type': 'image/jpeg',
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'max-age=180',
            'Content-Length': fullBuf.length
          });
          res.end(fullBuf);
        }
      } else {
        if (!res.headersSent) {
          res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Failed to extract thumbnail');
        }
      }
    });

    proc.once('error', (err) => {
      logger.debug('Thumbnail worker error:', err.message);
      cleanup();
      if (!res.headersSent) {
        try {
          res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Thumbnail worker error');
        } catch {}
      }
    });
  }
}

function createStreamManager() {
  return new StreamProcessManager();
}

module.exports = {
  isAllowedLocalMediaPath,
  StreamProcessManager,
  createStreamManager
};
