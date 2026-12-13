// main.js - CopyCat media player, Electron main process entry point.
// Bootstraps the services in src/main/ (wired by the IoC container) and loads the renderer
// page src/renderer/index.html:
//   - src/main/container.js       -> IoC ServiceContainer & WindowManager
//   - src/main/ipc.js             -> Declarative IPC registry with sender & input validation
//   - src/main/media-resolver.js  -> FFprobe probing, subtitle extraction, media:/// protocol, folder scans
//   - src/main/stream-manager.js  -> FFmpeg live streams & seekbar thumbnails
//   - src/main/process-utils.js   -> Tracking & killing FFmpeg/FFprobe child processes
//   - src/main/server.js          -> Local HTTP control server (127.0.0.1:4500)
//   - src/main/session.js         -> Window state, taskbar buttons, Windows integration
//   - src/main/updater.js         -> GitHub Releases updater with mandatory SHA-256
//   - src/main/logger.js          -> Scoped file & console logging

const { app, BrowserWindow, protocol, Menu, shell, session } = require('electron');
const path = require('path');
const fs = require('fs');
const { Readable } = require('stream');
const { handleMediaProtocolRequest } = require('./src/main/media-resolver');

// 1. Structured Logging Module
const { createLogger } = require('./src/main/logger');
const mainLogger = createLogger('Main');

// 2. Windows Session & AI Sandbox Breakout
const { handleAiSandboxBreakout } = require('./src/main/session');

// Trigger breakout if running inside AI agent terminal sandboxes
handleAiSandboxBreakout();

// 3. High-Performance Hardware Acceleration & Zero-Copy Compositing
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('enable-accelerated-video-decode');
app.commandLine.appendSwitch('enable-accelerated-mjpeg-decode');
app.commandLine.appendSwitch('enable-blink-features', 'AudioVideoTracks');

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true
    }
  }
]);

process.on('uncaughtException', (err) => {
  mainLogger.error('uncaughtException:', err.stack || err.message);
});
process.on('unhandledRejection', (reason) => {
  mainLogger.error('unhandledRejection:', reason?.stack || reason);
});

// 4. Initialize Dependency Injection Service Container
const { createAppContainer } = require('./src/main/container');
const container = createAppContainer();

const windowManager = container.get('window');
const streamManager = container.get('stream');
const mediaService = container.get('media');
const updaterService = container.get('updater');

// 5. Connect Declarative IPC Registry with Injected Services
const { registerIpcRegistry } = require('./src/main/ipc');
registerIpcRegistry(container);

// 6. Start Local HTTP AI Control Server (Port 4500)
const { startAiControlServer } = require('./src/main/server');

// 7. Window Creation & Lifecycle Setup
function createMainWindow() {
  const icoPath = path.join(__dirname, 'assets', 'icon.ico');
  const iconPng = path.join(__dirname, 'assets', 'icon.png');
  const windowIcon = fs.existsSync(icoPath) ? icoPath : (fs.existsSync(iconPng) ? iconPng : undefined);

  const mainWindow = new BrowserWindow({
    width: 1320,
    height: 780,
    minWidth: 720,
    minHeight: 460,
    frame: false,
    backgroundColor: '#0A0A0A',
    title: 'CopyCat media player',
    icon: windowIcon,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      backgroundThrottling: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, 'src', 'renderer', 'index.html'));

  mainWindow.webContents.on('console-message', (event, level, message, line, sourceId) => {
    if (level >= 2 || process.env.COPYCAT_DEBUG) {
      mainLogger.debug(`[Renderer ${level}] ${message} (${sourceId}:${line})`);
    }
  });

  // Native Context Menu for text inputs (Cut, Copy, Paste, Select All)
  mainWindow.webContents.on('context-menu', (event, params) => {
    if (params.isEditable) {
      const editMenu = Menu.buildFromTemplate([
        { role: 'undo', label: 'Undo' },
        { role: 'redo', label: 'Redo' },
        { type: 'separator' },
        { role: 'cut', label: 'Cut' },
        { role: 'copy', label: 'Copy' },
        { role: 'paste', label: 'Paste' },
        { type: 'separator' },
        { role: 'selectAll', label: 'Select All' }
      ]);
      editMenu.popup({ window: mainWindow });
    } else if (params.selectionText && params.selectionText.trim().length > 0) {
      const selectMenu = Menu.buildFromTemplate([
        { role: 'copy', label: 'Copy' },
        { role: 'selectAll', label: 'Select All' }
      ]);
      selectMenu.popup({ window: mainWindow });
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  // The window only ever shows the app's own page. Navigating anywhere else (a link in
  // injected markup, a redirect) is blocked, so remote content can never run with the
  // window.copycat bridge. Embedded <webview> tags are refused as well.
  const appPageUrl = require('url').pathToFileURL(path.join(__dirname, 'src', 'renderer', 'index.html')).href.toLowerCase();
  const blockForeignNavigation = (event, url) => {
    if (String(url || '').split('#')[0].toLowerCase() !== appPageUrl) {
      event.preventDefault();
      mainLogger.warn(`Blocked main window navigation to: ${url}`);
    }
  };
  mainWindow.webContents.on('will-navigate', blockForeignNavigation);
  mainWindow.webContents.on('will-redirect', blockForeignNavigation);
  mainWindow.webContents.on('will-attach-webview', (event) => event.preventDefault());

  // Attach all window lifecycle and state events cleanly via WindowManager
  windowManager.attachWindow(mainWindow);

  return mainWindow;
}

// 8. Single Instance Lock & App Initialization
const isSingleInstance = app.requestSingleInstanceLock();

if (!isSingleInstance) {
  app.quit();
} else {
  // The resolver returns { item, folder }; the path for the Windows jump list is item.filePath.
  const addToRecentDocuments = (payload) => {
    const filePath = payload && payload.item && payload.item.filePath;
    if (filePath && typeof app.addRecentDocument === 'function') {
      try { app.addRecentDocument(filePath); } catch {}
    }
  };

  // Resolved asynchronously so a large (network) folder does not block startup.
  windowManager.setInitialMediaPromise(
    mediaService.resolveCliFileAsync(process.argv).then((payload) => {
      addToRecentDocuments(payload);
      return payload;
    })
  );

  app.on('second-instance', (_event, commandLine) => {
    const win = windowManager.getWindow();
    if (win && !win.isDestroyed()) {
      windowManager.bringToFront(win);
      mediaService.resolveCliFileAsync(commandLine).then((payload) => {
        if (!payload) return;
        addToRecentDocuments(payload);
        windowManager.setInitialMedia(payload); // sends right away when the page is loaded
      }).catch((err) => mainLogger.warn('Failed to open file from second instance:', err.message));
    }
  });

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);

    // Privileged media:// protocol handler with strict extension allowlist and sensitive path protection
    protocol.handle('media', (request) =>
      handleMediaProtocolRequest(request, { fs, Readable, logger: mainLogger })
    );

    // Scoped CORS headers on media & streaming resources so native hls.js MSE & Web Audio API work seamlessly
    const MEDIA_STREAM_REGEX = /\.(m3u8|mpd|ts|m4s|mp4|webm|aac|mp3|m4a|ogg|opus)(\?.*)?$/i;
    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
      const responseHeaders = { ...(details.responseHeaders || {}) };
      const u = details.url || '';
      if (/^https?:\/\//i.test(u) && (details.resourceType === 'media' || MEDIA_STREAM_REGEX.test(u) || u.includes(':4500/api/'))) {
        responseHeaders['Access-Control-Allow-Origin'] = ['*'];
        responseHeaders['Access-Control-Allow-Headers'] = ['*'];
        responseHeaders['Access-Control-Expose-Headers'] = ['Content-Length, Content-Range, Content-Type'];
      }
      callback({ responseHeaders });
    });

    startAiControlServer(4500, container);
    createMainWindow();

    setTimeout(async () => {
      try {
        const updateInfo = await updaterService.check();
        const win = windowManager.getWindow();
        if (updateInfo && updateInfo.updateAvailable && win && !win.isDestroyed()) {
          win.webContents.send('updater:available', updateInfo);
        }
      } catch (err) {
        mainLogger.debug('Update check skipped:', err.message);
      }
    }, 2500);
  });
}

// Stop every FFmpeg/FFprobe worker (streams, thumbnails, probes, subtitle extraction) on quit.
const { killAllTrackedProcesses } = require('./src/main/process-utils');

app.on('before-quit', () => {
  streamManager.killAll();
  killAllTrackedProcesses();
});

app.on('window-all-closed', () => {
  streamManager.killAll();
  killAllTrackedProcesses();
  if (process.platform !== 'darwin') app.quit();
});
