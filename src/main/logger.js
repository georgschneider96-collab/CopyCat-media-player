// src/main/logger.js
// Structured, prefixed logging module for VLCopyCat Electron Main process

const fs = require('fs');
const path = require('path');

let cachedLogPath = null;
let logStream = null;

// The log file used to grow forever. At startup a file over MAX_LOG_FILE_BYTES is moved to
// copycat.log.1 (replacing the previous one), and one session writes at most
// MAX_SESSION_LOG_BYTES, so disk use stays bounded even if something logs in a loop.
const MAX_LOG_FILE_BYTES = 5 * 1024 * 1024;
const MAX_SESSION_LOG_BYTES = 20 * 1024 * 1024;
let sessionBytesWritten = 0;
let sessionCapReached = false;
let rotationChecked = false;

function rotateLogFileIfLarge(filePath, maxBytes = MAX_LOG_FILE_BYTES) {
  try {
    if (fs.statSync(filePath).size > maxBytes) {
      fs.renameSync(filePath, `${filePath}.1`);
      return true;
    }
  } catch {
    // Missing file or locked: nothing to rotate
  }
  return false;
}

/** Serialize log metadata; Error objects would otherwise become "{}". */
function formatMeta(meta) {
  if (meta === undefined || meta === null) return '';
  if (meta instanceof Error) return ` ${meta.stack || meta.message}`;
  if (Array.isArray(meta)) return ` ${meta.map((m) => (m instanceof Error ? (m.stack || m.message) : (typeof m === 'object' ? JSON.stringify(m) : String(m)))).join(' ')}`;
  if (typeof meta === 'object') {
    try { return ` ${JSON.stringify(meta)}`; } catch { return ' [unserializable]'; }
  }
  return ` ${meta}`;
}

function getLogFilePath() {
  if (!cachedLogPath) {
    if (process.env.COPYCAT_TEST_SUITE === '1' || process.env.NODE_ENV === 'test') {
      cachedLogPath = path.join(__dirname, '..', '..', 'tests', 'test-runs.log');
      return cachedLogPath;
    }
    try {
      const electron = require('electron');
      const app = electron.app;
      const baseDir = app && typeof app.getPath === 'function' ? app.getPath('userData') : path.join(__dirname, '..', '..');
      cachedLogPath = path.join(baseDir, 'copycat.log');
    } catch {
      cachedLogPath = path.join(__dirname, '..', '..', 'copycat.log');
    }
  }
  return cachedLogPath;
}

function getLogStream() {
  if (!logStream) {
    try {
      if (!rotationChecked) {
        rotationChecked = true;
        rotateLogFileIfLarge(getLogFilePath());
      }
      logStream = fs.createWriteStream(getLogFilePath(), { flags: 'a', encoding: 'utf8' });
      logStream.on('error', () => { logStream = null; });
    } catch {}
  }
  return logStream;
}

class Logger {
  constructor(scope = 'Main') {
    this.scope = scope;
    this.prefix = `[VLCopyCat:${scope}]`;
  }

  static getLogFile() {
    return getLogFilePath();
  }

  static writeToFile(level, scope, message, meta) {
    try {
      if (sessionCapReached) return;
      const stamp = new Date().toISOString();
      let line = `[${stamp}] [${level.toUpperCase()}] [${scope}] ${message}${formatMeta(meta)}\n`;
      sessionBytesWritten += Buffer.byteLength(line);
      if (sessionBytesWritten > MAX_SESSION_LOG_BYTES) {
        sessionCapReached = true;
        line = `[${stamp}] [WARN] [Logger] Log limit for this session reached; further lines are not written to the file.\n`;
      }
      const stream = getLogStream();
      if (stream && stream.writable) {
        stream.write(line);
      } else {
        fs.appendFile(getLogFilePath(), line, 'utf8', () => {});
      }
    } catch {
      // Safe fallback: never crash on file logging errors
    }
  }

  static formatTime() {
    const d = new Date();
    const h = String(d.getHours()).padStart(2, '0');
    const m = String(d.getMinutes()).padStart(2, '0');
    const s = String(d.getSeconds()).padStart(2, '0');
    const ms = String(d.getMilliseconds()).padStart(3, '0');
    return `${h}:${m}:${s}.${ms}`;
  }

  log(level, message, ...args) {
    const time = Logger.formatTime();
    const tag = `${time} ${this.prefix}`;
    const meta = args.length > 0 ? (args.length === 1 ? args[0] : args) : null;

    if (level === 'error') {
      console.error(tag, message, ...args);
      Logger.writeToFile('error', this.scope, message, meta);
    } else if (level === 'warn') {
      console.warn(tag, message, ...args);
      Logger.writeToFile('warn', this.scope, message, meta);
    } else if (level === 'debug') {
      if (process.env.COPYCAT_DEBUG) {
        console.debug(tag, message, ...args);
        Logger.writeToFile('debug', this.scope, message, meta);
      }
    } else {
      console.log(tag, message, ...args);
      if (process.env.COPYCAT_DEBUG) {
        Logger.writeToFile('info', this.scope, message, meta);
      }
    }
  }

  info(msg, ...args) {
    this.log('info', msg, ...args);
  }

  warn(msg, ...args) {
    this.log('warn', msg, ...args);
  }

  error(msg, ...args) {
    this.log('error', msg, ...args);
  }

  debug(msg, ...args) {
    this.log('debug', msg, ...args);
  }

  forScope(childScope) {
    return new Logger(childScope);
  }
}

const defaultLogger = new Logger('Main');

module.exports = {
  Logger,
  rotateLogFileIfLarge,
  formatMeta,
  logger: defaultLogger,
  createLogger: (scope) => new Logger(scope)
};
