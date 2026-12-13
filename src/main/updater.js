// src/main/updater.js
// GitHub Releases Auto-Updater Engine for VLCopyCat

const https = require('https');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { URL } = require('url');
const { spawn } = require('child_process');
const { shell, app } = require('electron');
const { createLogger } = require('./logger');

const logger = createLogger('Updater');
const GITHUB_REPO = 'georgschneider96-collab/CopyCat-media-player';
const RELEASE_DOWNLOAD_PREFIX = `https://github.com/${GITHUB_REPO}/releases/download/`;

// The asset found by the last successful update check. Only this main-process copy is
// trusted for downloading; whatever the renderer sends back is ignored.
let lastCheckedAsset = null;

function isTrustedReleaseUrl(url) {
  return typeof url === 'string' && url.startsWith(RELEASE_DOWNLOAD_PREFIX);
}

/**
 * Reduce an asset name to a plain file name (no folders, no traversal, no odd characters).
 */
function sanitizeAssetFileName(name) {
  const base = path.basename(String(name || ''))
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/^[.\s_]+/, '')
    .trim();
  if (!base || base === '.' || base === '..') return 'CopyCat-Update-Setup.exe';
  return base.toLowerCase().endsWith('.exe') ? base : `${base}.exe`;
}

/**
 * Compare semantic versions (vX.Y.Z) with proper pre-release tag handling
 * @param {string} currentVer
 * @param {string} latestTag
 * @returns {boolean} True if latestTag is newer than currentVer
 */
function isNewerVersion(currentVer, latestTag) {
  if (!latestTag || !currentVer) return false;
  const cleanCurr = (currentVer || '').replace(/^v/i, '').trim();
  const cleanLate = (latestTag || '').replace(/^v/i, '').trim();

  const [coreCurr, preCurr] = cleanCurr.split('-', 2);
  const [coreLate, preLate] = cleanLate.split('-', 2);

  const pCurr = (coreCurr || '').split('.').map((n) => parseInt(n, 10) || 0);
  const pLate = (coreLate || '').split('.').map((n) => parseInt(n, 10) || 0);

  for (let i = 0; i < Math.max(pCurr.length, pLate.length); i++) {
    const c = pCurr[i] || 0;
    const l = pLate[i] || 0;
    if (l > c) return true;
    if (l < c) return false;
  }

  // Core versions are identical (e.g. 1.3.0 vs 1.3.0-beta.1):
  // A release without pre-release suffix is newer than one with pre-release.
  if (!preCurr && preLate) return false; // 1.3.0 stable is newer than 1.3.0-beta.1
  if (preCurr && !preLate) return true;  // 1.3.0-beta.1 -> 1.3.0 stable is an upgrade
  return false;
}

/**
 * Extract trusted SHA-256 checksum for release asset from release body or companion metadata
 * @param {Object} release
 * @param {Object} asset
 * @returns {string|null}
 */
function extractExpectedSha256(release, asset) {
  if (!release || !asset) return null;
  const body = release.body || '';
  const assetName = asset.name || '';

  // 1. Filename-bound hash: `<hash> *CopyCat-Setup.exe` or `CopyCat-Setup.exe: <hash>`
  if (assetName) {
    const escapedName = assetName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const nameBoundPattern = new RegExp(`(?:^|[\\r\\n])\\s*([a-fA-F0-9]{64})\\s+[*]?${escapedName}|(?:^|[\\r\\n])\\s*${escapedName}[:\\s]+([a-fA-F0-9]{64})`, 'i');
    const match = body.match(nameBoundPattern);
    if (match) return (match[1] || match[2]).toLowerCase();
  }

  // A bare "SHA-256: <hash>" without the file name is not accepted: it could belong to any
  // asset of the release. (Releases ship SHA256SUMS.txt with "<hash> *<file>" lines.)
  return null;
}

/**
 * Parse companion checksum file content, strictly bound to target assetName if provided
 * @param {string} content
 * @param {string} assetName
 * @returns {string|null}
 */
function parseCompanionSha256(content, assetName = '', { assetSpecificFile = false } = {}) {
  if (!content || typeof content !== 'string') return null;
  const trimmed = content.trim();

  // 1. Filename-bound hash in multi-line checksum files (e.g. SHA256SUMS.txt)
  if (assetName) {
    const escapedName = assetName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const nameBound = trimmed.match(new RegExp(`(?:^|[\\r\\n])\\s*([a-fA-F0-9]{64})\\s+[*]?${escapedName}(?:[\\r\\n]|$)`
      + `|(?:^|[\\r\\n])\\s*${escapedName}[:\\s]+([a-fA-F0-9]{64})(?:[\\r\\n]|$)`, 'i'));
    if (nameBound) return (nameBound[1] || nameBound[2]).toLowerCase();

    // If file is YAML (e.g. latest.yml), check for filename followed by sha256 property
    const yamlAssetMatch = trimmed.match(new RegExp(`(?:url|path):\\s*${escapedName}[\\s\\S]*?sha256:\\s*([a-fA-F0-9]{64})`, 'i'));
    if (yamlAssetMatch) return yamlAssetMatch[1].toLowerCase();
  }

  // Electron Builder YAML (version:/sha512:) without the asset's own entry: never guess.
  if (/^version:\s*/m.test(trimmed) || /sha512:\s*/i.test(trimmed)) {
    return null;
  }

  // 2. A bare hash is only trusted from a companion file named after the asset
  //    ("<asset>.sha256"), where the file name itself does the binding.
  if (assetSpecificFile) {
    const lines = trimmed.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (lines.length === 1) {
      const singleMatch = lines[0].match(/^([a-fA-F0-9]{64})\b/);
      if (singleMatch) return singleMatch[1].toLowerCase();
    }
  }

  return null;
}

/**
 * Fetch remote companion .sha256 checksum file with HTTPS and filename binding
 * @param {string} url
 * @param {string} assetName
 * @param {number} maxRedirects
 * @returns {Promise<string|null>}
 */
function fetchCompanionSha256(url, assetName = '', maxRedirects = 4, assetSpecificFile = null) {
  return new Promise((resolve) => {
    if (!url || maxRedirects <= 0) return resolve(null);
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'https:') return resolve(null);
      if (assetSpecificFile === null) {
        // Decided from the original release URL (redirect targets have opaque names).
        const fileName = decodeURIComponent(parsed.pathname.split('/').pop() || '');
        assetSpecificFile = Boolean(assetName) && fileName.toLowerCase() === `${assetName}.sha256`.toLowerCase();
      }
    } catch {
      return resolve(null);
    }
    https.get(url, { headers: { 'User-Agent': 'CopyCat-Media-Player' }, timeout: 6000 }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return fetchCompanionSha256(res.headers.location, assetName, maxRedirects - 1, assetSpecificFile).then(resolve);
      }
      if (res.statusCode !== 200) return resolve(null);
      let content = '';
      res.setEncoding('utf8');
      res.on('data', chunk => content += chunk);
      res.on('end', () => {
        resolve(parseCompanionSha256(content, assetName, { assetSpecificFile }));
      });
    }).on('error', () => resolve(null));
  });
}

/**
 * Query GitHub Releases API for latest release info
 * @returns {Promise<Object>}
 */
function checkForUpdates() {
  const packageJsonPath = path.join(__dirname, '..', '..', 'package.json');
  let currentVersion = '1.0.0';
  try {
    const pkg = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
    currentVersion = pkg.version || '1.0.0';
  } catch (err) {
    logger.warn('Could not read the app version from package.json:', err.message);
  }

  return new Promise((resolve) => {
    const reqOptions = {
      hostname: 'api.github.com',
      path: `/repos/${GITHUB_REPO}/releases/latest`,
      headers: {
        'User-Agent': 'CopyCat-Media-Player',
        'Accept': 'application/vnd.github.v3+json'
      }
    };

    const req = https.get(reqOptions, (res) => {
      let data = '';
      res.setEncoding('utf8'); // release notes can contain multi-byte characters
      res.on('data', (chunk) => {
        data += chunk;
      });

      res.on('end', () => {
        try {
          if (res.statusCode !== 200) {
            logger.warn(`GitHub API returned status ${res.statusCode}`);
            return resolve({ ok: false, error: `GitHub API status ${res.statusCode}` });
          }

          const release = JSON.parse(data);
          const latestTag = release.tag_name || '';
          const isNewer = isNewerVersion(currentVersion, latestTag);

          let asset = null;
          let checksumAsset = null;
          if (Array.isArray(release.assets) && release.assets.length > 0) {
            asset = release.assets.find((a) => a.name.toLowerCase().includes('setup') && a.name.endsWith('.exe'))
              || release.assets.find((a) => a.name.endsWith('.exe'))
              || release.assets[0];

            checksumAsset = release.assets.find((a) =>
              a.name.endsWith('.sha256') ||
              a.name.toLowerCase().includes('sha256sums') ||
              a.name.toLowerCase().includes('checksums')
            ) || release.assets.find((a) => a.name === 'latest.yml');
          }

          const expectedSha256 = extractExpectedSha256(release, asset);

          lastCheckedAsset = (asset && isNewer) ? {
            name: asset.name,
            size: asset.size,
            downloadUrl: asset.browser_download_url,
            sha256: expectedSha256,
            checksumUrl: checksumAsset ? checksumAsset.browser_download_url : null
          } : null;

          logger.info(`Update check: current=${currentVersion}, latest=${latestTag}, available=${isNewer}`);
          resolve({
            ok: true,
            updateAvailable: isNewer,
            currentVersion: `v${currentVersion.replace(/^v/i, '')}`,
            latestVersion: latestTag,
            releaseName: release.name || latestTag,
            releaseNotes: release.body || '',
            releaseUrl: release.html_url || '',
            asset: asset ? {
              name: asset.name,
              size: asset.size,
              downloadUrl: asset.browser_download_url,
              sha256: expectedSha256,
              checksumUrl: checksumAsset ? checksumAsset.browser_download_url : null
            } : null
          });
        } catch (err) {
          logger.error('Failed to parse update release response:', err.message);
          resolve({ ok: false, error: err.message });
        }
      });
    });

    req.on('error', (err) => {
      logger.warn('Update request network error:', err.message);
      resolve({ ok: false, error: err.message });
    });

    req.setTimeout(8000, () => {
      req.destroy();
      logger.warn('Update check timed out after 8s');
      resolve({ ok: false, error: 'Request timed out' });
    });
  });
}

/** SHA-256 of a file on disk (lower-case hex). */
function hashFileSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

/**
 * Download update setup asset with strict HTTPS, atomic staging, mandatory SHA-256 verification, and PE binary checks
 * @param {string} downloadUrl
 * @param {string} assetName
 * @param {Function} onProgress
 * @param {string} expectedSha256 Mandatory verified SHA-256 checksum
 * @param {number} maxRedirects
 * @returns {Promise<string>} Downloaded verified file path
 */
function downloadUpdateAsset(downloadUrl, assetName, onProgress, expectedSha256 = null, maxRedirects = 6) {
  return new Promise((resolve, reject) => {
    // Fail closed: Mandatory verified SHA-256 checksum required
    if (!expectedSha256 || !/^[a-fA-F0-9]{64}$/.test(expectedSha256)) {
      return reject(new Error('Update aborted: Missing or malformed verified SHA-256 checksum for update asset'));
    }

    const finalName = sanitizeAssetFileName(assetName);
    // Stage in a fresh, randomly named folder rather than at a predictable %TEMP% path.
    let stagingDir;
    try {
      stagingDir = fs.mkdtempSync(path.join(os.tmpdir(), 'copycat-update-'));
    } catch (err) {
      return reject(new Error(`Could not create update staging folder: ${err.message}`));
    }
    const destPath = path.join(stagingDir, finalName);
    const tempPartPath = path.join(stagingDir, `${finalName}.part`);

    function cleanup() {
      // Only called on failure: remove the whole private staging folder.
      try { fs.rmSync(stagingDir, { recursive: true, force: true }); } catch {}
    }

    function get(currentUrl, redirectsLeft) {
      if (redirectsLeft <= 0) {
        cleanup();
        return reject(new Error('Too many redirects while downloading update'));
      }

      let parsed;
      try {
        parsed = new URL(currentUrl);
      } catch (urlErr) {
        cleanup();
        return reject(new Error(`Invalid download URL: ${urlErr.message}`));
      }

      if (parsed.protocol !== 'https:') {
        cleanup();
        return reject(new Error(`Insecure download protocol rejected: ${parsed.protocol}. Only HTTPS allowed.`));
      }

      const req = https.get({
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || 443,
        path: parsed.pathname + parsed.search,
        headers: {
          'User-Agent': 'CopyCat-Media-Player',
          'Accept': 'application/octet-stream'
        }
      }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          try {
            const nextUrl = new URL(res.headers.location, currentUrl).href;
            return get(nextUrl, redirectsLeft - 1);
          } catch (redErr) {
            cleanup();
            return reject(new Error(`Invalid redirect URL: ${redErr.message}`));
          }
        }

        if (res.statusCode !== 200) {
          cleanup();
          return reject(new Error(`Download failed with HTTP ${res.statusCode}`));
        }

        const total = parseInt(res.headers['content-length'] || '0', 10);
        let transferred = 0;
        let lastReport = 0;
        const hash = crypto.createHash('sha256');
        const fileStream = fs.createWriteStream(tempPartPath);

        res.on('data', (chunk) => {
          transferred += chunk.length;
          hash.update(chunk);
          const now = Date.now();
          if (now - lastReport > 80 || transferred === total) {
            lastReport = now;
            const percent = total > 0 ? Math.round((transferred / total) * 100) : 0;
            if (onProgress) onProgress({ percent, transferred, total });
          }
        });

        res.pipe(fileStream);

        fileStream.on('finish', () => {
          fileStream.close(() => {
            try {
              // 1. Content size validation
              if (total > 0 && transferred !== total) {
                cleanup();
                return reject(new Error(`Incomplete download: transferred ${transferred}/${total} bytes`));
              }

              // 2. Computed SHA-256 hash & verification
              const computedSha256 = hash.digest('hex');
              logger.info(`Downloaded asset SHA-256: ${computedSha256}`);

              if (computedSha256.toLowerCase() !== expectedSha256.toLowerCase()) {
                cleanup();
                logger.error(`Cryptographic verification failure! Expected SHA-256: ${expectedSha256}, Got: ${computedSha256}`);
                return reject(new Error(`Checksum mismatch! Expected: ${expectedSha256}, Got: ${computedSha256}`));
              }
              logger.info(`Cryptographic SHA-256 verification successful: ${computedSha256}`);

              // 3. Binary header validation (Windows PE MZ signature: 0x4D, 0x5A)
              const fd = fs.openSync(tempPartPath, 'r');
              const headerBuf = Buffer.alloc(2);
              fs.readSync(fd, headerBuf, 0, 2, 0);
              fs.closeSync(fd);

              if (headerBuf[0] !== 0x4D || headerBuf[1] !== 0x5A) {
                cleanup();
                return reject(new Error('Downloaded asset is not a valid Windows executable (missing MZ signature)'));
              }

              // 4. Atomic move to final destination
              if (fs.existsSync(destPath)) {
                try { fs.unlinkSync(destPath); } catch {}
              }
              fs.renameSync(tempPartPath, destPath);
              logger.info(`Asset verified and atomically placed: ${destPath}`);
              resolve(destPath);
            } catch (postErr) {
              cleanup();
              reject(postErr);
            }
          });
        });

        fileStream.on('error', (err) => {
          cleanup();
          reject(err);
        });
      });

      req.on('error', (err) => {
        cleanup();
        reject(err);
      });

      req.setTimeout(30000, () => {
        req.destroy();
        cleanup();
        reject(new Error('Update download timed out after 30s'));
      });
    }

    get(downloadUrl, maxRedirects);
  });
}

/**
 * Download update and launch the Windows installer
 * @param {Object} asset
 * @param {BrowserWindow} win
 * @returns {Promise<Object>}
 */
async function downloadAndInstallUpdate(_requestedAsset, win, deps = {}) {
  // Never trust download details coming from the renderer: use the asset that this
  // process found itself, re-checking GitHub if there is none yet.
  if (!lastCheckedAsset) {
    const check = typeof deps.check === 'function' ? deps.check : checkForUpdates;
    try { await check(); } catch (err) { logger.debug('Update check before download failed:', err.message); }
  }
  const asset = lastCheckedAsset;
  if (!asset || !asset.downloadUrl || !isTrustedReleaseUrl(asset.downloadUrl)) {
    if (win && !win.isDestroyed()) {
      win.webContents.send('updater:error', { error: 'No download asset available' });
    }
    return { ok: false, error: 'No download asset' };
  }

  try {
    logger.info(`Starting download of update asset: ${asset.name}`);
    let expectedSha256 = asset.sha256 || null;
    if (!expectedSha256 && asset.checksumUrl && isTrustedReleaseUrl(asset.checksumUrl)) {
      try {
        expectedSha256 = await fetchCompanionSha256(asset.checksumUrl, asset.name);
        if (expectedSha256) {
          logger.info(`Retrieved companion SHA-256 checksum: ${expectedSha256}`);
        }
      } catch (chkErr) {
        logger.warn('Failed to fetch companion checksum:', chkErr.message);
      }
    }

    // Fail closed: Never launch or stage updates without verified SHA-256 checksum
    if (!expectedSha256 || !/^[a-fA-F0-9]{64}$/.test(expectedSha256)) {
      const errMsg = 'Update aborted: Missing verified SHA-256 checksum for update asset';
      logger.error(errMsg);
      if (win && !win.isDestroyed()) {
        win.webContents.send('updater:error', { error: errMsg });
      }
      return { ok: false, error: errMsg };
    }

    const downloadedPath = await downloadUpdateAsset(
      asset.downloadUrl,
      asset.name,
      (progress) => {
        if (win && !win.isDestroyed()) {
          win.webContents.send('updater:downloadProgress', progress);
        }
      },
      expectedSha256
    );

    logger.info(`Download completed successfully: ${downloadedPath}`);
    if (win && !win.isDestroyed()) {
      win.webContents.send('updater:downloadComplete', { path: downloadedPath });
    }

    // Launch downloaded installer and quit current app instance
    setTimeout(async () => {
      // Hash the file on disk again right before running it: the download was verified as it
      // streamed in, and the file must not have been swapped in the meantime.
      const onDiskSha256 = await hashFileSha256(downloadedPath).catch(() => null);
      if (!onDiskSha256 || onDiskSha256 !== expectedSha256.toLowerCase()) {
        const errMsg = 'Update aborted: the downloaded installer changed on disk before launch';
        logger.error(`${errMsg} (expected ${expectedSha256}, got ${onDiskSha256})`);
        try { fs.unlinkSync(downloadedPath); } catch {}
        if (win && !win.isDestroyed()) {
          win.webContents.send('updater:error', { error: errMsg });
        }
        return;
      }
      try {
        const child = spawn(downloadedPath, [], {
          detached: true,
          stdio: 'ignore'
        });
        child.unref();
      } catch (launchErr) {
        logger.warn('Direct launch failed, attempting shell.openPath:', launchErr.message);
        shell.openPath(downloadedPath);
      }
      app.quit();
    }, 1000);

    return { ok: true, path: downloadedPath };
  } catch (err) {
    logger.error('Update download or installation error:', err.message);
    if (win && !win.isDestroyed()) {
      win.webContents.send('updater:error', { error: err.message });
    }
    return { ok: false, error: err.message };
  }
}

module.exports = {
  GITHUB_REPO,
  isTrustedReleaseUrl,
  sanitizeAssetFileName,
  isNewerVersion,
  checkForUpdates,
  downloadUpdateAsset,
  downloadAndInstallUpdate,
  extractExpectedSha256,
  parseCompanionSha256,
  fetchCompanionSha256,
  hashFileSha256
};
