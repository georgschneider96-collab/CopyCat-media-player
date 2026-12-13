// src/main/server.js
// Local HTTP AI Control Server & Streaming Engine with Dynamic Command Registry

const http = require('http');
const fs = require('fs');
const path = require('path');
const { createLogger } = require('./logger');
const { isValidMediaToken } = require('./media-token');

const logger = createLogger('Server');

/** Replace the per-session media token in a URL before it goes into a log line. */
function redactToken(rawUrl) {
  return String(rawUrl || '').replace(/([?&]token=)[^&#]*/gi, '$1REDACTED');
}

let appVersion = '1.4.1';
try {
  const pkgPath = path.join(__dirname, '..', '..', 'package.json');
  if (fs.existsSync(pkgPath)) {
    appVersion = JSON.parse(fs.readFileSync(pkgPath, 'utf8')).version || '1.4.1';
  }
} catch (err) {
  logger.warn('Could not read the app version from package.json:', err.message);
}

/**
 * Robust HTTP Response Helper
 */
function sendJson(res, status, obj) {
  try {
    const body = JSON.stringify(obj, null, 2);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(body)
    });
    res.end(body);
  } catch (err) {
    logger.error('Failed to send JSON response:', err.message);
  }
}

/**
 * Safe Helper to forward commands to the Renderer Process
 */
function forwardToRenderer(window, payload) {
  const win = window.getWindow();
  if (!win || win.isDestroyed()) return;

  if (win.webContents.isLoading()) {
    win.webContents.once('did-finish-load', () => {
      setTimeout(() => {
        if (!win.isDestroyed()) {
          win.webContents.send('ai:command', payload);
        }
      }, 250);
    });
  } else {
    win.webContents.send('ai:command', payload);
  }
}

/**
 * Dynamic Command Registry (Modular Command Pattern for Port 4500)
 */
class CommandRegistry {
  constructor() {
    this._commands = new Map();
  }

  /**
   * Register an action handler
   * @param {string} action Command / action name (e.g. 'play', 'seek', 'openFile')
   * @param {Object} definition { description, validate?: fn, execute: fn }
   */
  register(action, definition) {
    this._commands.set(action, definition);
    return this;
  }

  has(action) {
    return this._commands.has(action);
  }

  get(action) {
    return this._commands.get(action);
  }

  getSupportedActions() {
    return Array.from(this._commands.keys());
  }

  getDescriptions() {
    const desc = {};
    for (const [action, def] of this._commands.entries()) {
      desc[action] = def.description || '';
    }
    return desc;
  }

  /**
   * Execute registered action with validation and error boundary
   */
  async execute(action, payload, services) {
    const command = this._commands.get(action);
    if (!command) {
      return {
        ok: false,
        status: 400,
        error: `Unknown action "${action}". Supported actions: ${this.getSupportedActions().join(', ')}`
      };
    }

    if (typeof command.validate === 'function') {
      const val = command.validate(payload, services);
      if (!val.valid) {
        return {
          ok: false,
          status: val.status || 400,
          error: val.error
        };
      }
    }

    try {
      const result = await command.execute(payload, services);
      return {
        ok: true,
        status: 200,
        dispatched: action,
        ...(result || {})
      };
    } catch (err) {
      logger.error(`Error executing command "${action}":`, err.stack || err.message);
      return {
        ok: false,
        status: 500,
        error: err.message
      };
    }
  }
}

/**
 * Build the Default Command Registry for VLCopyCat
 * @returns {CommandRegistry}
 */
function createDefaultCommandRegistry() {
  const registry = new CommandRegistry();

  // ------------------------------------------
  // Application Lifecycle Commands
  // ------------------------------------------
  registry.register('quit', {
    description: 'Quit CopyCat media player application',
    execute: async (_payload, { window }) => {
      setTimeout(() => {
        const win = window.getWindow();
        if (win && !win.isDestroyed()) win.close();
        else window.quit();
      }, 100);
      return {};
    }
  });

  registry.register('close', {
    description: 'Close active window',
    execute: async (_payload, { window }) => {
      setTimeout(() => {
        const win = window.getWindow();
        if (win && !win.isDestroyed()) win.close();
        else window.quit();
      }, 100);
      return {};
    }
  });

  registry.register('bringToFront', {
    description: 'Bring player window to front and focus',
    execute: async (_payload, { window }) => {
      window.bringToFront();
      return {};
    }
  });

  registry.register('show', {
    description: 'Show and focus window (alias for bringToFront)',
    execute: async (_payload, { window }) => {
      window.bringToFront();
      return {};
    }
  });

  registry.register('focus', {
    description: 'Focus window (alias for bringToFront)',
    execute: async (_payload, { window }) => {
      window.bringToFront();
      return {};
    }
  });

  registry.register('minimize', {
    description: 'Minimize player window',
    execute: async (_payload, { window }) => {
      const win = window.getWindow();
      if (win && !win.isDestroyed()) {
        if (win.isFullScreen()) win.setFullScreen(false);
        win.minimize();
      }
      return {};
    }
  });

  registry.register('restore', {
    description: 'Restore minimized player window',
    execute: async (_payload, { window }) => {
      const win = window.getWindow();
      if (win && !win.isDestroyed()) {
        if (win.isMinimized()) win.restore();
        window.bringToFront(win);
        window.broadcastState();
      }
      return {};
    }
  });

  registry.register('togglePip', {
    description: 'Toggle Picture-in-Picture window mode',
    execute: async (_payload, { window }) => {
      const win = window.getWindow();
      if (win && !win.isDestroyed()) {
        win.webContents.executeJavaScript('document.getElementById("btn-pip")?.click()', true).catch(() => {});
      }
      return {};
    }
  });

  registry.register('toggleFullscreen', {
    description: 'Toggle fullscreen playback mode',
    execute: async (payload, { window }) => {
      forwardToRenderer(window, payload);
      return {};
    }
  });

  // ------------------------------------------
  // Media Loading & Navigation Commands
  // ------------------------------------------
  registry.register('openFile', {
    description: 'Open and play a local media file (requires "filePath")',
    validate: (payload) => {
      if (!payload.filePath || typeof payload.filePath !== 'string') {
        return { valid: false, status: 400, error: 'Action "openFile" requires a string "filePath"' };
      }
      if (!fs.existsSync(payload.filePath)) {
        return { valid: false, status: 404, error: `File not found: ${payload.filePath}` };
      }
      return { valid: true };
    },
    execute: async (payload, { window, media }) => {
      const item = media.buildItemAsync ? await media.buildItemAsync(payload.filePath) : media.buildItem(payload.filePath);
      const folder = await (media.scanFolderAsync ? media.scanFolderAsync(item.folderPath) : media.scanFolder(item.folderPath));
      payload.resolved = { item, folder };
      forwardToRenderer(window, payload);
      return { filePath: payload.filePath, title: item.title };
    }
  });

  registry.register('openFolder', {
    description: 'Open a local directory in library sidebar (requires "folderPath")',
    validate: (payload) => {
      if (!payload.folderPath || typeof payload.folderPath !== 'string') {
        return { valid: false, status: 400, error: 'Action "openFolder" requires a string "folderPath"' };
      }
      if (!fs.existsSync(payload.folderPath)) {
        return { valid: false, status: 404, error: `Folder not found: ${payload.folderPath}` };
      }
      return { valid: true };
    },
    execute: async (payload, { window, media }) => {
      payload.resolvedFolder = await (media.scanFolderAsync ? media.scanFolderAsync(payload.folderPath) : media.scanFolder(payload.folderPath));
      forwardToRenderer(window, payload);
      return { folderPath: payload.folderPath };
    }
  });

  registry.register('enqueue', {
    description: 'Enqueue one or more media files into the playlist (requires "filePath" or "filePaths")',
    validate: (payload, { media }) => {
      const rawList = Array.isArray(payload.filePaths)
        ? payload.filePaths
        : payload.filePath
          ? [payload.filePath]
          : [];
      const validItems = rawList
        .filter((p) => p && typeof p === 'string' && fs.existsSync(p))
        .map((p) => media.buildItem(p));
      if (!validItems.length) {
        return { valid: false, status: 404, error: 'No valid existing media files found to enqueue' };
      }
      payload.resolvedItems = validItems;
      return { valid: true };
    },
    execute: async (payload, { window }) => {
      forwardToRenderer(window, payload);
      return { count: payload.resolvedItems.length };
    }
  });

  // ------------------------------------------
  // Core Playback Controls
  // ------------------------------------------
  const simplePlaybackActions = ['play', 'pause', 'togglePlay', 'stop', 'next', 'prev', 'mute'];
  for (const act of simplePlaybackActions) {
    registry.register(act, {
      description: `Trigger playback action "${act}"`,
      execute: async (payload, { window }) => {
        forwardToRenderer(window, payload);
        return {};
      }
    });
  }

  registry.register('seek', {
    description: 'Seek playback position (value in seconds, or delta in seconds)',
    validate: (payload) => {
      if (payload.value !== undefined && Number.isNaN(Number(payload.value))) {
        return { valid: false, status: 400, error: 'Seek "value" must be a valid number (seconds)' };
      }
      if (payload.delta !== undefined && Number.isNaN(Number(payload.delta))) {
        return { valid: false, status: 400, error: 'Seek "delta" must be a valid number (seconds)' };
      }
      return { valid: true };
    },
    execute: async (payload, { window }) => {
      forwardToRenderer(window, payload);
      return {};
    }
  });

  registry.register('volume', {
    description: 'Set player volume 0..200 (supports VLC 200% gain boost)',
    validate: (payload) => {
      if (payload.value === undefined || Number.isNaN(Number(payload.value))) {
        return { valid: false, status: 400, error: 'Volume action requires numeric "value" (0..200)' };
      }
      payload.value = Math.max(0, Math.min(200, Number(payload.value)));
      return { valid: true };
    },
    execute: async (payload, { window }) => {
      forwardToRenderer(window, payload);
      return { volume: payload.value };
    }
  });

  registry.register('speed', {
    description: 'Set playback rate 0.25..2.0',
    validate: (payload) => {
      if (payload.value === undefined || Number.isNaN(Number(payload.value))) {
        return { valid: false, status: 400, error: 'Speed action requires numeric "value" (0.25..2.0)' };
      }
      payload.value = Math.max(0.25, Math.min(2.0, Number(payload.value)));
      return { valid: true };
    },
    execute: async (payload, { window }) => {
      forwardToRenderer(window, payload);
      return { speed: payload.value };
    }
  });

  registry.register('setAccent', {
    description: 'Switch accent theme color (orange, amber, lime, emerald, cyan, blue, purple, magenta, rose, or #hex)',
    validate: (payload) => {
      if (!payload.value || typeof payload.value !== 'string') {
        return { valid: false, status: 400, error: 'setAccent action requires a string "value"' };
      }
      return { valid: true };
    },
    execute: async (payload, { window }) => {
      forwardToRenderer(window, payload);
      return { accent: payload.value };
    }
  });

  // ------------------------------------------
  // Renderer-handled commands (the player already implements these; they only need forwarding)
  // ------------------------------------------
  const forwardedActions = {
    restoreSession: 'Restore the last saved queue and playback position',
    toggleStopAfterCurrent: 'Toggle "Stop After Current Episode" (optional boolean "enabled")',
    bossKey: 'Boss key: mute, pause and minimize',
    cycleAspect: 'Cycle the video aspect ratio',
    setAspect: 'Set aspect ratio ("value": contain, cover, stretch, 16:9, 4:3, 21:9)',
    snapshot: 'Save a snapshot of the current frame',
    snapshotClipboard: 'Copy a snapshot of the current frame to the clipboard',
    setSleepTimer: 'Set the sleep timer ("minutes", 0 to cancel)',
    setTheme: 'Set the theme ("value": "light" or "dark")',
    toggleTheme: 'Toggle light / dark theme',
    repeat: 'Set repeat mode ("value": off, all, one) or cycle it',
    shuffle: 'Toggle shuffle (optional boolean "value")',
    nightMode: 'Toggle night mode / dynamic range compression (optional boolean "value")',
    ghostMode: 'Toggle ghost mode (optional boolean "value")',
    abLoop: 'A-B loop ("value": "a", "b", "clear") or cycle it',
    step: 'Step frames ("delta", default 1)',
    setAudioTrack: 'Select audio track by "index" or by language/name "value", or cycle',
    setSubtitleTrack: 'Select subtitle track by "index" or by language/name "value"'
  };
  for (const [act, description] of Object.entries(forwardedActions)) {
    registry.register(act, {
      description,
      execute: async (payload, { window }) => {
        forwardToRenderer(window, payload);
        return {};
      }
    });
  }

  return registry;
}

/**
 * Start the Local HTTP AI Control Server with Injected Services & Command Registry
 * @param {number} port
 * @param {Object|ServiceContainer} containerOrServices
 * @param {CommandRegistry|null} customRegistry Optional custom command registry
 */
function startAiControlServer(port = 4500, containerOrServices, customRegistry = null) {
  // Resolve injected services
  const services = {
    window: containerOrServices.has && containerOrServices.has('window')
      ? containerOrServices.get('window')
      : containerOrServices.window,
    stream: containerOrServices.has && containerOrServices.has('stream')
      ? containerOrServices.get('stream')
      : containerOrServices.stream,
    media: containerOrServices.has && containerOrServices.has('media')
      ? containerOrServices.get('media')
      : containerOrServices.media
  };

  const { window, stream, media } = services;
  const commandRegistry = customRegistry || createDefaultCommandRegistry();

  const server = http.createServer((req, res) => {
    // Socket Error Boundaries for incoming & outgoing streams (the media token is never logged)
    // The player drops the old stream on every seek, so client aborts are routine, not warnings.
    const logSocketError = (kind, err) => {
      const routine = err && (err.code === 'ECONNRESET' || err.code === 'EPIPE' || err.code === 'ECONNABORTED' || err.message === 'aborted');
      logger[routine ? 'debug' : 'warn'](`${kind} HTTP socket error (${req.method} ${redactToken(req.url)}):`, err && err.message);
    };
    req.on('error', (err) => logSocketError('Incoming', err));
    res.on('error', (err) => logSocketError('Outgoing', err));

    try {
      const currentPort = (window && typeof window.getPort === 'function') ? window.getPort() : 4500;
      let urlObj;
      try {
        urlObj = new URL(req.url || '/', `http://127.0.0.1:${currentPort}`);
        decodeURI(urlObj.pathname);
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Malformed request URL' }));
        return;
      }
      const pathname = urlObj.pathname;

    // 0. Anti-DNS Rebinding Host Guard:
    // Ensure the Host header strictly targets local loopback. Rejects external domain rebinding to 127.0.0.1.
    const rawHost = (req.headers.host || '').trim();
    let hostHeader = '';
    if (rawHost.startsWith('[')) {
      const closingBracket = rawHost.indexOf(']');
      if (closingBracket !== -1) {
        hostHeader = rawHost.slice(1, closingBracket).toLowerCase();
      } else {
        hostHeader = rawHost.toLowerCase();
      }
    } else {
      hostHeader = rawHost.split(':')[0].toLowerCase();
    }
    const allowedLoopbackHosts = ['127.0.0.1', 'localhost', '::1', '[::1]'];
    if (hostHeader && !allowedLoopbackHosts.includes(hostHeader)) {
      logger.warn(`Blocked potential DNS rebinding attack with Host: ${rawHost}`);
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Forbidden Host header (DNS Rebinding Guard)' }));
      return;
    }

    // 1. Security Origin Guard: Protect against cross-site CSRF/rebinding attacks from external web browsers.
    // Media streaming routes (/api/stream, /api/thumb) are requested by Electron's file:/// renderer,
    // which Chromium network security tags as sec-fetch-site: cross-site.
    // We strictly protect API control and status endpoints from cross-site browser CSRF.
    const origin = req.headers.origin;
    const secFetchSite = req.headers['sec-fetch-site'];
    const isMediaRoute = pathname === '/api/stream' || pathname === '/api/thumb';

    if (secFetchSite === 'cross-site' && !isMediaRoute) {
      logger.warn(`Blocked cross-site browser request to ${pathname} from origin: ${origin || 'unknown'}`);
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Cross-origin browser requests forbidden' }));
      return;
    }

    // Block untrusted browser-initiated null-origin requests on control endpoint
    if (origin === 'null' && pathname === '/api/control' && req.method === 'POST') {
      if (secFetchSite && secFetchSite !== 'none') {
        logger.warn(`Blocked untrusted null origin request on /api/control (Sec-Fetch-Site: ${secFetchSite})`);
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Untrusted null origin on control endpoint' }));
        return;
      }
    }

    if (origin && origin !== 'null') {
      try {
        const parsedOrigin = new URL(origin);
        // Loopback web pages only. (The former single-label hosts "app" and "copycat" were unused
        // and could have been served by any device on the LAN with that name.)
        const allowedHosts = ['127.0.0.1', 'localhost', '[::1]'];
        if (!allowedHosts.includes(parsedOrigin.hostname)) {
          logger.warn(`Blocked unauthorized origin: ${origin}`);
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'Forbidden origin' }));
          return;
        }
      } catch {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Invalid origin header' }));
        return;
      }
    }

    const allowedOrigin = origin && origin !== 'null' ? origin : '*';
    res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Range');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    // 2. GET / (Documentation & Discovery)
    if (req.method === 'GET' && pathname === '/') {
      return sendJson(res, 200, {
        name: 'CopyCat media player Local AI Control Bridge',
        version: appVersion,
        port: currentPort,
        ffmpegEnabled: media.hasFfmpeg(),
        endpoints: {
          'GET /api/status': 'Inspect live playback state, title, timestamps, volume, speed, and theme',
          'GET /api/stream': 'Zero-disk FFmpeg fragmented MP4 live stream for MPEG-TS, MKV, AVI, AC3, HEVC, etc.',
          'GET /api/thumb': 'Instant seekbar hover thumbnail preview frame generator',
          'POST /api/control': {
            description: 'Control CopyCat media player from any AI assistant, CLI or local script',
            actions: commandRegistry.getSupportedActions()
          }
        },
        actions: commandRegistry.getDescriptions(),
        status: window.getStatus()
      });
    }

    // 3. GET /api/status or /status
    if (req.method === 'GET' && (pathname === '/api/status' || pathname === '/status')) {
      const win = window.getWindow();
      const isWinValid = Boolean(win && !win.isDestroyed());
      return sendJson(res, 200, {
        ok: true,
        ...window.getStatus(),
        minimized: isWinValid ? win.isMinimized() : false,
        pipActive: window.isInPipMode,
        pipBounds: window.isInPipMode ? window.lastPipBounds : null
      });
    }

    // 4. Internal media routes require the per-session token handed to the renderer over IPC.
    //    The renderer's requests look like any cross-site / null-origin page, so headers alone can't
    //    tell them apart from a hostile website (e.g. a sandboxed iframe).
    if (isMediaRoute && !isValidMediaToken(urlObj.searchParams.get('token'))) {
      logger.warn(`Blocked ${pathname} request without a valid media token`);
      return sendJson(res, 403, { ok: false, error: 'Missing or invalid media token' });
    }

    // 4a. GET /api/stream (Delegated to dedicated StreamProcessManager)
    if (req.method === 'GET' && pathname === '/api/stream') {
      return stream.handleStreamRequest(urlObj, req, res, media);
    }

    // 4b. GET /api/thumb (Delegated to dedicated StreamProcessManager)
    if (req.method === 'GET' && pathname === '/api/thumb') {
      return stream.handleThumbRequest(urlObj, req, res, media);
    }

    // 6. POST /api/control or /command (Executed via Modular Command Registry)
    if (req.method === 'POST' && (pathname === '/api/control' || pathname === '/command')) {
      let raw = '';
      let aborted = false;

      req.setEncoding('utf8'); // non-ASCII file paths must survive chunk boundaries
      req.on('data', (chunk) => {
        if (aborted) return;
        raw += chunk;
        if (raw.length > 1e6) {
          aborted = true;
          logger.warn('Incoming POST payload exceeded 1MB limit. Destroying connection.');
          req.destroy();
        }
      });

      req.on('end', async () => {
        if (aborted || req.destroyed) return;
        let payload;
        try {
          payload = raw ? JSON.parse(raw) : {};
        } catch (jsonErr) {
          logger.warn('Invalid JSON payload received:', jsonErr.message);
          return sendJson(res, 400, { ok: false, error: 'Malformed JSON payload' });
        }

        // Normalize action / command field
        const action = payload.action || payload.command;
        if (!action || typeof action !== 'string') {
          return sendJson(res, 400, { ok: false, error: 'Missing required "action" field in payload' });
        }
        payload.action = action;

        // Fields that only the server itself may fill in (after validating paths) — never accept them from callers.
        delete payload.resolved;
        delete payload.resolvedItems;
        delete payload.resolvedFolder;

        // Dispatch via Command Registry
        const result = await commandRegistry.execute(action, payload, services);
        const httpStatus = result.status || (result.ok ? 200 : 400);

        logger.info(`Command dispatched: ${action} (HTTP ${httpStatus})`);
        return sendJson(res, httpStatus, result);
      });
      return;
    }

    // 7. Fallback: 404 Not Found
    return sendJson(res, 404, {
      ok: false,
      error: `Endpoint "${pathname}" not found. Visit GET / for full API documentation.`
    });
    } catch (unexpectedErr) {
      logger.error('Unexpected server error handling request:', unexpectedErr.message);
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Internal Server Error' }));
      }
    }
  });

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE' && port < 4510) {
      logger.warn(`Port ${port} in use, trying port ${port + 1}...`);
      startAiControlServer(port + 1, services, commandRegistry);
    } else {
      logger.error('HTTP Server error:', err.message);
    }
  });

  server.listen(port, '127.0.0.1', () => {
    window.setPort(port);
    logger.info(`Local AI Control Server running at http://127.0.0.1:${port}`);
    window.broadcastState();
  });

  server.commandRegistry = commandRegistry;
  return server;
}

module.exports = {
  redactToken,
  CommandRegistry,
  createDefaultCommandRegistry,
  startAiControlServer
};
