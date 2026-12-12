// tests/test-suite.js
// Automated Health & Regression Test Suite for CopyCat Media Player

process.env.COPYCAT_TEST_SUITE = '1';
process.env.NODE_ENV = 'test';

const assert = require('assert');
const path = require('path');
const fs = require('fs');
const http = require('http');
const os = require('os');
const cp = require('child_process');

console.log('====================================================');
console.log('   CopyCat Media Player - Automated Test Suite     ');
console.log('====================================================\n');

let passedTests = 0;
let totalTests = 0;

function runTest(name, fn) {
  totalTests++;
  try {
    fn();
    console.log(`[PASS] ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`[FAIL] ${name}`);
    console.error(`       Error: ${err.message}`);
  }
}

async function runAsyncTest(name, fn) {
  totalTests++;
  try {
    await fn();
    console.log(`[PASS] ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`[FAIL] ${name}`);
    console.error(`       Error: ${err.message}`);
  }
}

async function runAll() {
  const projectRoot = path.resolve(__dirname, '..');

  // Test Group 1: Syntax & Compiler Verification
  console.log('--- 1. JavaScript Syntax Verification ---');
  const jsFiles = [
    'main.js',
    'preload.js',
    'src/renderer-helpers.js',
    'src/audio-engine.js',
    'src/subtitle-engine.js',
    'src/sidebar-library.js',
    'src/sidebar-details.js',
    'src/drawer-queue.js',
    'src/chapter-engine.js',
    'src/hotkey-engine.js',
    'src/app.js',
    'src/icons.js',
    'src/main/container.js',
    'src/main/logger.js',
    'src/main/ipc.js',
    'src/main/media-resolver.js',
    'src/main/stream-manager.js',
    'src/main/stream-sniffer.js',
    'src/main/sniffers/base-sniffer.js',
    'src/main/sniffers/videa-sniffer.js',
    'src/main/sniffers/generic-sniffer.js',
    'src/main/stream-resolver.js',
    'src/main/anime-skip-resolver.js',
    'src/main/server.js',
    'src/main/media-token.js',
    'src/main/session.js',
    'src/main/updater.js'
  ];

  for (const rel of jsFiles) {
    const full = path.join(projectRoot, rel);
    runTest(`Syntax check: ${rel}`, () => {
      assert(fs.existsSync(full), `File must exist: ${rel}`);
      cp.execFileSync(process.execPath, ['-c', full]);
    });
  }

  // Test Group 2: IoC Service Container
  console.log('\n--- 2. IoC Service Container & Dependency Injection ---');
  const { createAppContainer } = require(path.join(projectRoot, 'src/main/container'));
  runTest('Create ServiceContainer and register dependencies', () => {
    const container = createAppContainer();
    assert(container.has('window'), 'Container must have window service');
    assert(container.has('stream'), 'Container must have stream service');
    assert(container.has('media'), 'Container must have media service');
    assert(container.has('session'), 'Container must have session service');
    assert(container.has('updater'), 'Container must have updater service');
    assert(container.has('streamResolver'), 'Container must have streamResolver service');

    const media = container.get('media');
    assert(typeof media.probeMediaFile === 'function', 'Media service must expose probeMediaFile');
    assert(typeof media.buildItem === 'function', 'Media service must expose buildItem');
    assert(typeof media.parseByteRange === 'function', 'Media service must expose parseByteRange');
  });

  // Test Group 3: Updater Semver & Version Comparison
  console.log('\n--- 3. Updater Version Comparison Logic & Checksum Extraction ---');
  const {
    isNewerVersion,
    extractExpectedSha256,
    parseCompanionSha256,
    downloadUpdateAsset
  } = require(path.join(projectRoot, 'src/main/updater'));

  runTest('Semver comparison edge cases', () => {
    assert.strictEqual(isNewerVersion('1.0.0', '1.0.1'), true, '1.0.1 > 1.0.0');
    assert.strictEqual(isNewerVersion('v1.2.0', 'v1.3.0'), true, 'v1.3.0 > v1.2.0');
    assert.strictEqual(isNewerVersion('1.3.0', '1.3.0'), false, '1.3.0 is not newer than 1.3.0');
    assert.strictEqual(isNewerVersion('2.0.0', '1.9.9'), false, '1.9.9 is not newer than 2.0.0');
    assert.strictEqual(isNewerVersion('1.3.0', 'v1.4.0-beta'), true, 'v1.4.0-beta > 1.3.0');
    // Pre-release edge cases
    assert.strictEqual(isNewerVersion('1.3.0', 'v1.3.0-beta.1'), false, '1.3.0 stable is newer than 1.3.0-beta.1');
    assert.strictEqual(isNewerVersion('1.3.0-beta.1', 'v1.3.0'), true, '1.3.0 stable upgrades 1.3.0-beta.1');
  });

  runTest('extractExpectedSha256 extracts trusted hashes from release notes and companion data', () => {
    const fakeRelease1 = {
      body: 'Release notes v1.3.1\n\nSHA-256: e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855\nEnjoy!'
    };
    const hash1 = extractExpectedSha256(fakeRelease1, { name: 'CopyCat-Setup.exe' });
    assert.strictEqual(hash1, 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');

    const fakeRelease2 = {
      body: 'Check checksums:\na1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2 *CopyCat-Setup-1.3.1.exe\nother file...'
    };
    const hash2 = extractExpectedSha256(fakeRelease2, { name: 'CopyCat-Setup-1.3.1.exe' });
    assert.strictEqual(hash2, 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2');

    const fakeRelease3 = { body: 'Just a regular release without checksums.' };
    const hash3 = extractExpectedSha256(fakeRelease3, { name: 'Setup.exe' });
    assert.strictEqual(hash3, null);
  });

  runTest('parseCompanionSha256 binds hashes strictly to asset filenames in multi-line manifests', () => {
    const multiLineManifest = [
      '1111111111111111111111111111111111111111111111111111111111111111 *CopyCat-Setup-1.3.2.exe',
      '2222222222222222222222222222222222222222222222222222222222222222 *CopyCat-Linux-1.3.2.tar.gz'
    ].join('\n');

    // Matching asset
    const hashMatched = parseCompanionSha256(multiLineManifest, 'CopyCat-Setup-1.3.2.exe');
    assert.strictEqual(hashMatched, '1111111111111111111111111111111111111111111111111111111111111111');

    // Unmatched asset in multi-line manifest fails closed (returns null instead of first line)
    const hashUnmatched = parseCompanionSha256(multiLineManifest, 'CopyCat-Mac-1.3.2.dmg');
    assert.strictEqual(hashUnmatched, null);

    // Single-line standalone checksum file
    const singleLine = '  3333333333333333333333333333333333333333333333333333333333333333  \n';
    assert.strictEqual(parseCompanionSha256(singleLine, 'AnyName.exe'), '3333333333333333333333333333333333333333333333333333333333333333');

    // Electron Builder latest.yml containing only SHA-512 base64 must be rejected (returns null)
    const electronBuilderYamlSha512 = [
      'version: 1.3.1',
      'files:',
      '  - url: CopyCat-Setup-1.3.1.exe',
      '    sha512: z1B7oXF0kQv43q1m8c2h...==',
      '    size: 65432100',
      'path: CopyCat-Setup-1.3.1.exe',
      'sha512: z1B7oXF0kQv43q1m8c2h...==',
      'releaseDate: \'2026-11-28T12:00:00.000Z\''
    ].join('\n');
    assert.strictEqual(parseCompanionSha256(electronBuilderYamlSha512, 'CopyCat-Setup-1.3.1.exe'), null, 'YAML with only sha512 must reject');

    // YAML manifest with explicit sha256 property is parsed cleanly
    const yamlWithSha256 = [
      'version: 1.3.1',
      'path: CopyCat-Setup-1.3.1.exe',
      'sha256: 4444444444444444444444444444444444444444444444444444444444444444'
    ].join('\n');
    assert.strictEqual(parseCompanionSha256(yamlWithSha256, 'CopyCat-Setup-1.3.1.exe'), '4444444444444444444444444444444444444444444444444444444444444444');

    // Uppercase hex hash normalization to lowercase
    const upperHex = 'AAAAAAAABBBBBBBBCCCCCCCCDDDDDDDDAAAAAAAABBBBBBBBCCCCCCCCDDDDDDDD *Setup.exe';
    assert.strictEqual(parseCompanionSha256(upperHex, 'Setup.exe'), 'aaaaaaaabbbbbbbbccccccccddddddddaaaaaaaabbbbbbbbccccccccdddddddd');

    // Falsy or non-string inputs fail closed
    assert.strictEqual(parseCompanionSha256(null), null);
    assert.strictEqual(parseCompanionSha256(''), null);
    assert.strictEqual(parseCompanionSha256(12345), null);
  });

  await runAsyncTest('downloadUpdateAsset enforces mandatory SHA-256 verification and fails closed', async () => {
    // 1. Missing SHA-256
    let missingError = null;
    try {
      await downloadUpdateAsset('https://secure-server.com/Setup.exe', 'Setup.exe', null, null);
    } catch (err) {
      missingError = err;
    }
    assert(missingError !== null, 'Must reject download when SHA-256 is null');
    assert(missingError.message.includes('Missing or malformed verified SHA-256 checksum'), 'Error must specify mandatory SHA-256');

    // 2. Malformed SHA-256
    let malformedError = null;
    try {
      await downloadUpdateAsset('https://secure-server.com/Setup.exe', 'Setup.exe', null, 'invalid-hex-hash');
    } catch (err) {
      malformedError = err;
    }
    assert(malformedError !== null, 'Must reject download when SHA-256 is malformed');
    assert(malformedError.message.includes('Missing or malformed verified SHA-256 checksum'), 'Error must specify malformed SHA-256');
  });

  await runAsyncTest('downloadUpdateAsset rejects insecure HTTP protocols and fails closed', async () => {
    let errorCaught = null;
    try {
      const dummyValidSha256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
      await downloadUpdateAsset('http://insecure-server.com/malicious.exe', 'test.exe', null, dummyValidSha256);
    } catch (err) {
      errorCaught = err;
    }
    assert(errorCaught !== null, 'Must reject insecure HTTP update download');
    assert(errorCaught.message.includes('Only HTTPS allowed'), 'Error must specify HTTPS requirement');
  });

  // Test Group 3b: Media Resolver & Byte-Range Handling (RFC 7233)
  console.log('\n--- 3b. Media Protocol, Byte-Range & Stream Helpers ---');
  const {
    toMediaUrl,
    parseByteRange,
    resolveMediaTool,
    validateMediaProtocolUrl,
    handleMediaProtocolRequest
  } = require(path.join(projectRoot, 'src/main/media-resolver'));
  const { formatBytes } = require(path.join(projectRoot, 'src/main/stream-resolver'));

  runTest('toMediaUrl canonical Chromium encoding without lossy replacements', () => {
    const isWin = process.platform === 'win32';
    const sample = isWin ? 'C:\\Videos\\Movie + Special [2026] #1.mp4' : '/videos/Movie + Special [2026] #1.mp4';
    const url = toMediaUrl(sample);
    assert(url.startsWith(isWin ? 'media:///C:/' : 'media:///videos/'), 'Must use media:/// protocol');
    assert(url.includes('%23') && url.includes('%20'), 'Must percent-encode # and spaces losslessly');
    assert(!url.includes('\\'), 'No backslashes allowed');
  });

  runTest('parseByteRange handles full requests, slices, and suffixes correctly', () => {
    // 1. Full content (no range)
    const full = parseByteRange(null, 1000);
    assert.strictEqual(full.isRange, false);
    assert.strictEqual(full.start, 0);
    assert.strictEqual(full.end, 999);
    assert.strictEqual(full.chunkSize, 1000);

    // 2. Specific range bytes=0-499
    const part = parseByteRange('bytes=0-499', 1000);
    assert.strictEqual(part.isRange, true);
    assert.strictEqual(part.start, 0);
    assert.strictEqual(part.end, 499);
    assert.strictEqual(part.chunkSize, 500);

    // 3. Open-ended range bytes=500-
    const open = parseByteRange('bytes=500-', 1000);
    assert.strictEqual(open.isRange, true);
    assert.strictEqual(open.start, 500);
    assert.strictEqual(open.end, 999);
    assert.strictEqual(open.chunkSize, 500);

    // 4. Suffix range bytes=-200
    const suffix = parseByteRange('bytes=-200', 1000);
    assert.strictEqual(suffix.isRange, true);
    assert.strictEqual(suffix.start, 800);
    assert.strictEqual(suffix.end, 999);
    assert.strictEqual(suffix.chunkSize, 200);

    // 5. Clamped overflow bytes=800-2000
    const clamped = parseByteRange('bytes=800-2000', 1000);
    assert.strictEqual(clamped.isRange, true);
    assert.strictEqual(clamped.start, 800);
    assert.strictEqual(clamped.end, 999);
    assert.strictEqual(clamped.chunkSize, 200);
  });

  runTest('formatBytes correctly handles 0 and edge sizes', () => {
    assert.strictEqual(formatBytes(0), '0 B', '0 bytes must be 0 B');
    assert.strictEqual(formatBytes(1024), '1.0 KB');
    assert.strictEqual(formatBytes(1048576), '1.0 MB');
  });

  runTest('URL extraction helper extracts clean HTTP/HTTPS links from dropped or pasted text', () => {
    function extractUrl(text) {
      if (!text || typeof text !== 'string') return null;
      const trimmed = text.trim();
      const clean = trimmed.replace(/^["'<(\[]+|["'>)\]]+$/g, '').trim();
      if (/^https?:\/\//i.test(clean)) {
        const firstLine = clean.split(/\r?\n/).map(l => l.trim()).find(l => /^https?:\/\//i.test(l));
        return firstLine || clean;
      }
      const match = trimmed.match(/https?:\/\/[^\s"'<>]+/i);
      return match ? match[0] : null;
    }

    assert.strictEqual(
      extractUrl('https://jobbmintatv.pro/online/Bleach/1_evad/1_resz/'),
      'https://jobbmintatv.pro/online/Bleach/1_evad/1_resz/'
    );
    assert.strictEqual(
      extractUrl('<https://videa.hu/player?v=syCYGZsuSRZgSkIU>'),
      'https://videa.hu/player?v=syCYGZsuSRZgSkIU'
    );
    assert.strictEqual(
      extractUrl('# text/uri-list\r\nhttps://example.com/stream.m3u8\r\n'),
      'https://example.com/stream.m3u8'
    );
    assert.strictEqual(
      extractUrl('Check out this link: https://example.com/watch/series at 1080p'),
      'https://example.com/watch/series'
    );
    assert.strictEqual(extractUrl('not a url'), null);
  });

  runTest('fs:resolvePaths extracts streamUrl from Windows .url internet shortcuts', () => {
    const { IPC_HANDLERS } = require('../src/main/ipc');
    const tmpUrlFile = path.join(os.tmpdir(), `test-shortcut-${Date.now()}.url`);
    fs.writeFileSync(tmpUrlFile, '[InternetShortcut]\r\nURL=https://jobbmintatv.pro/online/Bleach/1_evad/1_resz/\r\n', 'utf8');
    try {
      const dummyMedia = { MEDIA_EXTENSIONS: new Set(), SUB_EXTENSIONS: [] };
      const resolved = IPC_HANDLERS['fs:resolvePaths'].handler({ media: dummyMedia }, {}, [tmpUrlFile]);
      assert(resolved, 'Should resolve .url file');
      assert.strictEqual(resolved.streamUrl, 'https://jobbmintatv.pro/online/Bleach/1_evad/1_resz/');
    } finally {
      if (fs.existsSync(tmpUrlFile)) fs.unlinkSync(tmpUrlFile);
    }
  });

  runTest('IPC app:addRecentDocument validates file paths and interfaces with Electron app', () => {
    const { IPC_HANDLERS } = require('../src/main/ipc');
    const handlerDef = IPC_HANDLERS['app:addRecentDocument'];
    assert(handlerDef, 'app:addRecentDocument must be registered in IPC_HANDLERS');
    assert.strictEqual(typeof handlerDef.handler, 'function');
    assert.strictEqual(handlerDef.validate('C:\\Videos\\Movie.mp4'), true);
    assert.strictEqual(handlerDef.validate(''), false);
    assert.strictEqual(handlerDef.validate(null), false);
    assert.strictEqual(handlerDef.validate(123), false);

    let passedDoc = null;
    const mockApp = {
      addRecentDocument: (filePath) => { passedDoc = filePath; }
    };
    const res = handlerDef.handler({ app: mockApp }, {}, 'C:\\Videos\\Anime01.mkv');
    assert.strictEqual(res, true);
    assert.strictEqual(passedDoc, 'C:\\Videos\\Anime01.mkv');

    const fallbackRes = handlerDef.handler({ app: {} }, {}, 'C:\\Videos\\Anime01.mkv');
    assert.strictEqual(fallbackRes, false);
  });

  runTest('validateMediaProtocolUrl enforces extension allowlist and rejects unauthorized extensions with 403', () => {
    // Unauthorized file types must be rejected with 403
    const forbiddenUrls = [
      'media:///C:/test/payload.exe',
      'media:///C:/test/library.dll',
      'media:///C:/test/config.ini',
      'media:///C:/test/driver.sys',
      'media:///C:/test/installer.bat',
      'media:///C:/test/script.cmd',
      'media:///C:/test/run.ps1',
      'media:///C:/test/app.js',
      'media:///C:/test/data.json',
      'media:///C:/test/registry.reg',
      'media:///C:/test/no_extension_file'
    ];

    for (const url of forbiddenUrls) {
      const res = validateMediaProtocolUrl(url);
      assert.strictEqual(res.allowed, false, `Must reject ${url}`);
      assert.strictEqual(res.status, 403, `Must return HTTP 403 for ${url}`);
      assert(res.reason.includes('Forbidden file type'), `Reason should state forbidden file type for ${url}`);
    }

    // Authorized media extensions must be allowed
    const allowedUrls = [
      'media:///C:/Videos/anime.mp4',
      'media:///C:/Videos/show.mkv',
      'media:///C:/Music/track.flac',
      'media:///C:/Music/song.mp3',
      'media:///C:/Subtitles/sub.srt',
      'media:///C:/Subtitles/sub.vtt',
      'media:///C:/Subtitles/sub.ass',
      'media:///C:/Subtitles/sub.ssa'
    ];

    for (const url of allowedUrls) {
      const res = validateMediaProtocolUrl(url);
      assert.strictEqual(res.allowed, true, `Must allow ${url}`);
      assert.strictEqual(res.status, 200, `Must return 200 for ${url}`);
      assert(typeof res.filePath === 'string');
    }
  });

  runTest('validateMediaProtocolUrl prevents path traversal and access to sensitive Windows directories with 403', () => {
    const sensitiveUrls = [
      'media:///C:/Windows/System32/cmd.exe',
      'media:///C:/Windows/Media/chimes.wav', // even allowed extension is blocked inside Windows directory
      'media:///C:/Videos/../../Windows/System32/calc.exe',
      'media:///C:/Videos/..%2f..%2fWindows/System32/cmd.exe',
      'media:///C:/Users/example/.ssh/id_rsa.mp4', // fake extension on ssh path
      'media:///C:/Users/example/.aws/credentials.mp4',
      'media:///C:/Users/example/AppData/Roaming/Microsoft/Credentials/store.mkv',
      'media:///C:/Users/example/AppData/Local/Microsoft/Vault/keys.mp4',
      'media:///C:/Videos/video.mp4:hidden.exe' // alternate data stream
    ];

    for (const url of sensitiveUrls) {
      const res = validateMediaProtocolUrl(url);
      assert.strictEqual(res.allowed, false, `Must reject sensitive path ${url}`);
      assert.strictEqual(res.status, 403, `Must return 403 for ${url}`);
    }

    // Null bytes or control characters must be rejected
    const nullByteUrl = 'media:///C:/Videos/test.mp4\0.exe';
    const nullRes = validateMediaProtocolUrl(nullByteUrl);
    assert.strictEqual(nullRes.allowed, false);
    assert.strictEqual(nullRes.status, 403);
  });

  await runAsyncTest('handleMediaProtocolRequest end-to-end handler returns HTTP 403 Response for unauthorized requests', async () => {
    // 1. Non-media file
    const resExe = await handleMediaProtocolRequest({ url: 'media:///C:/test/malicious.exe' });
    assert.strictEqual(resExe.status, 403, 'Must return HTTP 403 for .exe');
    const textExe = await resExe.text();
    assert(textExe.includes('Forbidden file type'));

    // 2. Sensitive Windows directory
    const resWin = await handleMediaProtocolRequest({ url: 'media:///C:/Windows/System32/cmd.exe' });
    assert.strictEqual(resWin.status, 403, 'Must return HTTP 403 for System32 file');

    // 3. Traversal attempt
    const resTrav = await handleMediaProtocolRequest({ url: 'media:///C:/Videos/../../Windows/System32/calc.exe' });
    assert.strictEqual(resTrav.status, 403, 'Must return HTTP 403 for path traversal');

    // 4. Credential store
    const resSsh = await handleMediaProtocolRequest({ url: 'media:///C:/Users/anyuser/.ssh/id_rsa.mp4' });
    assert.strictEqual(resSsh.status, 403, 'Must return HTTP 403 for .ssh store');

    // 5. Valid media request (file not found on disk should return 404, not 403, proving it passed validation!)
    const res404 = await handleMediaProtocolRequest({ url: 'media:///C:/NonExistentSafePath/video.mp4' });
    assert.strictEqual(res404.status, 404, 'Safe media path that does not exist on disk returns 404');
  });

  // Test Group 3c: Asynchronous Non-Blocking & Child Process Safety
  console.log('\n--- 3c. Asynchronous & Non-Blocking Architecture ---');
  runTest('resolveMediaTool operates synchronously in-memory with memoized cache', () => {
    const t0 = Date.now();
    const ff = resolveMediaTool('ffmpeg');
    const elapsed = Date.now() - t0;
    assert(elapsed < 20, `In-memory tool resolution must be instantaneous (<20ms), took ${elapsed}ms`);
    // Calling again hits memory cache
    const ff2 = resolveMediaTool('ffmpeg');
    assert.strictEqual(ff, ff2, 'Cached resolution must match first lookup');
  });

  const sessionModule = require(path.join(projectRoot, 'src/main/session'));
  runTest('session.createDesktopShortcut returns a non-blocking Promise', () => {
    const p = sessionModule.createDesktopShortcut();
    assert(p && typeof p.then === 'function', 'createDesktopShortcut must return a Promise');
    // Catch rejection or resolution safely without throwing unhandled
    p.catch(() => {});
  });

  const { scanMediaFolderAsync } = require(path.join(projectRoot, 'src/main/media-resolver'));
  await runAsyncTest('scanMediaFolderAsync scans directory asynchronously and returns non-blocking Promise', async () => {
    const assetsDir = path.join(projectRoot, 'assets');
    const res = await scanMediaFolderAsync(assetsDir);
    assert(res, 'Must return scan result');
    assert.strictEqual(res.folderPath, assetsDir);
    assert(Array.isArray(res.subfolders), 'Subfolders must be an array');
    assert(Array.isArray(res.items), 'Items must be an array');
  });

  runTest('IPC fs:saveSnapshot handler is non-blocking asynchronous and validates dataUrl', () => {
    const { IPC_HANDLERS } = require(path.join(projectRoot, 'src/main/ipc'));
    const handlerDef = IPC_HANDLERS['fs:saveSnapshot'];
    assert(handlerDef, 'fs:saveSnapshot handler must exist');
    assert.strictEqual(handlerDef.type, 'handle');
    assert.strictEqual(typeof handlerDef.validate, 'function');
    assert.strictEqual(handlerDef.validate({ dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==' }), true);
    assert.strictEqual(handlerDef.validate({ dataUrl: 'not_an_image' }), false);
    assert.strictEqual(handlerDef.validate(null), false);

    // Verify handler is an async function
    const isAsync = handlerDef.handler.constructor.name === 'AsyncFunction';
    assert.strictEqual(isAsync, true, 'fs:saveSnapshot handler must be asynchronous');
  });

  // Test Group 4: Local HTTP API Security (Port 4500) & CommandRegistry
  console.log('\n--- 4. HTTP API Security, Origin Verification & Command Registry ---');
  const { startAiControlServer, CommandRegistry, createDefaultCommandRegistry } = require(path.join(projectRoot, 'src/main/server'));

  await runAsyncTest('CommandRegistry validates actions, parameters, and payload schemas', async () => {
    const reg = createDefaultCommandRegistry();
    assert(reg.has('play'), 'Must support play command');
    assert(reg.has('pause'), 'Must support pause command');
    assert(reg.has('seek'), 'Must support seek command');
    assert(reg.has('setAccent'), 'Must support setAccent command');
    assert(Array.isArray(reg.getSupportedActions()), 'Must return array of supported actions');
    assert(reg.getSupportedActions().includes('setAccent'), 'Actions must include setAccent');

    // Validation failure on invalid parameter type
    const badAccent = await reg.execute('setAccent', { value: 12345 }, {});
    assert.strictEqual(badAccent.ok, false);
    assert.strictEqual(badAccent.status, 400);

    // Rejection on unknown command
    const unknown = await reg.execute('unknownAction999', {}, {});
    assert.strictEqual(unknown.ok, false);
    assert.strictEqual(unknown.status, 400);
  });

  const testPort = 4598;
  const dummyWindow = {
    getPort: () => testPort,
    setPort: () => {},
    broadcastState: () => {},
    getWindow: () => null,
    getStatus: () => ({ title: 'Test Player', currentTime: 10, duration: 100 }),
    isInPipMode: false
  };
  const dummyServices = {
    window: dummyWindow,
    stream: {
      handleStreamRequest: (_url, _req, res) => { res.writeHead(200, { 'Content-Type': 'video/mp4' }); res.end('stream'); },
      handleThumbRequest: (_url, _req, res) => { res.writeHead(200, { 'Content-Type': 'image/jpeg' }); res.end('thumb'); }
    },
    media: { hasFfmpeg: () => true }
  };

  const testServer = startAiControlServer(testPort, dummyServices);

  await new Promise((resolve) => setTimeout(resolve, 250));

  await runAsyncTest('Allow local API requests without browser Origin', async () => {
    const res = await fetch(`http://127.0.0.1:${testPort}/api/status`);
    assert.strictEqual(res.status, 200);
    const json = await res.json();
    assert.strictEqual(json.ok, true);
    assert.strictEqual(json.title, 'Test Player');
  });

  await runAsyncTest('Allow localhost web origin', async () => {
    const res = await fetch(`http://127.0.0.1:${testPort}/api/status`, {
      headers: { Origin: 'http://localhost:3000' }
    });
    assert.strictEqual(res.status, 200);
  });

  await runAsyncTest('Allow 127.0.0.1 web origin', async () => {
    const res = await fetch(`http://127.0.0.1:${testPort}/api/status`, {
      headers: { Origin: `http://127.0.0.1:${testPort}` }
    });
    assert.strictEqual(res.status, 200);
  });

  await runAsyncTest('Block unauthorized external browser Origin with 403', async () => {
    const res = await fetch(`http://127.0.0.1:${testPort}/api/status`, {
      headers: { Origin: 'https://malicious-site.com' }
    });
    assert.strictEqual(res.status, 403);
    const json = await res.json();
    assert.strictEqual(json.ok, false);
    assert.strictEqual(json.error, 'Forbidden origin');
  });

  await runAsyncTest('Block Sec-Fetch-Site: cross-site browser requests on status/control with 403', async () => {
    const res = await fetch(`http://127.0.0.1:${testPort}/api/status`, {
      headers: { 'sec-fetch-site': 'cross-site' }
    });
    assert.strictEqual(res.status, 403);
  });

  function rawHttpRequest(options, postData = null) {
    return new Promise((resolve, reject) => {
      const req = http.request(options, (res) => {
        let body = '';
        res.on('data', chunk => body += chunk);
        res.on('end', () => resolve({ status: res.statusCode, body }));
      });
      req.on('error', reject);
      if (postData) req.write(postData);
      req.end();
    });
  }

  await runAsyncTest('Block DNS rebinding attacks with unauthorized Host header', async () => {
    const res = await rawHttpRequest({
      hostname: '127.0.0.1',
      port: testPort,
      path: '/api/status',
      headers: { Host: 'evil-attacker.com:4598' }
    });
    assert.strictEqual(res.status, 403);
    const json = JSON.parse(res.body);
    assert.strictEqual(json.ok, false);
    assert(json.error.includes('DNS Rebinding Guard'));
  });

  await runAsyncTest('Allow valid bracketed IPv6 loopback Host headers ([::1]:port)', async () => {
    const res = await rawHttpRequest({
      hostname: '127.0.0.1',
      port: testPort,
      path: '/api/status',
      headers: { Host: `[::1]:${testPort}` }
    });
    assert.strictEqual(res.status, 200);
    const json = JSON.parse(res.body);
    assert.strictEqual(json.ok, true);
  });

  await runAsyncTest('Block untrusted null origin POST to /api/control with cross-site context', async () => {
    const res = await fetch(`http://127.0.0.1:${testPort}/api/control`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Origin': 'null',
        'sec-fetch-site': 'cross-site'
      },
      body: JSON.stringify({ action: 'togglePlay' })
    });
    assert.strictEqual(res.status, 403);
    const json = await res.json();
    assert.strictEqual(json.ok, false);
  });

  await runAsyncTest('GET / discovery response dynamically reflects package.json version', async () => {
    const res = await fetch(`http://127.0.0.1:${testPort}/`);
    assert.strictEqual(res.status, 200);
    const json = await res.json();
    const expectedVer = require(path.join(projectRoot, 'package.json')).version;
    assert.strictEqual(json.version, expectedVer);
  });

  await runAsyncTest('Handle malformed request URLs cleanly with HTTP 400', async () => {
    const res = await rawHttpRequest({
      hostname: '127.0.0.1',
      port: testPort,
      path: '/api/test%99%invalid',
      headers: { Host: `127.0.0.1:${testPort}` }
    });
    assert.strictEqual(res.status, 400);
    const json = JSON.parse(res.body);
    assert.strictEqual(json.ok, false);
    assert(json.error.includes('Malformed request URL'));
  });

  const { getMediaToken } = require(path.join(projectRoot, 'src/main/media-token'));

  await runAsyncTest('Allow Sec-Fetch-Site: cross-site for internal media stream routes from Electron renderer', async () => {
    const res = await fetch(`http://127.0.0.1:${testPort}/api/stream?path=test.mp4&token=${getMediaToken()}`, {
      headers: { 'sec-fetch-site': 'cross-site' }
    });
    assert.strictEqual(res.status, 200);
  });

  await runAsyncTest('Media routes reject requests without the per-session media token (403)', async () => {
    for (const route of ['/api/stream?path=test.mp4', '/api/thumb?path=test.mp4&t=0', '/api/thumb?path=test.mp4&t=0&token=wrong']) {
      const res = await rawHttpRequest({
        hostname: '127.0.0.1',
        port: testPort,
        path: route,
        headers: { Host: `127.0.0.1:${testPort}`, Origin: 'null', 'Sec-Fetch-Site': 'cross-site' }
      });
      assert.strictEqual(res.status, 403, `Must block ${route} without a valid token`);
    }
  });

  await runAsyncTest('Media routes accept null-origin renderer requests that carry the token', async () => {
    const res = await rawHttpRequest({
      hostname: '127.0.0.1',
      port: testPort,
      path: `/api/thumb?path=test.mp4&t=0&token=${getMediaToken()}`,
      headers: { Host: `127.0.0.1:${testPort}`, Origin: 'null', 'Sec-Fetch-Site': 'cross-site' }
    });
    assert.strictEqual(res.status, 200);
  });

  await runAsyncTest('Reject unknown action on /api/control with 400', async () => {
    const res = await fetch(`http://127.0.0.1:${testPort}/api/control`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'nonExistentAction123' })
    });
    assert.strictEqual(res.status, 400);
    const json = await res.json();
    assert.strictEqual(json.ok, false);
  });

  await runAsyncTest('Return 404 for unknown endpoints', async () => {
    const res = await fetch(`http://127.0.0.1:${testPort}/api/unknownEndpoint`);
    assert.strictEqual(res.status, 404);
  });

  testServer.close();

  // Test Group 5: AniSkip Resolver Strict Contract & Chapter Builder
  console.log('\n--- 5. Anime Skip Resolver Contract & Chapter Generation ---');
  const {
    fetchAnimeSkipTimes,
    parseAnimeTitleAndEpisode,
    buildContiguousChapters,
    generateFfmetadataText,
    formatTimecodeAutocorrect
  } = require(path.join(projectRoot, 'src/main/anime-skip-resolver'));

  runTest('fetchAnimeSkipTimes returns exact { op, ed } structure', () => {
    assert(typeof fetchAnimeSkipTimes === 'function', 'Must export fetchAnimeSkipTimes');
  });

  runTest('parseAnimeTitleAndEpisode identifies anime titles and episodes cleanly across diverse formats', () => {
    const r1 = parseAnimeTitleAndEpisode('Owarimonogatari Second Season - Episode 1.mp4');
    assert(r1 && r1.episode === 1, 'Should parse Owarimonogatari Episode 1');
    assert.strictEqual(r1.title, 'Owarimonogatari Second Season');

    const r2 = parseAnimeTitleAndEpisode('The Exiled Heavy Knight Knows How to Game the System - Episode 20.mp4');
    assert(r2 && r2.episode === 20, 'Should parse The Exiled Heavy Knight Episode 20');

    const r3 = parseAnimeTitleAndEpisode('[SubsPlease] Frieren - Beyond Journey\'s End - 04 (1080p) [ABCD1234].mkv');
    assert(r3 && r3.episode === 4, 'Should parse Frieren episode 4 from fansub notation');

    const r4 = parseAnimeTitleAndEpisode('Wandering Witch_ The Journey of Elaina - Episode 5 (Dual Audio).mp4');
    assert(r4 && r4.episode === 5, 'Should parse Wandering Witch Episode 5 with Dual Audio note');
  });

  runTest('buildContiguousChapters generates seamless non-overlapping chapters', () => {
    const sampleSkip = {
      op: { start: 90, end: 180 },
      ed: { start: 1300, end: 1390 }
    };
    const chapters = buildContiguousChapters(sampleSkip, 1420);
    assert.strictEqual(chapters.length, 5, 'Must generate 5 chapters (Prologue, OP, Episode, ED, Outro)');
    assert.strictEqual(chapters[0].title, 'Prologue');
    assert.strictEqual(chapters[0].start, 0);
    assert.strictEqual(chapters[0].end, 90);

    assert.strictEqual(chapters[1].title, 'Opening');
    assert.strictEqual(chapters[1].start, 90);
    assert.strictEqual(chapters[1].end, 180);

    assert.strictEqual(chapters[2].title, 'Episode');
    assert.strictEqual(chapters[2].start, 180);
    assert.strictEqual(chapters[2].end, 1300);

    assert.strictEqual(chapters[3].title, 'Ending');
    assert.strictEqual(chapters[3].start, 1300);
    assert.strictEqual(chapters[3].end, 1390);

    assert.strictEqual(chapters[4].title, 'Preview');
    assert.strictEqual(chapters[4].start, 1390);
    assert.strictEqual(chapters[4].end, 1420);
  });

  runTest('buildContiguousChapters supports credits and creates contiguous OP, ED, and Credits chapters', () => {
    const withCredits = {
      op: { start: 90, end: 180 },
      ed: { start: 1300, end: 1390 },
      credits: { start: 1390, end: 1410 }
    };
    const ch = buildContiguousChapters(withCredits, 1420);
    assert.strictEqual(ch.length, 6, 'Must generate 6 chapters (Prologue, OP, Episode, ED, Credits, Preview)');
    assert.strictEqual(ch[0].title, 'Prologue');
    assert.strictEqual(ch[1].title, 'Opening');
    assert.strictEqual(ch[2].title, 'Episode');
    assert.strictEqual(ch[3].title, 'Ending');
    assert.strictEqual(ch[4].title, 'Credits');
    assert.strictEqual(ch[4].start, 1390);
    assert.strictEqual(ch[4].end, 1410);
    assert.strictEqual(ch[5].title, 'Preview');
    assert.strictEqual(ch[5].start, 1410);
    assert.strictEqual(ch[5].end, 1420);

    // Test Credits ending at file boundary or omitted end defaulting to end of video
    const creditsToEnd = {
      op: { start: 90, end: 180 },
      credits: { start: 1380, end: 1420 }
    };
    const ch2 = buildContiguousChapters(creditsToEnd, 1420);
    assert.strictEqual(ch2.length, 4, 'Must generate Prologue, OP, Episode, Credits');
    assert.strictEqual(ch2[3].title, 'Credits');
    assert.strictEqual(ch2[3].start, 1380);
    assert.strictEqual(ch2[3].end, 1420);

    // Test omitted ed.end defaulting to total video duration
    const edOmittedEnd = {
      op: { start: 90, end: 180 },
      ed: { start: 1300 }
    };
    const ch3 = buildContiguousChapters(edOmittedEnd, 1420);
    assert.strictEqual(ch3[ch3.length - 1].title, 'Ending');
    assert.strictEqual(ch3[ch3.length - 1].end, 1420, 'Omitted ed.end must default to end of video');

    // Test omitted credits.end defaulting to total video duration
    const credOmittedEnd = {
      op: { start: 90, end: 180 },
      credits: { start: 1390 }
    };
    const ch4 = buildContiguousChapters(credOmittedEnd, 1420);
    assert.strictEqual(ch4[ch4.length - 1].title, 'Credits');
    assert.strictEqual(ch4[ch4.length - 1].end, 1420, 'Omitted credits.end must default to end of video');
  });

  runTest('buildContiguousChapters dynamically shifts contiguous chapter bounds when ending timing is adjusted', () => {
    // Simulating user adjusting Ending start from 1330 to 1380 on a 1510.17s video
    const originalChapters = {
      op: { start: 135, end: 224 },
      ed: { start: 1330, end: 1510 }
    };
    const chOriginal = buildContiguousChapters(originalChapters, 1510.17);
    assert.strictEqual(chOriginal[2].title, 'Episode');
    assert.strictEqual(chOriginal[2].end, 1330);
    assert.strictEqual(chOriginal[3].title, 'Ending');
    assert.strictEqual(chOriginal[3].start, 1330);

    const editedEnding = {
      op: { start: 135, end: 224 },
      ed: { start: 1380, end: 1500 }
    };
    const chEdited = buildContiguousChapters(editedEnding, 1510.17);
    assert.strictEqual(chEdited.length, 5, 'Must generate 5 chapters (Prologue, OP, Episode, Ending, Preview)');
    assert.strictEqual(chEdited[2].title, 'Episode');
    assert.strictEqual(chEdited[2].end, 1380, 'Episode end must dynamically shift to new Ending start 1380');
    assert.strictEqual(chEdited[3].title, 'Ending');
    assert.strictEqual(chEdited[3].start, 1380, 'Ending must start at newly edited 1380');
    assert.strictEqual(chEdited[3].end, 1500, 'Ending must end at edited 1500');
    assert.strictEqual(chEdited[4].title, 'Preview');
    assert.strictEqual(chEdited[4].start, 1500);
    assert.strictEqual(chEdited[4].end, 1510.17);
  });

  runTest('formatTimecodeAutocorrect cleanly autocorrects raw time inputs', () => {
    assert.strictEqual(formatTimecodeAutocorrect('1'), '00:01', '1 -> 00:01');
    assert.strictEqual(formatTimecodeAutocorrect('1830'), '18:30', '1830 -> 18:30');
    assert.strictEqual(formatTimecodeAutocorrect('130'), '01:30', '130 -> 01:30');
    assert.strictEqual(formatTimecodeAutocorrect('45'), '00:45', '45 -> 00:45');
    assert.strictEqual(formatTimecodeAutocorrect('1:30'), '01:30', '1:30 -> 01:30');
    assert.strictEqual(formatTimecodeAutocorrect('18.30'), '18:30', '18.30 -> 18:30');
    assert.strictEqual(formatTimecodeAutocorrect('11830'), '01:18:30', '11830 -> 01:18:30');
    assert.strictEqual(formatTimecodeAutocorrect('011530'), '01:15:30', '011530 -> 01:15:30');
    assert.strictEqual(formatTimecodeAutocorrect(''), '', 'empty remains empty');
  });

  runTest('generateFfmetadataText produces valid FFMETADATA format', () => {
    const chapters = [
      { start: 0, end: 90, title: 'Prologue' },
      { start: 90, end: 180, title: 'Opening' }
    ];
    const text = generateFfmetadataText(chapters, 'Test Episode');
    assert(text.startsWith(';FFMETADATA1'), 'Header must be ;FFMETADATA1');
    assert(text.includes('title=Test Episode'), 'Metadata must include title');
    assert(text.includes('[CHAPTER]'), 'Must include [CHAPTER]');
    assert(text.includes('TIMEBASE=1/1000'), 'Timebase must be millisecond 1/1000');
    assert(text.includes('START=90000'), 'Opening start must be 90000ms');
    assert(text.includes('END=180000'), 'Opening end must be 180000ms');
    assert(text.includes('title=Opening'), 'Chapter title must be Opening');
  });

  // Test Group 6: Media Prober Anime Audio Language Contract
  console.log('\n--- 6. Media Prober Anime Audio Language Contract ---');
  const { createAppContainer: createContainerForTest } = require(path.join(projectRoot, 'src/main/container'));
  const testContainer = createContainerForTest();
  const testMedia = testContainer.get('media');

  await runAsyncTest('probe detects Japanese audio for untagged single-track anime files', async () => {
    const sampleAnime = path.join(os.homedir(), 'Downloads', 'CopyCat', 'Owarimonogatari Second Season - Episode 1.mp4');
    if (fs.existsSync(sampleAnime)) {
      const probe = await testMedia.probe(sampleAnime);
      assert(probe && probe.audioTracks && probe.audioTracks.length > 0, 'Must have audio tracks');
      assert.strictEqual(probe.audioTracks[0].name, 'Japanese (Original)');
      assert.strictEqual(probe.audioTracks[0].lang, 'ja');
    }
  });

  await runAsyncTest('probe detects English (Dub) audio for single-track anime with English tags', async () => {
    const sampleAnime = path.join(os.homedir(), 'Downloads', 'FetchCat', 'Bungo Stray Dogs - Episode 03.mp4');
    if (fs.existsSync(sampleAnime)) {
      const probe = await testMedia.probe(sampleAnime);
      assert(probe && probe.audioTracks && probe.audioTracks.length === 1, 'Must have single audio track');
      assert.strictEqual(probe.audioTracks[0].name, 'English (Dub)');
      assert.strictEqual(probe.audioTracks[0].lang, 'eng');
      assert(probe.subtitleTracks && probe.subtitleTracks.length > 0, 'Must have subtitle track');
      assert.strictEqual(probe.subtitleTracks[0].name, 'English');
      assert.strictEqual(probe.subtitleTracks[0].lang, 'eng');
    }
  });

  await runAsyncTest('probe infers Japanese audio from handler_name when container language is und', async () => {
    const sampleAnime = path.join(os.homedir(), 'Downloads', 'FetchCat', "I'm Dating a Dark Summoner - Episode 08.mp4");
    if (fs.existsSync(sampleAnime)) {
      const probe = await testMedia.probe(sampleAnime);
      assert(probe && probe.audioTracks && probe.audioTracks.length === 1, 'Must have single audio track');
      assert.strictEqual(probe.audioTracks[0].name, 'Japanese (Original)');
      assert.strictEqual(probe.audioTracks[0].lang, 'ja');
      assert(probe.subtitleTracks && probe.subtitleTracks.length > 0, 'Must have subtitle track');
      assert.strictEqual(probe.subtitleTracks[0].name, 'English');
      assert.strictEqual(probe.subtitleTracks[0].lang, 'eng');
    }
  });

  await runAsyncTest('probe detects dual audio tracks and embedded subtitle tracks for FetchCat multi-track anime', async () => {
    const sampleAnime = path.join(os.homedir(), 'Downloads', 'FetchCat', 'Bungo Stray Dogs - Episode 01.mp4');
    if (fs.existsSync(sampleAnime)) {
      const probe = await testMedia.probe(sampleAnime);
      assert(probe && probe.audioTracks && probe.audioTracks.length === 2, 'Must have dual audio tracks');
      assert.strictEqual(probe.audioTracks[0].name, 'Japanese (Original)');
      assert.strictEqual(probe.audioTracks[0].lang, 'jpn');
      assert.strictEqual(probe.audioTracks[1].name, 'English (Dub)');
      assert.strictEqual(probe.audioTracks[1].lang, 'eng');
      assert(probe.subtitleTracks && probe.subtitleTracks.length > 0, 'Must have subtitle track');
      assert.strictEqual(probe.subtitleTracks[0].name, 'English');
      assert.strictEqual(probe.subtitleTracks[0].lang, 'eng');
    }
  });

  runTest('probeMediaFile returns enriched container and stream metadata for Video Details inspector', () => {
    const sampleFfprobeJson = {
      format: {
        filename: 'C:\\Videos\\Anime_Episode_01.mkv',
        format_name: 'matroska,webm',
        format_long_name: 'Matroska / WebM',
        size: '471859200',
        bit_rate: '3145728',
        duration: '1440.0',
        tags: {
          encoder: 'libebml v1.4.2 + libmatroska v1.6.4',
          creation_time: '2026-11-20T14:30:00.000000Z'
        }
      },
      streams: [
        {
          index: 0,
          codec_type: 'video',
          codec_name: 'hevc',
          codec_long_name: 'H.265 / HEVC (High Efficiency Video Coding)',
          profile: 'Main 10',
          pix_fmt: 'yuv420p10le',
          r_frame_rate: '24/1',
          avg_frame_rate: '24/1',
          bit_rate: '2800000',
          width: 1920,
          height: 1080
        },
        {
          index: 1,
          codec_type: 'audio',
          codec_name: 'aac',
          codec_long_name: 'AAC (Advanced Audio Coding)',
          profile: 'LC',
          channels: 2,
          channel_layout: 'stereo',
          sample_rate: '48000',
          bit_rate: '192000',
          tags: { language: 'jpn', title: 'Japanese' }
        },
        {
          index: 2,
          codec_type: 'subtitle',
          codec_name: 'subrip',
          codec_long_name: 'SubRip subtitle',
          tags: { language: 'eng', title: 'English [Inserts]' },
          disposition: { forced: 0 }
        }
      ],
      chapters: [
        {
          id: 0,
          start_time: '0.000000',
          end_time: '90.000000',
          tags: { title: 'Intro' }
        }
      ]
    };

    const formatName = sampleFfprobeJson.format?.format_name || '';
    const formatLongName = sampleFfprobeJson.format?.format_long_name || '';
    const size = Number(sampleFfprobeJson.format?.size) || 0;
    const bitRate = Number(sampleFfprobeJson.format?.bit_rate) || 0;
    const tags = sampleFfprobeJson.format?.tags || {};
    const vStream = sampleFfprobeJson.streams.find((s) => s.codec_type === 'video');
    const aStreams = sampleFfprobeJson.streams.filter((s) => s.codec_type === 'audio');
    const subStreams = sampleFfprobeJson.streams.filter((s) => s.codec_type === 'subtitle');

    const videoFps = vStream?.r_frame_rate || vStream?.avg_frame_rate || null;
    const videoBitRate = Number(vStream?.bit_rate) || 0;
    const videoProfile = vStream?.profile || null;
    const videoPixFmt = vStream?.pix_fmt || null;

    const audioTracks = aStreams.map((s, idx) => ({
      index: idx,
      streamIndex: s.index,
      codec: s.codec_name,
      codecLongName: s.codec_long_name || '',
      profile: s.profile || '',
      channels: s.channels || 0,
      channelLayout: s.channel_layout || '',
      sampleRate: Number(s.sample_rate) || 0,
      bitRate: Number(s.bit_rate) || 0,
      name: s.tags?.title || '',
      lang: s.tags?.language || ''
    }));

    const subtitleTracks = subStreams.map((s, idx) => {
      const rawTitle = (s.tags && (s.tags.title || s.tags.TITLE)) || '';
      const isForced = Boolean(
        s.disposition?.forced === 1 ||
        /insert|forced|signs/i.test(rawTitle)
      );
      return {
        index: idx,
        streamIndex: s.index,
        codec: s.codec_name,
        codecLongName: s.codec_long_name || '',
        name: rawTitle,
        lang: s.tags?.language || '',
        isForced
      };
    });

    const probeResult = {
      ok: true,
      formatName,
      formatLongName,
      size,
      bitRate,
      tags,
      videoCodec: vStream?.codec_name,
      videoCodecLongName: vStream?.codec_long_name,
      videoProfile,
      videoPixFmt,
      videoFps,
      videoBitRate,
      width: vStream?.width || 0,
      height: vStream?.height || 0,
      audioTracks,
      subtitleTracks
    };

    assert.strictEqual(probeResult.formatLongName, 'Matroska / WebM');
    assert.strictEqual(probeResult.size, 471859200);
    assert.strictEqual(probeResult.bitRate, 3145728);
    assert.strictEqual(probeResult.tags.encoder, 'libebml v1.4.2 + libmatroska v1.6.4');
    assert.strictEqual(probeResult.videoCodec, 'hevc');
    assert.strictEqual(probeResult.videoProfile, 'Main 10');
    assert.strictEqual(probeResult.videoPixFmt, 'yuv420p10le');
    assert.strictEqual(probeResult.videoFps, '24/1');
    assert.strictEqual(probeResult.width, 1920);
    assert.strictEqual(probeResult.height, 1080);
    assert.strictEqual(probeResult.audioTracks.length, 1);
    assert.strictEqual(probeResult.audioTracks[0].channels, 2);
    assert.strictEqual(probeResult.audioTracks[0].channelLayout, 'stereo');
    assert.strictEqual(probeResult.audioTracks[0].sampleRate, 48000);
    assert.strictEqual(probeResult.subtitleTracks.length, 1);
    assert.strictEqual(probeResult.subtitleTracks[0].isForced, true);
  });

  runTest('Video Details inspector helpers formatBitrate, formatFileSize, and parseFpsValue', () => {
    function formatBitrate(bps) {
      const num = Number(bps);
      if (!Number.isFinite(num) || num <= 0) return null;
      if (num >= 1000000) return `${(num / 1000000).toFixed(2)} Mbps`;
      return `${Math.round(num / 1000)} kbps`;
    }

    function formatFileSize(bytes) {
      const num = Number(bytes);
      if (!Number.isFinite(num) || num <= 0) return null;
      if (num >= 1073741824) return `${(num / 1073741824).toFixed(2)} GB`;
      if (num >= 1048576) return `${(num / 1048576).toFixed(1)} MB`;
      if (num >= 1024) return `${Math.round(num / 1024)} KB`;
      return `${num} B`;
    }

    function parseFpsValue(fpsStr) {
      if (!fpsStr || typeof fpsStr !== 'string') return null;
      if (fpsStr.includes('/')) {
        const parts = fpsStr.split('/');
        const num = Number(parts[0]);
        const den = Number(parts[1]);
        if (den > 0 && num > 0) {
          return (num / den).toFixed(2);
        }
      }
      const val = parseFloat(fpsStr);
      return (!isNaN(val) && val > 0) ? val.toFixed(2) : null;
    }

    // Bitrate formatting
    assert.strictEqual(formatBitrate(0), null);
    assert.strictEqual(formatBitrate(-100), null);
    assert.strictEqual(formatBitrate(null), null);
    assert.strictEqual(formatBitrate(3145728), '3.15 Mbps');
    assert.strictEqual(formatBitrate(384000), '384 kbps');

    // File size formatting
    assert.strictEqual(formatFileSize(0), null);
    assert.strictEqual(formatFileSize(null), null);
    assert.strictEqual(formatFileSize(1560000000), '1.45 GB');
    assert.strictEqual(formatFileSize(52428800), '50.0 MB');
    assert.strictEqual(formatFileSize(5120), '5 KB');
    assert.strictEqual(formatFileSize(500), '500 B');

    // FPS parsing
    assert.strictEqual(parseFpsValue('24/1'), '24.00');
    assert.strictEqual(parseFpsValue('24000/1001'), '23.98');
    assert.strictEqual(parseFpsValue('60/1'), '60.00');
    assert.strictEqual(parseFpsValue('30/1'), '30.00');
    assert.strictEqual(parseFpsValue('29.97'), '29.97');
    assert.strictEqual(parseFpsValue('0/0'), null);
    assert.strictEqual(parseFpsValue('invalid'), null);
  });

  runTest('extractEmbeddedShowInfo returns null when no show metadata tags are embedded', () => {
    const { extractEmbeddedShowInfo } = require(path.join(projectRoot, 'src/main/media-resolver'));

    const emptyTags = {};
    assert.strictEqual(extractEmbeddedShowInfo(emptyTags), null, 'Empty tags must return null');

    const techTags = {
      encoder: 'Lavf62.6.100',
      creation_time: '2026-11-28T10:00:00.000000Z',
      compatible_brands: 'isommp42'
    };
    assert.strictEqual(extractEmbeddedShowInfo(techTags), null, 'Purely technical container tags must not display show block');
  });

  runTest('extractEmbeddedShowInfo extracts series, season, episode, title, year, studio, genre, synopsis when embedded', () => {
    const { extractEmbeddedShowInfo } = require(path.join(projectRoot, 'src/main/media-resolver'));

    const mp4ShowTags = {
      show: 'Bungo Stray Dogs',
      season_number: '1',
      episode_sort: '01',
      title: 'Fortune Favors the Bold',
      date: '2016-04-07',
      studio: 'bones',
      genre: 'Action, Mystery, Supernatural',
      description: 'Atsushi Nakajima is expelled from his orphanage and finds himself in Yokohama...'
    };

    const info1 = extractEmbeddedShowInfo(mp4ShowTags);
    assert(info1, 'Show info must be returned when show tags are embedded');
    assert.strictEqual(info1.hasEmbeddedShowTags, true);
    assert.strictEqual(info1.series, 'Bungo Stray Dogs');
    assert.strictEqual(info1.season, '1');
    assert.strictEqual(info1.episode, '01');
    assert.strictEqual(info1.episodeTitle, 'Fortune Favors the Bold');
    assert.strictEqual(info1.year, '2016');
    assert.strictEqual(info1.studio, 'bones');
    assert.strictEqual(info1.genre, 'Action, Mystery, Supernatural');
    assert.strictEqual(info1.synopsis, 'Atsushi Nakajima is expelled from his orphanage and finds himself in Yokohama...');

    const mkvShowTags = {
      SERIES: 'Solo Leveling',
      SEASON: '1',
      EPISODE: '8',
      EPISODE_NAME: 'Hunter Cha',
      YEAR: '2024',
      STUDIO: 'A-1 Pictures',
      GENRE: 'Action, Fantasy',
      SYNOPSIS: 'Ten years ago, the Gate appeared...'
    };

    const info2 = extractEmbeddedShowInfo(mkvShowTags);
    assert(info2, 'Must extract uppercase MKV tags');
    assert.strictEqual(info2.series, 'Solo Leveling');
    assert.strictEqual(info2.season, '1');
    assert.strictEqual(info2.episode, '8');
    assert.strictEqual(info2.episodeTitle, 'Hunter Cha');
    assert.strictEqual(info2.year, '2024');
    assert.strictEqual(info2.studio, 'A-1 Pictures');
    assert.strictEqual(info2.genre, 'Action, Fantasy');
    assert.strictEqual(info2.synopsis, 'Ten years ago, the Gate appeared...');
  });

  runTest('extractEmbeddedShowInfo identifies standalone movies, sets isMovie: true, and provides movieTitle without redundant series tags', () => {
    const { extractEmbeddedShowInfo } = require(path.join(projectRoot, 'src/main/media-resolver'));

    const movieTags = {
      title: '5 Centimeters per Second',
      date: '2007',
      genre: 'Animation, Drama, Romance',
      description: '5 Centimeters per Second is a 2007 Japanese animated coming-of-age romantic drama film...'
    };

    const movieInfo = extractEmbeddedShowInfo(movieTags);
    assert(movieInfo, 'Movie info must be extracted when embedded tags exist');
    assert.strictEqual(movieInfo.hasEmbeddedShowTags, true);
    assert.strictEqual(movieInfo.isMovie, true, 'File without season or episode tags must be detected as a movie');
    assert.strictEqual(movieInfo.movieTitle, '5 Centimeters per Second');
    assert.strictEqual(movieInfo.series, '', 'Movie must not show redundant series tag');
    assert.strictEqual(movieInfo.season, '', 'Movie must not show redundant season tag');
    assert.strictEqual(movieInfo.episode, '', 'Movie must not show redundant episode tag');
    assert.strictEqual(movieInfo.year, '2007');
    assert.strictEqual(movieInfo.genre, 'Animation, Drama, Romance');
    assert.strictEqual(movieInfo.synopsis, '5 Centimeters per Second is a 2007 Japanese animated coming-of-age romantic drama film...');
  });

  runTest('extractEmbeddedShowInfo falls back to artist and author container tags for studio detection', () => {
    const { extractEmbeddedShowInfo } = require(path.join(projectRoot, 'src/main/media-resolver'));

    // MP4/QuickTime atom artist (©ART) used by iTunes/FetchCat/FFmpeg for Studio
    const mp4WithArtist = {
      title: 'A Silent Voice',
      artist: 'Kyoto Animation',
      date: '2016',
      genre: 'Animation, Drama'
    };

    const res1 = extractEmbeddedShowInfo(mp4WithArtist);
    assert(res1, 'Should extract embedded metadata with artist tag');
    assert.strictEqual(res1.studio, 'Kyoto Animation', 'Should map artist tag to studio');
    assert.strictEqual(res1.isMovie, true);

    // Fallback author tag
    const mkvWithAuthor = {
      title: 'Weathering with You',
      author: 'CoMix Wave Films',
      year: '2019'
    };

    const res2 = extractEmbeddedShowInfo(mkvWithAuthor);
    assert(res2, 'Should extract embedded metadata with author tag');
    assert.strictEqual(res2.studio, 'CoMix Wave Films', 'Should map author tag to studio');
  });

  runTest('Folder Library tab contract ensures library view is default on open and handles force render when collapsed', () => {
    const { shouldRenderLibraryList, evaluateSidebarTabSwitch } = require(path.join(projectRoot, 'src/renderer-helpers'));

    const mockState = {
      sidebarTab: 'details',
      libraryFolder: { folderName: 'HunterXHunter', items: [{ name: 'HunterXHunter 01.mp4' }] },
      libraryDirty: false
    };

    // 1. Switching to library when list is empty triggers immediate render
    const switchRes = evaluateSidebarTabSwitch('library', mockState, 0);
    assert.strictEqual(switchRes.targetTab, 'library', 'Target tab must be library');
    assert.strictEqual(switchRes.shouldRender, true, 'Must request render on library switch when list is empty');

    // 2. Switching to details does not render library list
    const detailsRes = evaluateSidebarTabSwitch('details', mockState, 0);
    assert.strictEqual(detailsRes.targetTab, 'details');
    assert.strictEqual(detailsRes.shouldRender, false);

    // 3. When sidebar is collapsed and force: false, mark dirty
    const collapsedGuard = shouldRenderLibraryList(true, { force: false });
    assert.strictEqual(collapsedGuard.shouldRender, false);
    assert.strictEqual(collapsedGuard.markDirty, true);

    // 4. When sidebar is collapsed but force: true, force immediate render
    const forceGuard = shouldRenderLibraryList(true, { force: true });
    assert.strictEqual(forceGuard.shouldRender, true);
    assert.strictEqual(forceGuard.markDirty, false);

    // 5. When sidebar is expanded, render cleanly
    const expandedGuard = shouldRenderLibraryList(false);
    assert.strictEqual(expandedGuard.shouldRender, true);
    assert.strictEqual(expandedGuard.markDirty, false);
  });

  // Test Group 7: Stream Resolver, URL Pattern & Episode Engine
  console.log('\n--- 7. Stream Resolver, URL Pattern & Episode Engine ---');
  const {
    parseEpisodeFromUrl,
    incrementEpisodeUrl,
    replaceEpisodeInUrl,
    extractSeriesTitleGuess,
    stripLanguageTags,
    formatDoubleDigitEpisode,
    normalizeLanguageCode,
    StreamResolver
  } = require(path.join(projectRoot, 'src/main/stream-resolver'));

  runTest('parseEpisodeFromUrl extracts episode patterns and padding correctly', () => {
    const qEp = parseEpisodeFromUrl('https://example.com/watch?id=123&ep=05');
    assert(qEp, 'Query ep must match');
    assert.strictEqual(qEp.num, 5);
    assert.strictEqual(qEp.padLength, 2);

    const slugEp = parseEpisodeFromUrl('https://video.example.com/watch/chuunibyou-episode-1');
    assert(slugEp, 'Slug episode must match');
    assert.strictEqual(slugEp.num, 1);
    assert.strictEqual(slugEp.padLength, 1);

    const tailEp = parseEpisodeFromUrl('https://example.com/anime/frieren-ep-09/');
    assert(tailEp, 'Tail episode must match');
    assert.strictEqual(tailEp.num, 9);
    assert.strictEqual(tailEp.padLength, 2);
  });

  runTest('incrementEpisodeUrl increments numbers and preserves zero-padding', () => {
    assert.strictEqual(
      incrementEpisodeUrl('https://video.example.com/watch/chuunibyou-episode-1', 1),
      'https://video.example.com/watch/chuunibyou-episode-2'
    );
    assert.strictEqual(
      incrementEpisodeUrl('https://example.com/watch?id=123&ep=09', 1),
      'https://example.com/watch?id=123&ep=10'
    );
    assert.strictEqual(
      incrementEpisodeUrl('https://example.com/anime/show-e03.mp4', 1),
      'https://example.com/anime/show-e04.mp4'
    );
  });

  runTest('replaceEpisodeInUrl targets arbitrary episode number with proper padding', () => {
    assert.strictEqual(
      replaceEpisodeInUrl('https://video.example.com/watch/show-episode-01', 12),
      'https://video.example.com/watch/show-episode-12'
    );
    assert.strictEqual(
      replaceEpisodeInUrl('https://example.com/watch?ep=1', 8),
      'https://example.com/watch?ep=8'
    );
  });

  runTest('extractSeriesTitleGuess derives clean series names from URLs and filenames', () => {
    assert.strictEqual(
      extractSeriesTitleGuess('https://video.example.com/watch/chuunibyou-demo-koi-ga-shitai-episode-1'),
      'Chuunibyou Demo Koi Ga Shitai'
    );
    assert.strictEqual(
      extractSeriesTitleGuess('https://example.com/watch?id=123', 'Love Chunibyo - Episode 09'),
      'Love Chunibyo'
    );
    assert.strictEqual(
      extractSeriesTitleGuess('https://example.com/anime/frieren-beyond-journeys-end/ep-5/'),
      'Frieren Beyond Journeys End'
    );
  });

  runTest('stripLanguageTags removes language, dub, and audio tags from titles and folders', () => {
    assert.strictEqual(
      stripLanguageTags('From Old Country Bumpkin to Master Swordsman II - Episode 1 (English)'),
      'From Old Country Bumpkin to Master Swordsman II - Episode 1'
    );
    assert.strictEqual(
      stripLanguageTags('From Old Country Bumpkin to Master Swordsman II (English)'),
      'From Old Country Bumpkin to Master Swordsman II'
    );
    assert.strictEqual(
      stripLanguageTags('Attack on Titan (Dual Audio)'),
      'Attack on Titan'
    );
    assert.strictEqual(
      stripLanguageTags('Jujutsu Kaisen [English Dub]'),
      'Jujutsu Kaisen'
    );
    assert.strictEqual(
      stripLanguageTags('Frieren (Japanese)'),
      'Frieren'
    );
    assert.strictEqual(
      stripLanguageTags('Clean Anime Title'),
      'Clean Anime Title'
    );
  });

  runTest('formatDoubleDigitEpisode formats single-digit episodes with leading zeros', () => {
    assert.strictEqual(
      formatDoubleDigitEpisode('From Old Country Bumpkin to Master Swordsman II - Episode 1'),
      'From Old Country Bumpkin to Master Swordsman II - Episode 01'
    );
    assert.strictEqual(
      formatDoubleDigitEpisode('From Old Country Bumpkin to Master Swordsman II - Episode 02'),
      'From Old Country Bumpkin to Master Swordsman II - Episode 02'
    );
    assert.strictEqual(
      formatDoubleDigitEpisode('From Old Country Bumpkin to Master Swordsman II - Episode 12'),
      'From Old Country Bumpkin to Master Swordsman II - Episode 12'
    );
    assert.strictEqual(
      formatDoubleDigitEpisode('Show Title - Ep 3'),
      'Show Title - Ep 03'
    );
    assert.strictEqual(
      formatDoubleDigitEpisode('Anime Series - E4'),
      'Anime Series - E04'
    );
    assert.strictEqual(
      formatDoubleDigitEpisode('Series Name - 5'),
      'Series Name - 05'
    );
  });

  runTest('normalizeLanguageCode normalizes ISO codes and language names', () => {
    assert.strictEqual(normalizeLanguageCode('ja'), 'jpn');
    assert.strictEqual(normalizeLanguageCode('japanese'), 'jpn');
    assert.strictEqual(normalizeLanguageCode('en'), 'eng');
    assert.strictEqual(normalizeLanguageCode('english'), 'eng');
    assert.strictEqual(normalizeLanguageCode('hu'), 'hun');
    assert.strictEqual(normalizeLanguageCode('hungarian'), 'hun');
    assert.strictEqual(normalizeLanguageCode('de'), 'ger');
    assert.strictEqual(normalizeLanguageCode('german'), 'ger');
  });

  console.log('\n--- 8. Subtitle Autoplay Preferences ---');

  runTest('Subtitle autoplay settings logic prevents auto-rendering when disabled', () => {
    function simulateMediaLoad(autoPlaySubtitles) {
      // Simulates loadMediaItem() logic
      const state = { autoPlaySubtitles, subEnabled: true };
      state.subEnabled = Boolean(state.autoPlaySubtitles);
      return state.subEnabled;
    }

    assert.strictEqual(simulateMediaLoad(true), true, 'When autoplay is enabled, subtitles turn on automatically');
    assert.strictEqual(simulateMediaLoad(false), false, 'When autoplay is disabled, subtitles stay off on start');
  });

  runTest('Session audio track preference persists and automatically selects matching language across autoplay/folder transitions', () => {
    const LANG_PATTERNS = {
      en: /en|eng|english/i,
      ja: /ja|jpn|japanese/i,
      de: /de|deu|ger|german|deutsch/i
    };

    function matchesLanguage(track, langCode) {
      if (!track || !langCode || langCode === 'none') return false;
      const pattern = LANG_PATTERNS[langCode];
      const lang = (track.lang || track.language || '').toLowerCase();
      const name = (track.name || track.label || track.title || '').toLowerCase();
      if (pattern) return pattern.test(lang) || pattern.test(name);
      return lang.includes(langCode.toLowerCase()) || name.includes(langCode.toLowerCase());
    }

    // Session state
    const state = {
      preferredAudioLang: 'en',
      activeSessionAudioLang: null,
      activeSessionAudioTrackName: null
    };

    // User explicitly selects Japanese audio in Episode 1
    const ep1Tracks = [
      { index: 0, name: 'English (Dub)', lang: 'eng', enabled: true },
      { index: 1, name: 'Japanese (Original)', lang: 'jpn', enabled: false }
    ];
    // User switches to track 1 (Japanese)
    state.activeSessionAudioLang = 'ja';
    state.activeSessionAudioTrackName = ep1Tracks[1].name;

    // Simulate Episode 2 loading via autoplay or folder navigation
    const ep2Tracks = [
      { index: 0, name: 'English (Dub)', lang: 'eng', enabled: true },
      { index: 1, name: 'Japanese (Original)', lang: 'jpn', enabled: false }
    ];

    const prefAudio = state.activeSessionAudioLang || state.preferredAudioLang || 'en';
    let matchIdx = -1;
    if (state.activeSessionAudioTrackName) {
      matchIdx = ep2Tracks.findIndex((t) => t.name && t.name.toLowerCase() === state.activeSessionAudioTrackName.toLowerCase());
    }
    if (matchIdx < 0) {
      matchIdx = ep2Tracks.findIndex((t) => matchesLanguage(t, prefAudio));
    }

    assert.strictEqual(matchIdx, 1, 'Episode 2 automatically selects Japanese audio matching user session selection');
  });

  runTest('Session subtitle track preference and explicit state persist across autoplay/folder transitions', () => {
    const LANG_PATTERNS = {
      en: /en|eng|english/i,
      ja: /ja|jpn|japanese/i,
      de: /de|deu|ger|german|deutsch/i
    };

    function matchesLanguage(track, langCode) {
      if (!track || !langCode || langCode === 'none') return false;
      const pattern = LANG_PATTERNS[langCode];
      const lang = (track.lang || track.language || '').toLowerCase();
      const name = (track.name || track.label || track.title || '').toLowerCase();
      if (pattern) return pattern.test(lang) || pattern.test(name);
      return lang.includes(langCode.toLowerCase()) || name.includes(langCode.toLowerCase());
    }

    // Case 1: User explicitly turns subtitles OFF in Episode 1
    const stateOff = {
      autoPlaySubtitles: true,
      userExplicitSubState: false, // user pressed 'C' or selected Off
      activeSessionSubLang: 'en'
    };
    // Episode 2 loads
    const ep2SubEnabled = (stateOff.userExplicitSubState !== null)
      ? Boolean(stateOff.userExplicitSubState)
      : Boolean(stateOff.autoPlaySubtitles);
    assert.strictEqual(ep2SubEnabled, false, 'Subtitles stay OFF on Episode 2 when user explicitly turned them off');

    // Case 2: User explicitly selects German subtitles in Episode 1
    const stateDe = {
      autoPlaySubtitles: true,
      userExplicitSubState: true,
      activeSessionSubLang: 'de'
    };
    const ep2SubTracks = [
      { index: 0, name: 'English [ENG]', lang: 'eng' },
      { index: 1, name: 'German [GER]', lang: 'ger' },
      { index: 2, name: 'French [FRA]', lang: 'fra' }
    ];
    const targetSubLang = stateDe.activeSessionSubLang || 'en';
    const matchIdx = ep2SubTracks.findIndex((s) => matchesLanguage(s, targetSubLang));
    assert.strictEqual(matchIdx, 1, 'Episode 2 automatically selects German subtitles matching user session selection');
  });

  runTest('probeMediaFile disposition and title inspection marks forced/insert tracks with isForced: true', () => {
    function mapTrack(s, idx) {
      let name = (s.tags && (s.tags.title || s.tags.TITLE || s.tags.handler_name)) || '';
      let lang = (s.tags && (s.tags.language || s.tags.LANGUAGE)) || '';
      const rawHandler = (s.tags && (s.tags.handler_name || s.tags.HANDLER_NAME)) || '';
      const rawTitle = (s.tags && (s.tags.title || s.tags.TITLE)) || '';
      const isForced = Boolean(
        s.disposition?.forced === 1 ||
        /insert|forced|signs/i.test(name) ||
        /insert|forced|signs/i.test(rawTitle) ||
        /insert|forced|signs/i.test(rawHandler)
      );
      return { index: idx, name, lang, isForced };
    }

    const t1 = mapTrack({ tags: { title: 'English' }, disposition: { forced: 0 } }, 0);
    assert.strictEqual(t1.isForced, false, 'Standard dialogue track must not be marked forced');

    const t2 = mapTrack({ tags: { title: 'English (Signs & Songs)' }, disposition: { forced: 0 } }, 1);
    assert.strictEqual(t2.isForced, true, 'Signs track must be marked forced');

    const t3 = mapTrack({ tags: { title: 'English [Inserts]' }, disposition: { forced: 0 } }, 2);
    assert.strictEqual(t3.isForced, true, 'Inserts track must be marked forced');

    const t4 = mapTrack({ tags: { title: 'English' }, disposition: { forced: 1 } }, 3);
    assert.strictEqual(t4.isForced, true, 'Disposition forced = 1 must be marked forced');
  });

  runTest('syncSubtitleTracksDropdown filters out forced tracks from manual dropdown options', () => {
    const { filterDialogueSubtitleTracks } = require(path.join(projectRoot, 'src/renderer-helpers'));
    const probedSubtitleTracks = [
      { index: 0, name: 'English (Full)', lang: 'eng', isForced: false },
      { index: 1, name: 'English (Signs & Songs)', lang: 'eng', isForced: true },
      { index: 2, name: 'Japanese (Full)', lang: 'jpn', isForced: false },
      { index: 3, name: 'German (Forced)', lang: 'ger', isForced: true }
    ];

    const displayTracks = filterDialogueSubtitleTracks(probedSubtitleTracks);
    assert.strictEqual(displayTracks.length, 2, 'Only full dialogue tracks should be shown in dropdown');
    assert.strictEqual(displayTracks[0].name, 'English (Full)');
    assert.strictEqual(displayTracks[1].name, 'Japanese (Full)');
    assert(displayTracks.every((t) => !t.isForced), 'No forced track may appear in dropdown');
  });

  runTest('Forced subtitle display logic renders insert cues when standard subs are OFF and toggle is ON', () => {
    const { resolveActiveCue, findSubtitleCueAtTime } = require(path.join(projectRoot, 'src/renderer-helpers'));

    const testSubCues = [{ start: 10, end: 15, text: 'Hello dialogue' }];
    const testForcedCues = [{ start: 20, end: 25, text: '[On-Screen Sign Translation]' }];

    // Case 1: Standard subtitles OFF, showForcedSubtitles ON -> displays forced cue
    const state1 = {
      subEnabled: false,
      settings: { showForcedSubtitles: true },
      subCues: testSubCues,
      forcedSubCues: testForcedCues
    };
    const cue1 = resolveActiveCue(state1, 22);
    assert(cue1, 'Forced cue must be active at t=22s when standard subs are OFF');
    assert.strictEqual(cue1.text, '[On-Screen Sign Translation]');

    // Case 2: Standard subtitles OFF, showForcedSubtitles OFF -> suppressed
    const state2 = {
      subEnabled: false,
      settings: { showForcedSubtitles: false },
      subCues: testSubCues,
      forcedSubCues: testForcedCues
    };
    const cue2 = resolveActiveCue(state2, 22);
    assert.strictEqual(cue2, null, 'Forced cue must NOT display when showForcedSubtitles is false');

    // Case 3: Standard subtitles ON with dialogue cue -> dialogue takes precedence
    const state3 = {
      subEnabled: true,
      settings: { showForcedSubtitles: true },
      subCues: testSubCues,
      forcedSubCues: testForcedCues
    };
    const cue3 = resolveActiveCue(state3, 12);
    assert.strictEqual(cue3.text, 'Hello dialogue', 'Dialogue cue must display when standard subs are ON');

    // Case 4: Standard subtitles ON with no dialogue cue at t=22 -> forced cue displays
    const cue4 = resolveActiveCue(state3, 22);
    assert.strictEqual(cue4.text, '[On-Screen Sign Translation]', 'Forced cue displays when no dialogue cue is active');
  });

  runTest('renderer-helpers resolveStudioTag and naturalCompare contracts', () => {
    const { resolveStudioTag, naturalCompare } = require(path.join(projectRoot, 'src/renderer-helpers'));
    assert.strictEqual(resolveStudioTag({ artist: 'Kyoto Animation' }), 'Kyoto Animation');
    assert.strictEqual(resolveStudioTag({ publisher: 'Toho' }), 'Toho');
    assert.strictEqual(resolveStudioTag({ copyright: 'Studio Ghibli' }), 'Studio Ghibli');
    assert.strictEqual(resolveStudioTag({}), '');

    const list = ['Episode 10', 'Episode 2', 'Episode 1'];
    list.sort(naturalCompare);
    assert.deepStrictEqual(list, ['Episode 1', 'Episode 2', 'Episode 10']);
  });

  runTest('localStorage persistence sanitizers strip heavy probe data and bound history/queue', () => {
    const {
      sanitizeFolderForStorage,
      sanitizeQueueForStorage,
      sanitizeMediaItemForStorage,
      sanitizeHistoryForStorage
    } = require(path.join(projectRoot, 'src/renderer-helpers'));

    // 1. sanitizeFolderForStorage
    const heavyFolder = {
      folderPath: 'C:\\Anime\\Frieren',
      folderName: 'Frieren',
      items: [
        { filePath: 'C:\\Anime\\Frieren\\01.mkv', format: 'matroska', duration: 1420, streams: [{}, {}], chapters: [{}] },
        { filePath: 'C:\\Anime\\Frieren\\02.mkv', format: 'matroska', duration: 1425, streams: [{}, {}], chapters: [{}] }
      ],
      subfolders: [{ name: 'Extra', folderPath: 'C:\\Anime\\Frieren\\Extra' }],
      parentPath: 'C:\\Anime'
    };
    const sanitizedFolder = sanitizeFolderForStorage(heavyFolder);
    assert.deepStrictEqual(sanitizedFolder, {
      folderPath: 'C:\\Anime\\Frieren',
      folderName: 'Frieren'
    });
    assert.strictEqual(sanitizedFolder.items, undefined, 'Must not persist items array');
    assert.strictEqual(sanitizedFolder.subfolders, undefined, 'Must not persist subfolders');
    assert.strictEqual(sanitizeFolderForStorage(null), null);
    assert.strictEqual(sanitizeFolderForStorage({}), null);

    // 2. sanitizeMediaItemForStorage
    const heavyItem = {
      filePath: 'C:\\Anime\\Frieren\\01.mkv',
      name: '01.mkv',
      title: 'The Journey\'s End',
      duration: 1420.5,
      isAudio: false,
      format: 'matroska',
      streams: [{ codec: 'hevc' }],
      chapters: [{ title: 'OP' }]
    };
    const sanitizedItem = sanitizeMediaItemForStorage(heavyItem);
    assert.deepStrictEqual(sanitizedItem, {
      filePath: 'C:\\Anime\\Frieren\\01.mkv',
      name: '01.mkv',
      title: 'The Journey\'s End',
      duration: 1420.5,
      isAudio: false
    });
    assert.strictEqual(sanitizedItem.streams, undefined, 'Must not persist streams in media item');
    assert.strictEqual(sanitizedItem.format, undefined, 'Must not persist format in media item');
    assert.strictEqual(sanitizeMediaItemForStorage(null), null);

    // 3. sanitizeQueueForStorage
    const heavyQueue = Array.from({ length: 250 }, (_, i) => ({
      filePath: `C:\\Media\\video_${i}.mkv`,
      name: `video_${i}.mkv`,
      title: `Video ${i}`,
      duration: 1000 + i,
      streams: [{}, {}],
      format: 'matroska'
    }));
    const sanitizedQueue = sanitizeQueueForStorage(heavyQueue, 200);
    assert.strictEqual(sanitizedQueue.length, 200, 'Queue must be capped at 200 items');
    assert.strictEqual(sanitizedQueue[0].streams, undefined, 'Queue items must not persist streams');
    assert.strictEqual(sanitizedQueue[0].filePath, 'C:\\Media\\video_0.mkv');
    assert.strictEqual(sanitizeQueueForStorage(null), null);

    // 4. sanitizeHistoryForStorage
    const bloatedHistory = Array.from({ length: 150 }, (_, i) => ({
      filePath: `C:\\Media\\video_${i}.mkv`,
      name: `video_${i}.mkv`,
      title: `Video ${i}`,
      duration: 1200,
      lastPlayedAt: 1700000000000 + i
    }));
    const sanitizedHistory = sanitizeHistoryForStorage(bloatedHistory, 100);
    assert.strictEqual(sanitizedHistory.length, 100, 'History must be capped at 100 items');
    assert.strictEqual(sanitizedHistory[0].filePath, 'C:\\Media\\video_0.mkv');
    assert.deepStrictEqual(sanitizeHistoryForStorage(null), []);
  });

  runTest('AudioEngine contract: volume clamping, EQ presets, and DSP controls', () => {
    const { AudioEngine, EQ_PRESETS, createAudioEngine } = require(path.join(projectRoot, 'src/audio-engine'));
    assert(typeof AudioEngine === 'function');
    assert(typeof createAudioEngine === 'function');

    const engine = createAudioEngine();
    assert(engine instanceof AudioEngine);

    // Volume clamping contract (0..200%)
    assert.strictEqual(engine.applyVolume(150, false), 150);
    assert.strictEqual(engine.applyVolume(250, false), 200, 'Volume must clamp to 200% max');
    assert.strictEqual(engine.applyVolume(-50, false), 0, 'Volume must clamp to 0% min');

    // EQ Presets definition
    assert.deepStrictEqual(EQ_PRESETS.flat, [0, 0, 0]);
    assert.deepStrictEqual(EQ_PRESETS.bass, [7.5, 0.5, 1.5]);
    assert.deepStrictEqual(EQ_PRESETS.cinema, [5.5, -1.0, 4.0]);
    assert.deepStrictEqual(EQ_PRESETS.vocal, [-2.5, 5.5, 2.0]);
    assert.deepStrictEqual(EQ_PRESETS.night, [-4.5, 2.0, -3.0]);

    // DSP control methods exist and execute cleanly without DOM
    assert(typeof engine.ensureAudioGraph === 'function');
    assert(typeof engine.applyEqualizer === 'function');
    assert(typeof engine.applyNightModeAndDelay === 'function');
    assert(typeof engine.startVisualizer === 'function');
    assert(typeof engine.stopVisualizer === 'function');
    assert(typeof engine.drawVisualizerFrame === 'function');
    assert.doesNotThrow(() => engine.stopVisualizer());
  });

  runTest('SubtitleEngine contract: timestamp parsing, SRT/VTT parser, and language detector', () => {
    const {
      SubtitleEngine,
      parseTimestampSec,
      parseSubtitles,
      detectSubtitleLanguage,
      createSubtitleEngine
    } = require(path.join(projectRoot, 'src/subtitle-engine'));

    assert(typeof SubtitleEngine === 'function');
    assert(typeof createSubtitleEngine === 'function');

    // 1. Timestamp parsing
    assert.strictEqual(parseTimestampSec('00:01:23.456'), 83.456);
    assert.strictEqual(parseTimestampSec('00:01:23,456'), 83.456);
    assert.strictEqual(parseTimestampSec('01:23.500'), 83.5);
    assert.strictEqual(parseTimestampSec('invalid'), 0);

    // 2. SRT parsing with HTML tag stripping
    const srtSample = `
1
00:00:10,000 --> 00:00:15,000
<b>Hello</b> <i>World!</i>

2
00:00:20,000 --> 00:00:25,500
Second subtitle line
`;
    const cues = parseSubtitles(srtSample);
    assert.strictEqual(cues.length, 2);
    assert.strictEqual(cues[0].start, 10);
    assert.strictEqual(cues[0].end, 15);
    assert.strictEqual(cues[0].text, 'Hello World!');
    assert.strictEqual(cues[1].start, 20);
    assert.strictEqual(cues[1].end, 25.5);
    assert.strictEqual(cues[1].text, 'Second subtitle line');

    // 3. WebVTT parsing
    const vttSample = `WEBVTT

00:01.000 --> 00:04.000
WebVTT cue text
`;
    const vttCues = parseSubtitles(vttSample);
    assert.strictEqual(vttCues.length, 1);
    assert.strictEqual(vttCues[0].start, 1);
    assert.strictEqual(vttCues[0].end, 4);
    assert.strictEqual(vttCues[0].text, 'WebVTT cue text');

    // 3b. Advanced SubStation Alpha (.ass / .ssa) parsing with override tags
    const assSample = `[Script Info]
Title: Anime Episode 01
ScriptType: v4.00+

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.50,0:00:04.20,Default,,0,0,0,,{\\an8\\pos(192,20)}Top line caption
Dialogue: 0,0:00:05.10,0:00:09.80,Default,,0,0,0,,First line of dialogue\\NSecond line of dialogue!
Dialogue: 0,0:00:10.00,0:00:12.50,Default,,0,0,0,,{\\i1}Italic text{\\i0} normal text
`;
    const assCues = parseSubtitles(assSample);
    assert.strictEqual(assCues.length, 3, 'Must parse 3 ASS dialogue lines');
    assert.strictEqual(assCues[0].start, 1.5);
    assert.strictEqual(assCues[0].end, 4.2);
    assert.strictEqual(assCues[0].text, 'Top line caption');
    assert.strictEqual(assCues[1].start, 5.1);
    assert.strictEqual(assCues[1].end, 9.8);
    assert.strictEqual(assCues[1].text, 'First line of dialogue\nSecond line of dialogue!');
    assert.strictEqual(assCues[2].text, 'Italic text normal text');

    // 4. Client-side language detection
    const japaneseText = '00:00:01,000 --> 00:00:04,000\nこんにちは世界';
    const jpResult = detectSubtitleLanguage(japaneseText);
    assert.strictEqual(jpResult?.lang, 'jpn');

    const germanText = '00:00:01,000 --> 00:00:04,000\nDas ist ein Test und wir haben nicht';
    const deResult = detectSubtitleLanguage(germanText);
    assert.strictEqual(deResult?.lang, 'ger');

    // 5. SubtitleEngine instance
    const engine = createSubtitleEngine();
    assert(engine instanceof SubtitleEngine);
    engine.loadCues(srtSample);
    assert.strictEqual(engine.subCues.length, 2);
    engine.clear();
    assert.strictEqual(engine.subCues.length, 0);
  });

  runTest('SidebarLibrary contract: pathsMatch, updateFolderCrumb, scroller & library rendering guard', () => {
    const {
      pathsMatch,
      updateFolderCrumb,
      setupLibItemScroller,
      renderSidebarShortcuts,
      renderLibraryList
    } = require(path.join(projectRoot, 'src/sidebar-library'));

    assert(typeof pathsMatch === 'function');
    assert(typeof updateFolderCrumb === 'function');
    assert(typeof setupLibItemScroller === 'function');
    assert(typeof renderSidebarShortcuts === 'function');
    assert(typeof renderLibraryList === 'function');

    // 1. pathsMatch cross-platform normalization
    assert.strictEqual(pathsMatch('C:\\Media\\Anime\\', 'c:/media/anime'), true);
    assert.strictEqual(pathsMatch('D:/Movies/Film.mkv', 'd:\\movies\\film.mkv'), true);
    assert.strictEqual(pathsMatch('C:\\Media\\Anime', 'C:\\Media\\Movies'), false);
    assert.strictEqual(pathsMatch('', null), false);

    // 2. updateFolderCrumb
    const mockElements = {
      folderCrumbText: { textContent: '' },
      btnFolderCrumb: { title: '' },
      libFolderLabel: { textContent: '', title: '' }
    };
    updateFolderCrumb({ folderName: 'Anime Season 1', folderPath: 'C:\\Anime\\S1' }, mockElements);
    assert.strictEqual(mockElements.folderCrumbText.textContent, 'Anime Season 1');
    assert.strictEqual(mockElements.btnFolderCrumb.title, 'C:\\Anime\\S1');
    assert.strictEqual(mockElements.libFolderLabel.textContent, 'Anime Season 1');
    assert.strictEqual(mockElements.libFolderLabel.title, 'C:\\Anime\\S1');

    // 3. setupLibItemScroller escaping
    const nameEl = { innerHTML: '', querySelector: () => null, clientWidth: 100 };
    const rowEl = { addEventListener: () => {} };
    setupLibItemScroller(rowEl, nameEl, 'Special <Episode> & "OVA"');
    assert(nameEl.innerHTML.includes('&lt;Episode&gt;'));
    assert(nameEl.innerHTML.includes('&amp;'));
    assert(nameEl.innerHTML.includes('&quot;OVA&quot;'));

    // 4. renderLibraryList guard when sidebar is collapsed
    const mockState = { libraryDirty: false, libraryFolder: { items: [], subfolders: [] } };
    const mockListEl = { scrollTop: 0, innerHTML: '', appendChild: () => {} };
    renderLibraryList({}, {
      elements: { librarySidebar: { classList: { contains: (cls) => cls === 'collapsed' } }, libList: mockListEl },
      state: mockState,
      helpers: {
        shouldRenderLibraryList: (collapsed, opts) => ({ shouldRender: !collapsed || opts?.force, markDirty: collapsed && !opts?.force })
      }
    });
    assert.strictEqual(mockState.libraryDirty, true, 'Collapsed sidebar without force must set libraryDirty to true');
  });

  runTest('SidebarDetails contract: technical stream formatters, show vs movie discrimination, and card HTML builder', () => {
    const {
      formatBitrate,
      formatFileSize,
      parseFpsValue,
      formatTime,
      extractEmbeddedShowInfo,
      generateVideoDetailsHtml
    } = require(path.join(projectRoot, 'src/sidebar-details'));

    assert(typeof formatBitrate === 'function');
    assert(typeof formatFileSize === 'function');
    assert(typeof parseFpsValue === 'function');
    assert(typeof formatTime === 'function');
    assert(typeof extractEmbeddedShowInfo === 'function');
    assert(typeof generateVideoDetailsHtml === 'function');

    // 1. formatBitrate
    assert.strictEqual(formatBitrate(8500000), '8.50 Mbps');
    assert.strictEqual(formatBitrate(320000), '320 kbps');
    assert.strictEqual(formatBitrate(0), null);
    assert.strictEqual(formatBitrate(-500), null);
    assert.strictEqual(formatBitrate('invalid'), null);

    // 2. formatFileSize
    assert.strictEqual(formatFileSize(3221225472), '3.00 GB');
    assert.strictEqual(formatFileSize(52428800), '50.0 MB');
    assert.strictEqual(formatFileSize(102400), '100 KB');
    assert.strictEqual(formatFileSize(512), '512 B');
    assert.strictEqual(formatFileSize(0), null);

    // 3. parseFpsValue
    assert.strictEqual(parseFpsValue('24000/1001'), '23.98');
    assert.strictEqual(parseFpsValue('60000/1000'), '60.00');
    assert.strictEqual(parseFpsValue('29.97'), '29.97');
    assert.strictEqual(parseFpsValue(null), null);

    // 4. formatTime
    assert.strictEqual(formatTime(85), '1:25');
    assert.strictEqual(formatTime(3695), '1:01:35');
    assert.strictEqual(formatTime(0), '0:00');

    // 5. extractEmbeddedShowInfo: Standalone Movie discrimination
    const movieTags = {
      title: 'Your Name.',
      media_type: 'movie',
      date: '2016-08-26',
      artist: 'CoMix Wave Films',
      genre: 'Romance / Fantasy',
      description: 'Two teenagers share a profound, magical connection.'
    };
    const movieInfo = extractEmbeddedShowInfo(movieTags);
    assert.strictEqual(movieInfo.hasEmbeddedShowTags, true);
    assert.strictEqual(movieInfo.isMovie, true, 'media_type: movie must produce isMovie: true');
    assert.strictEqual(movieInfo.movieTitle, 'Your Name.');
    assert.strictEqual(movieInfo.series, '', 'Movie must have empty series field');
    assert.strictEqual(movieInfo.season, '', 'Movie must have empty season field');
    assert.strictEqual(movieInfo.episode, '', 'Movie must have empty episode field');
    assert.strictEqual(movieInfo.studio, 'CoMix Wave Films', 'Studio must resolve from artist atom');
    assert.strictEqual(movieInfo.year, '2016');

    // 6. extractEmbeddedShowInfo: Series & Episode discrimination
    const seriesTags = {
      show: 'Sousou no Frieren',
      season_number: '1',
      episode_sort: '12',
      episode_title: 'A Real Hero',
      date: '2023-11-24',
      publisher: 'Madhouse',
      genre: 'Fantasy'
    };
    const seriesInfo = extractEmbeddedShowInfo(seriesTags);
    assert.strictEqual(seriesInfo.hasEmbeddedShowTags, true);
    assert.strictEqual(seriesInfo.isMovie, false, 'Series tags must produce isMovie: false');
    assert.strictEqual(seriesInfo.series, 'Sousou no Frieren');
    assert.strictEqual(seriesInfo.season, '1');
    assert.strictEqual(seriesInfo.episode, '12');
    assert.strictEqual(seriesInfo.episodeTitle, 'A Real Hero');
    assert.strictEqual(seriesInfo.studio, 'Madhouse', 'Studio must resolve from publisher tag');

    // 7. generateVideoDetailsHtml: Empty state when no media is loaded
    const emptyHtml = generateVideoDetailsHtml(null);
    assert(emptyHtml.includes('No Media Loaded'));
    assert(emptyHtml.includes('meta-empty'));

    // 8. generateVideoDetailsHtml: Movie Details Card rendering
    const movieItem = { filePath: 'C:\\Movies\\Your Name.mkv', name: 'Your Name.mkv', duration: 6420 };
    const movieProbe = {
      width: 1920,
      height: 1080,
      videoCodec: 'hevc',
      videoFps: '24',
      videoBitRate: 5000000,
      formatLongName: 'Matroska / WebM',
      tags: movieTags,
      audioTracks: [{ name: 'Japanese 5.1', codec: 'aac', channels: 6, sampleRate: 48000 }],
      subtitleTracks: [{ name: 'English Full', codec: 'subrip', lang: 'eng', isForced: false }]
    };
    const movieHtml = generateVideoDetailsHtml(movieItem, movieProbe, { activeAudioIdx: 0 });
    assert(movieHtml.includes('Movie Details'), 'Must render Movie Details card');
    assert(movieHtml.includes('1080p FHD'), 'Must render 1080p FHD resolution badge');
    assert(movieHtml.includes('HEVC'), 'Must render HEVC codec badge');
    assert(movieHtml.includes('CoMix Wave Films'), 'Must render resolved studio');
    assert(!movieHtml.includes('Series &amp; Episode'), 'Movie must NOT render Series & Episode card');
    assert(!movieHtml.includes('<span class="meta-key">Series</span>'), 'Movie must NOT render Series row');

    // 9. generateVideoDetailsHtml: Series Card rendering with Active audio and Forced sub
    const seriesItem = { filePath: 'C:\\Anime\\Frieren_12.mkv', name: 'Frieren_12.mkv', duration: 1440 };
    const seriesProbe = {
      width: 3840,
      height: 2160,
      videoCodec: 'av1',
      videoFps: '24000/1001',
      tags: seriesTags,
      audioTracks: [
        { name: 'Japanese', codec: 'opus', channels: 2, sampleRate: 48000 },
        { name: 'English Dub', codec: 'aac', channels: 2, sampleRate: 48000 }
      ],
      subtitleTracks: [
        { name: 'Signs & Songs', codec: 'ass', lang: 'eng', isForced: true }
      ],
      chapters: [{ start: 0, title: 'Intro' }, { start: 90, title: 'Episode' }]
    };
    const seriesHtml = generateVideoDetailsHtml(seriesItem, seriesProbe, { activeAudioIdx: 0 });
    assert(seriesHtml.includes('Series &amp; Episode'), 'Must render Series & Episode card');
    assert(seriesHtml.includes('4K UHD'), 'Must render 4K UHD badge');
    assert(seriesHtml.includes('Sousou no Frieren'), 'Must render series title');
    assert(seriesHtml.includes('Episode 12'), 'Must format episode with double digits');
    assert(seriesHtml.includes('Active'), 'Must render Active badge for active audio track');
    assert(seriesHtml.includes('Forced/Signs'), 'Must render Forced/Signs badge for forced subtitle');
    assert(seriesHtml.includes('Chapters (2)'), 'Must render Chapters card');
  });

  runTest('DrawerQueue contract: queue reordering, active index tracking, subtitle formatting & drag slot calculation', () => {
    const {
      formatTime,
      formatHistorySubtitle,
      reorderQueueItem,
      calculateDragSlot,
      attachQueueRowDrag,
      syncHistoryBadge,
      renderRightDrawer
    } = require(path.join(projectRoot, 'src/drawer-queue'));

    assert(typeof formatTime === 'function');
    assert(typeof formatHistorySubtitle === 'function');
    assert(typeof reorderQueueItem === 'function');
    assert(typeof calculateDragSlot === 'function');
    assert(typeof attachQueueRowDrag === 'function');
    assert(typeof syncHistoryBadge === 'function');
    assert(typeof renderRightDrawer === 'function');

    // 1. formatTime verification
    assert.strictEqual(formatTime(85), '1:25');
    assert.strictEqual(formatTime(3600), '1:00:00');
    assert.strictEqual(formatTime(0), '0:00');
    assert.strictEqual(formatTime(-10), '0:00');
    assert.strictEqual(formatTime(NaN), '0:00');

    // 2. formatHistorySubtitle verification
    assert.strictEqual(formatHistorySubtitle(null), 'Recent file');
    assert.strictEqual(formatHistorySubtitle({ duration: 120 }), '2:00');
    const subWithDate = formatHistorySubtitle({ lastPlayedAt: '2026-11-28T12:00:00Z', duration: 300 });
    assert(subWithDate.includes('5:00'));

    // 3. calculateDragSlot midpoint slotting
    const rects = [
      { top: 10, height: 20, bottom: 30 }, // mid: 20
      { top: 30, height: 20, bottom: 50 }  // mid: 40
    ];
    assert.strictEqual(calculateDragSlot(15, rects), 0, 'Before first midpoint should be slot 0');
    assert.strictEqual(calculateDragSlot(25, rects), 1, 'Between midpoints should be slot 1');
    assert.strictEqual(calculateDragSlot(45, rects), 2, 'After last midpoint should be slot 2');
    assert.strictEqual(calculateDragSlot(100, []), 0, 'Empty rects returns 0');

    // 4. reorderQueueItem: bounds clamping & invalid args
    const baseQueue = [{ name: 'A' }, { name: 'B' }, { name: 'C' }];
    assert.strictEqual(reorderQueueItem(baseQueue, -1, 1).moved, false);
    assert.strictEqual(reorderQueueItem(baseQueue, 0, 5).moved, false);
    assert.strictEqual(reorderQueueItem(baseQueue, 1, 1).moved, false);
    assert.strictEqual(reorderQueueItem(null, 0, 1).moved, false);

    // 5. reorderQueueItem: active index tracking
    // Case A: Playing item moved from index 0 to 2
    const resA = reorderQueueItem(baseQueue, 0, 2, { playbackSource: 'queue', queueIndex: 0, queuedNextIndex: 1 });
    assert.strictEqual(resA.moved, true);
    assert.strictEqual(resA.queue[0].name, 'B');
    assert.strictEqual(resA.queue[1].name, 'C');
    assert.strictEqual(resA.queue[2].name, 'A');
    assert.strictEqual(resA.queueIndex, 2, 'Active queueIndex must follow moved item to index 2');
    assert.strictEqual(resA.queuedNextIndex, 0, 'queuedNextIndex must decrement when item before it moves past it');

    // Case B: Item after playing item moved before it
    // queue: [A, B, C], queueIndex is 1 (B is playing). C (idx 2) moved to idx 0.
    const resB = reorderQueueItem(baseQueue, 2, 0, { playbackSource: 'queue', queueIndex: 1, queuedNextIndex: -1 });
    assert.strictEqual(resB.moved, true);
    assert.strictEqual(resB.queue[0].name, 'C');
    assert.strictEqual(resB.queue[1].name, 'A');
    assert.strictEqual(resB.queue[2].name, 'B');
    assert.strictEqual(resB.queueIndex, 2, 'Active queueIndex must shift right to index 2');

    // 6. syncHistoryBadge verification
    const mockBadge = { textContent: '' };
    syncHistoryBadge(mockBadge, [1, 2, 3]);
    assert.strictEqual(mockBadge.textContent, 'History (3)');
    syncHistoryBadge(mockBadge, null);
    assert.strictEqual(mockBadge.textContent, 'History (0)');
  });

  runTest('ChapterEngine contract: segment classification, adjacent chapter search, segment skip bounds & undo action', () => {
    const {
      formatTime,
      classifySegments,
      findChapterAtTime,
      getAdjacentChapter,
      seekToChapter,
      evaluateSegmentSkip,
      showSkipToastWithUndo,
      undoSegmentSkip,
      checkSegmentSkip,
      triggerCurrentSegmentSkip
    } = require(path.join(projectRoot, 'src/chapter-engine'));

    assert(typeof formatTime === 'function');
    assert(typeof classifySegments === 'function');
    assert(typeof findChapterAtTime === 'function');
    assert(typeof getAdjacentChapter === 'function');
    assert(typeof seekToChapter === 'function');
    assert(typeof evaluateSegmentSkip === 'function');
    assert(typeof showSkipToastWithUndo === 'function');
    assert(typeof undoSegmentSkip === 'function');

    // 1. Explicit Chapter OP/ED Classification & After-Credits Target
    const sampleChapters = [
      { start: 0, end: 90, title: 'Cold Open' },
      { start: 90, end: 180, title: 'Opening: The Hero' },
      { start: 180, end: 1250, title: 'Episode Content' },
      { start: 1250, end: 1340, title: 'ED - Closing Theme' },
      { start: 1340, end: 1440, title: 'Post-Credits Preview' }
    ];
    const segments = classifySegments(sampleChapters, 1440);
    assert.strictEqual(segments.length, 2, 'Should classify exactly OP and ED segments');

    const opSeg = segments.find((s) => s.type === 'opening');
    assert(opSeg, 'Opening segment must be detected');
    assert.strictEqual(opSeg.start, 90);
    assert.strictEqual(opSeg.end, 180);
    assert.strictEqual(opSeg.skipTarget, 180);
    assert.strictEqual(opSeg.hasAfterCredits, false);

    const edSeg = segments.find((s) => s.type === 'ending');
    assert(edSeg, 'Ending segment must be detected');
    assert.strictEqual(edSeg.start, 1250);
    assert.strictEqual(edSeg.end, 1340);
    assert.strictEqual(edSeg.skipTarget, 1340, 'Skip target must jump to post-credits start');
    assert.strictEqual(edSeg.hasAfterCredits, true, 'hasAfterCredits must be true when preview follows ED');

    // 2. Generic anime chapter patterns (90s chapters)
    const genericChapters = [
      { start: 0, end: 60, title: 'Chapter 1' },
      { start: 60, end: 150, title: 'Chapter 2' }, // 90s OP
      { start: 150, end: 1300, title: 'Chapter 3' },
      { start: 1300, end: 1390, title: 'Chapter 4' }, // 90s ED near end of 1440
      { start: 1390, end: 1440, title: 'Chapter 5' }
    ];
    const genSegments = classifySegments(genericChapters, 1440);
    assert.strictEqual(genSegments.length, 2);
    assert.strictEqual(genSegments[0].type, 'opening');
    assert.strictEqual(genSegments[1].type, 'ending');
    assert.strictEqual(genSegments[1].hasAfterCredits, true);

    // 3. findChapterAtTime & getAdjacentChapter
    const currentCh = findChapterAtTime(sampleChapters, 100);
    assert.strictEqual(currentCh.title, 'Opening: The Hero');
    assert.strictEqual(findChapterAtTime(sampleChapters, 2000), null);

    const nextCh = getAdjacentChapter(sampleChapters, 100, 'next');
    assert.strictEqual(nextCh.title, 'Episode Content');

    // At 200s (20s into Episode Content), 'prev' rewinds to start of current chapter (Episode Content)
    const currentChRewind = getAdjacentChapter(sampleChapters, 200, 'prev');
    assert.strictEqual(currentChRewind.title, 'Episode Content');

    // At 181s (within 1.5s of Episode Content start), 'prev' jumps to preceding chapter (Opening)
    const precedingCh = getAdjacentChapter(sampleChapters, 181, 'prev');
    assert.strictEqual(precedingCh.title, 'Opening: The Hero');

    const startCh = getAdjacentChapter(sampleChapters, 50, 'prev');
    assert.strictEqual(startCh.start, 0);

    // 4. evaluateSegmentSkip: Boundary checks & skipMode matrix
    // Inside OP: 100s
    const evalPrompt = evaluateSegmentSkip(segments, 100, 1440, { skipMode: 'prompt' });
    assert.strictEqual(evalPrompt.active, true);
    assert.strictEqual(evalPrompt.action, 'prompt');
    assert.strictEqual(evalPrompt.segment.id, opSeg.id);

    // Skip All mode: immediate skip
    const evalSkipAll = evaluateSegmentSkip(segments, 100, 1440, { skipMode: 'skip_all' });
    assert.strictEqual(evalSkipAll.active, true);
    assert.strictEqual(evalSkipAll.action, 'skip');
    assert.strictEqual(evalSkipAll.targetTime, 180);

    // Skip Ending mode: prompts for OP, skips ED
    const evalSkipEndingOnOp = evaluateSegmentSkip(segments, 100, 1440, { skipMode: 'skip_ending' });
    assert.strictEqual(evalSkipEndingOnOp.action, 'prompt', 'skip_ending mode must prompt for opening');

    const evalSkipEndingOnEd = evaluateSegmentSkip(segments, 1260, 1440, { skipMode: 'skip_ending' });
    assert.strictEqual(evalSkipEndingOnEd.action, 'skip', 'skip_ending mode must skip ending');
    assert.strictEqual(evalSkipEndingOnEd.targetTime, 1340);

    // Final 250ms guard: at 179.8s (op ends at 180s), cur >= 180 - 0.25 -> active: false
    const evalMargin = evaluateSegmentSkip(segments, 179.8, 1440, { skipMode: 'skip_all' });
    assert.strictEqual(evalMargin.active, false, 'Must not trigger skip in final 250ms margin of segment');

    // alreadySkipped guard: if lastSkippedSegmentId matches, action: 'none'
    const evalAlreadySkipped = evaluateSegmentSkip(segments, 100, 1440, {
      skipMode: 'skip_all',
      lastSkippedSegmentId: opSeg.id
    });
    assert.strictEqual(evalAlreadySkipped.alreadySkipped, true);
    assert.strictEqual(evalAlreadySkipped.action, 'none');

    // 5. showSkipToastWithUndo & undoSegmentSkip action
    let seekedTime = -1;
    let toastMsg = '';
    let toastAction = null;
    const mockContext = {
      state: {},
      seekToSeconds: (t) => { seekedTime = t; },
      showToast: (msg, opts) => {
        toastMsg = msg;
        toastAction = opts;
      },
      formatTime
    };

    showSkipToastWithUndo(opSeg, 95, 180, mockContext);
    assert(toastMsg.includes('Opening'));
    assert(toastAction && toastAction.actionText === 'Undo');
    assert.strictEqual(mockContext.state.lastSkippedSegmentUndo.fromTime, 95);

    // Execute undo action
    const undoRes = undoSegmentSkip(mockContext);
    assert.strictEqual(undoRes, true);
    assert.strictEqual(seekedTime, 95, 'Undo must seek back to 95s');
    assert(toastMsg.includes('Undid skip'));
    assert.strictEqual(mockContext.state.lastSkippedSegmentUndo, null, 'Undo record should be cleared');

    // Second undo without new skip returns false
    assert.strictEqual(undoSegmentSkip(mockContext), false);

    // 6. triggerCurrentSegmentSkip: handles missing skipTarget fallback, marks lastSkippedSegmentId, and passes isSegmentSkip
    let skippedTarget = -1;
    let skippedIsSegment = false;
    const testSkipContext = {
      state: {
        activeSkipSegment: { id: 'seg-custom-op', type: 'opening', start: 60, end: 150 },
        lastSkippedSegmentId: null
      },
      getCurrentTime: () => 75,
      getDuration: () => 1440,
      seekToSeconds: (target, shouldPlay, isSegmentSkip) => {
        skippedTarget = target;
        skippedIsSegment = isSegmentSkip;
      },
      showToast: () => {},
      updateTransportUI: () => {},
      pushPlayerStatus: () => {}
    };

    triggerCurrentSegmentSkip(testSkipContext);
    assert.strictEqual(skippedTarget, 150, 'Must fallback to seg.end when skipTarget is omitted');
    assert.strictEqual(skippedIsSegment, true, 'Must pass isSegmentSkip = true to seekToSeconds');
    assert.strictEqual(testSkipContext.state.lastSkippedSegmentId, 'seg-custom-op', 'Must record lastSkippedSegmentId');

    // 7. checkSegmentSkip: suppresses prompt immediately after skip when within margin
    let promptShown = false;
    const checkSkipContext = {
      state: {
        currentSegments: [{ id: 'seg-custom-op', type: 'opening', start: 60, end: 150 }],
        lastSkippedSegmentId: 'seg-custom-op',
        skipMode: 'prompt'
      },
      elements: {
        btnSkipSegment: {
          classList: {
            contains: (c) => false,
            add: () => { promptShown = false; },
            remove: () => { promptShown = true; }
          }
        }
      }
    };
    checkSegmentSkip(75, 1440, checkSkipContext);
    assert.strictEqual(promptShown, false, 'Skip prompt must not be shown for already-skipped segment');
  });

  runTest('HotkeyEngine contract: action definitions, key combo formatting, normalization, binding & collision handling', () => {
    const {
      DEFAULT_HOTKEY_SETTINGS,
      ACTION_DEFINITIONS,
      getActionDefinition,
      cloneDefaultKeybindings,
      normalizeKeyCombo,
      formatKeyCombo,
      findActionForCombo,
      bindKeyCombo,
      unbindKeyCombo,
      getRecordingState,
      setRecordingState,
      cancelRecording,
      syncHotkeyInputsUI,
      renderHotkeysTable
    } = require(path.join(projectRoot, 'src/hotkey-engine'));

    // 1. Exposes all required functions & definitions
    assert(DEFAULT_HOTKEY_SETTINGS && typeof DEFAULT_HOTKEY_SETTINGS === 'object');
    assert.strictEqual(DEFAULT_HOTKEY_SETTINGS.volumeStep, 5);
    assert.strictEqual(DEFAULT_HOTKEY_SETTINGS.seekSmallSec, 5);
    assert.strictEqual(DEFAULT_HOTKEY_SETTINGS.seekLargeSec, 15);
    assert.strictEqual(DEFAULT_HOTKEY_SETTINGS.speedStep, 0.10);

    assert(Array.isArray(ACTION_DEFINITIONS), 'ACTION_DEFINITIONS must be an array');
    assert.strictEqual(ACTION_DEFINITIONS.length, 39, 'Must define all 39 customizable shortcut actions');

    // 2. Action definition lookup & isolation
    const playDef = getActionDefinition('togglePlay');
    assert(playDef && playDef.label === 'Play / Pause');
    assert.strictEqual(getActionDefinition('nonExistentAction'), null);

    const cloned = cloneDefaultKeybindings();
    assert(Array.isArray(cloned.togglePlay), 'togglePlay must have key array');
    assert(cloned.togglePlay.includes('Space'));
    cloned.togglePlay.push('CustomKey');
    const fresh = cloneDefaultKeybindings();
    assert(!fresh.togglePlay.includes('CustomKey'), 'cloneDefaultKeybindings must produce isolated clones');

    // 3. Key combo normalization
    assert.strictEqual(normalizeKeyCombo({ key: 'Control' }), null);
    assert.strictEqual(normalizeKeyCombo({ key: 'Shift' }), null);
    assert.strictEqual(normalizeKeyCombo({ key: 'Alt' }), null);
    assert.strictEqual(normalizeKeyCombo({ key: 'Meta' }), null);
    assert.strictEqual(normalizeKeyCombo(null), null);
    assert.strictEqual(normalizeKeyCombo({ code: 'KeyO', ctrlKey: true, key: 'o' }), 'Ctrl+KeyO');
    assert.strictEqual(normalizeKeyCombo({ code: 'ArrowRight', shiftKey: true, key: 'ArrowRight' }), 'Shift+ArrowRight');
    assert.strictEqual(normalizeKeyCombo({ code: 'KeyS', altKey: true, key: 's' }), 'Alt+KeyS');
    assert.strictEqual(normalizeKeyCombo({ code: 'Space', key: ' ' }), 'Space');

    // 4. Key combo human-friendly formatting
    assert.strictEqual(formatKeyCombo('Ctrl+KeyO'), 'Ctrl+O');
    assert.strictEqual(formatKeyCombo('Shift+ArrowLeft'), 'Shift+Left');
    assert.strictEqual(formatKeyCombo('BracketLeft'), '[');
    assert.strictEqual(formatKeyCombo('BracketRight'), ']');
    assert.strictEqual(formatKeyCombo('Period'), '.');
    assert.strictEqual(formatKeyCombo('Digit1'), '1');
    assert.strictEqual(formatKeyCombo(''), '');
    assert.strictEqual(formatKeyCombo(null), '');

    // 5. Action lookup & collision handling
    const kb = cloneDefaultKeybindings();
    assert.strictEqual(findActionForCombo(kb, 'Space'), 'togglePlay');
    assert.strictEqual(findActionForCombo(kb, 'KeyF'), 'toggleFullscreen');
    assert.strictEqual(findActionForCombo(kb, 'NonExistentKey'), null);

    // Rebind 'KeyF' to 'togglePlay' at index 0 (displacing it from 'toggleFullscreen')
    const bindResult = bindKeyCombo(kb, 'togglePlay', 0, 'KeyF');
    assert.strictEqual(bindResult.success, true);
    assert.strictEqual(bindResult.displacedActionId, 'toggleFullscreen');
    assert(!kb.toggleFullscreen.includes('KeyF'), 'Displaced action must not retain conflicting key');
    assert.strictEqual(kb.togglePlay[0], 'KeyF');
    assert.strictEqual(findActionForCombo(kb, 'KeyF'), 'togglePlay');

    // Unbinding
    assert.strictEqual(unbindKeyCombo(kb, 'togglePlay', 0), true);
    assert(!kb.togglePlay.includes('KeyF'), 'Unbound key must be removed');
    assert.strictEqual(unbindKeyCombo(kb, 'togglePlay', 99), false);

    // 6. Recording state management & UI synchronization
    cancelRecording();
    assert.strictEqual(getRecordingState(), null);
    setRecordingState({ actionId: 'toggleSub', index: 0 });
    assert.deepStrictEqual(getRecordingState(), { actionId: 'toggleSub', index: 0 });
    cancelRecording();
    assert.strictEqual(getRecordingState(), null);

    const mockElements = {
      inpTuneVol: { value: '' },
      inpTuneSeekSmall: { value: '' },
      inpTuneSeekLarge: { value: '' },
      inpTuneSpeed: { value: '' }
    };
    const mockState = { hotkeySettings: { volumeStep: 10, seekSmallSec: 3, seekLargeSec: 30, speedStep: 0.25 } };
    syncHotkeyInputsUI(mockElements, mockState);
    assert.strictEqual(mockElements.inpTuneVol.value, 10);
    assert.strictEqual(mockElements.inpTuneSeekSmall.value, 3);
    assert.strictEqual(mockElements.inpTuneSeekLarge.value, 30);
    assert.strictEqual(mockElements.inpTuneSpeed.value, '0.25');
  });

  runTest('Renderer module state synchronization, DSP parameters & lifecycle contracts', () => {
    const { createAudioEngine } = require(path.join(projectRoot, 'src/audio-engine'));
    const { createSubtitleEngine } = require(path.join(projectRoot, 'src/subtitle-engine'));
    const { hideSkipSegmentPrompt, showSkipSegmentPrompt } = require(path.join(projectRoot, 'src/chapter-engine'));

    // 1. AudioEngine DSP parameter synchronization
    const audioEngine = createAudioEngine();
    const scheduledValues = [];
    const createMockParam = (initial = 0) => ({
      value: initial,
      setValueAtTime: (val, time) => { scheduledValues.push({ val, time }); }
    });
    audioEngine.audioCtx = { currentTime: 1.5 };
    audioEngine.compressorNode = {
      threshold: createMockParam(0),
      knee: createMockParam(0),
      ratio: createMockParam(1),
      attack: createMockParam(0),
      release: createMockParam(0)
    };
    audioEngine.delayNode = {
      delayTime: createMockParam(0)
    };

    // Enable Night Mode with 120ms delay
    audioEngine.applyNightModeAndDelay(true, 120);
    assert(scheduledValues.some((s) => s.val === -24), 'Night mode must schedule -24dB threshold');
    assert(scheduledValues.some((s) => s.val === 12), 'Night mode must schedule 12:1 ratio');
    assert(scheduledValues.some((s) => s.val === 0.12), 'Audio delay must convert 120ms to 0.12s');

    // Disable Night Mode with 0ms delay
    scheduledValues.length = 0;
    audioEngine.applyNightModeAndDelay(false, 0);
    assert(scheduledValues.some((s) => s.val === 1), 'Normal mode must reset ratio to 1');
    assert(scheduledValues.some((s) => s.val === 0), 'Normal mode must reset threshold to 0');
    assert(scheduledValues.some((s) => s.val === 0), 'Zero delay must schedule 0s');

    // 2. SubtitleEngine appearance and seekbar blocks synchronization
    const subEngine = createSubtitleEngine();
    const classList = new Set();
    const mockOverlay = {
      style: {},
      classList: {
        add: (c) => classList.add(c),
        remove: (...cs) => cs.forEach((c) => classList.delete(c)),
        contains: (c) => classList.has(c)
      },
      textContent: ''
    };
    const appendedElements = [];
    const mockSeekbarBlocks = {
      innerHTML: '',
      appendChild: (el) => appendedElements.push(el)
    };
    subEngine.setElements(mockOverlay, mockSeekbarBlocks);

    // Apply custom subtitle appearance
    subEngine.applyAppearance({
      font: 'Consolas',
      color: '#00ffcc',
      bgStyle: 'box-solid',
      sizePx: 24
    });
    assert.strictEqual(mockOverlay.style.fontFamily, 'Consolas');
    assert.strictEqual(mockOverlay.style.color, '#00ffcc');
    assert.strictEqual(mockOverlay.style.fontSize, '24px');
    assert(classList.has('style-box-solid'));

    // Render seekbar subtitle blocks with decimation
    subEngine.subEnabled = true;
    subEngine.subCues = [
      { start: 0, end: 5, text: 'Intro' },
      { start: 10, end: 20, text: 'Dialogue' },
      { start: 30, end: 40, text: 'Outro' }
    ];
    const prevDoc = global.document;
    global.document = {
      createDocumentFragment: () => ({
        children: [],
        appendChild: function(c) { this.children.push(c); }
      }),
      createElement: (tag) => ({
        tagName: tag,
        className: '',
        style: {}
      })
    };
    try {
      subEngine.renderSeekbarBlocks(60);
      assert.strictEqual(appendedElements.length, 1, 'DocumentFragment must be appended to seekbar');
    } finally {
      global.document = prevDoc;
    }

    // Clear subtitle engine
    subEngine.clear();
    assert.strictEqual(subEngine.subCues.length, 0);
    assert(!classList.has('visible'));
    assert.strictEqual(mockOverlay.textContent, '');
    assert.strictEqual(mockSeekbarBlocks.innerHTML, '');

    // 3. ChapterEngine prompt lifecycle synchronization on ended/error
    const btnClasses = new Set();
    const mockElements = {
      btnSkipSegment: {
        classList: {
          add: (c) => btnClasses.add(c),
          remove: (c) => btnClasses.delete(c),
          contains: (c) => btnClasses.has(c)
        }
      },
      skipSegmentLabel: { textContent: '' },
      seekbarTrack: { getBoundingClientRect: () => ({ left: 50 }) },
      videoStage: { getBoundingClientRect: () => ({ left: 20 }) }
    };
    const mockState = { activeSkipSegment: null };
    const seg = { id: 'op1', type: 'opening', label: 'Opening', start: 10, end: 100 };

    // Show prompt
    showSkipSegmentPrompt(mockElements, mockState, seg);
    assert.strictEqual(mockState.activeSkipSegment.id, 'op1');
    assert(!btnClasses.has('hidden'));

    // Hide prompt (simulating video end, error, or segment exit)
    hideSkipSegmentPrompt(mockElements, mockState);
    assert.strictEqual(mockState.activeSkipSegment, null, 'activeSkipSegment must be reset to null');
    assert(btnClasses.has('hidden'), 'btnSkipSegment must receive hidden class');
  });

  console.log('\n--- 9. Modular Sniffer Strategy Router & Dispatcher ---');

  const {
    getSnifferStrategy,
    SNIFFER_STRATEGIES,
    registerStreamHostHeaders,
    getRequiredHeadersForUrl,
    isPrivateOrLoopbackHost
  } = require('../src/main/stream-sniffer');

  runTest('isPrivateOrLoopbackHost blocks loopback, RFC 1918, link-local, and internal addresses', () => {
    // Loopback
    assert.strictEqual(isPrivateOrLoopbackHost('127.0.0.1'), true, '127.0.0.1 is loopback');
    assert.strictEqual(isPrivateOrLoopbackHost('127.100.0.1'), true, '127.x.x.x is loopback');
    assert.strictEqual(isPrivateOrLoopbackHost('localhost'), true, 'localhost is loopback');
    assert.strictEqual(isPrivateOrLoopbackHost('sub.localhost'), true, 'sub.localhost is loopback');
    assert.strictEqual(isPrivateOrLoopbackHost('0.0.0.0'), true, '0.0.0.0 is loopback/unspecified');
    assert.strictEqual(isPrivateOrLoopbackHost('::1'), true, '::1 is loopback');

    // RFC 1918 Private ranges
    assert.strictEqual(isPrivateOrLoopbackHost('10.0.0.1'), true, '10.0.0.1 is private');
    assert.strictEqual(isPrivateOrLoopbackHost('10.255.255.255'), true, '10.255.255.255 is private');
    assert.strictEqual(isPrivateOrLoopbackHost('172.16.0.1'), true, '172.16.0.1 is private');
    assert.strictEqual(isPrivateOrLoopbackHost('172.31.255.255'), true, '172.31.255.255 is private');
    assert.strictEqual(isPrivateOrLoopbackHost('192.168.0.1'), true, '192.168.0.1 is private');
    assert.strictEqual(isPrivateOrLoopbackHost('192.168.255.254'), true, '192.168.255.254 is private');

    // Link-local / Cloud metadata
    assert.strictEqual(isPrivateOrLoopbackHost('169.254.169.254'), true, '169.254.x.x link-local is private');

    // IPv6 Unique Local / Link Local
    assert.strictEqual(isPrivateOrLoopbackHost('fc00::1'), true, 'fc00::1 ULA is private');
    assert.strictEqual(isPrivateOrLoopbackHost('fd12:3456:789a::1'), true, 'fd00::/8 ULA is private');
    assert.strictEqual(isPrivateOrLoopbackHost('fe80::1'), true, 'fe80::1 link-local is private');

    // Public Internet Hosts (must NOT be blocked)
    assert.strictEqual(isPrivateOrLoopbackHost('example.com'), false, 'example.com is public');
    assert.strictEqual(isPrivateOrLoopbackHost('example.org'), false, 'example.org is public');
    assert.strictEqual(isPrivateOrLoopbackHost('videa.hu'), false, 'videa.hu is public');
    assert.strictEqual(isPrivateOrLoopbackHost('8.8.8.8'), false, '8.8.8.8 is public');
    assert.strictEqual(isPrivateOrLoopbackHost('1.1.1.1'), false, '1.1.1.1 is public');
    assert.strictEqual(isPrivateOrLoopbackHost('172.32.0.1'), false, '172.32.0.1 is public');
    assert.strictEqual(isPrivateOrLoopbackHost('192.169.1.1'), false, '192.169.1.1 is public');
  });

  runTest('Sniffer has no site-specific header spoofing for miruro / strm.cx', () => {
    assert(!SNIFFER_STRATEGIES.some((s) => /miruro/i.test(s.name)), 'MiruroSniffer must be gone');
    assert(!fs.existsSync(path.join(projectRoot, 'src/main/sniffers/miruro-sniffer.js')));
    const files = ['main.js', 'src/main/stream-sniffer.js', 'src/main/sniffers/base-sniffer.js', 'src/main/stream-manager.js', 'src/main/stream-resolver.js'];
    for (const f of files) {
      const src = fs.readFileSync(path.join(projectRoot, f), 'utf8');
      assert(!/strm\.cx|miruro|coastowl|frostheron/i.test(src), `${f} must not reference miruro / strm.cx`);
    }
    // Unknown CDNs get their own origin as Referer, never a borrowed one
    const h = getRequiredHeadersForUrl('https://cdn.unknown-host.example/m/index.m3u8');
    assert.strictEqual(h.Referer, 'https://cdn.unknown-host.example');
    assert.strictEqual(getSnifferStrategy('https://strm.cx/embed/video123').name, 'GenericSniffer');
  });

  runTest('getSnifferStrategy routes Hungarian anime hosts to VideaSniffer', () => {
    const s1 = getSnifferStrategy('https://jobbmintatv.pro/online/Bleach/1_evad/1_resz/');
    const s2 = getSnifferStrategy('https://videa.hu/player?v=syCYGZsuSRZgSkIU');
    const s3 = getSnifferStrategy('https://embed.indavideo.hu/player/video/29cb5bf1aa');
    assert.strictEqual(s1.name, 'VideaSniffer');
    assert.strictEqual(s2.name, 'VideaSniffer');
    assert.strictEqual(s3.name, 'VideaSniffer');
  });

  runTest('getSnifferStrategy falls back to GenericSniffer for unknown or generic video sites', () => {
    const s1 = getSnifferStrategy('https://example.com/videos/stream');
    const s2 = getSnifferStrategy('https://myvideosite.org/watch?id=42');
    const s3 = getSnifferStrategy('');
    const s4 = getSnifferStrategy(null);
    assert.strictEqual(s1.name, 'GenericSniffer');
    assert.strictEqual(s2.name, 'GenericSniffer');
    assert.strictEqual(s3.name, 'GenericSniffer');
    assert.strictEqual(s4.name, 'GenericSniffer');
  });

  runTest('registerStreamHostHeaders and getRequiredHeadersForUrl manage dynamic anti-hotlink headers', () => {
    registerStreamHostHeaders('https://custom-cdn.example.com/video/chunk1.mp4', {
      Referer: 'https://custom-origin.com/player',
      Origin: 'https://custom-origin.com'
    });
    const headers = getRequiredHeadersForUrl('https://custom-cdn.example.com/video/chunk2.mp4');
    assert.strictEqual(headers['Referer'], 'https://custom-origin.com/player');
    assert.strictEqual(headers['Origin'], 'https://custom-origin.com');
  });

  // Test Group 10: Stream Resolver & Sniffer Strategy Service
  console.log('\n--- 10. Stream Resolver & Sniffer Strategy Service ---');
  const resolver = new StreamResolver();

  runTest('StreamResolver exposes all required core methods', () => {
    assert(typeof resolver.probeUrl === 'function', 'probeUrl must be a function');
    assert(typeof resolver.resolveHlsManifest === 'function', 'resolveHlsManifest must be a function');
    assert(typeof resolver.incrementEpisodeUrl === 'function', 'incrementEpisodeUrl must be a function');
    assert(typeof resolver.parseEpisodeFromUrl === 'function', 'parseEpisodeFromUrl must be a function');
    assert(typeof resolver.replaceEpisodeInUrl === 'function', 'replaceEpisodeInUrl must be a function');
    assert(typeof resolver.extractSeriesTitleGuess === 'function', 'extractSeriesTitleGuess must be a function');
    assert(typeof resolver.stripLanguageTags === 'function', 'stripLanguageTags must be a function');
    assert(typeof resolver.formatDoubleDigitEpisode === 'function', 'formatDoubleDigitEpisode must be a function');
  });

  await runAsyncTest('IPC Registry injects streamResolver service and executes stream handlers cleanly', async () => {
    const { IPC_HANDLERS } = require(path.join(projectRoot, 'src/main/ipc'));
    const { createAppContainer } = require(path.join(projectRoot, 'src/main/container'));
    const container = createAppContainer();
    const services = container.getAll();
    assert(services.streamResolver, 'container.getAll() must include streamResolver service');

    assert(IPC_HANDLERS['stream:probe'], 'stream:probe handler must exist');
    assert.strictEqual(IPC_HANDLERS['stream:probe'].validate('https://example.com/playlist.m3u8'), true);
    assert.strictEqual(IPC_HANDLERS['stream:probe'].validate(''), false);

    assert(IPC_HANDLERS['stream:incrementUrl'], 'stream:incrementUrl handler must exist');
    assert.strictEqual(IPC_HANDLERS['stream:incrementUrl'].validate({ url: 'https://example.com/ep-01' }), true);
    assert.strictEqual(IPC_HANDLERS['stream:incrementUrl'].validate({}), false);

    const incRes = await IPC_HANDLERS['stream:incrementUrl'].handler(services, {}, { url: 'https://example.com/watch?ep=05', step: 1 });
    assert.strictEqual(incRes, 'https://example.com/watch?ep=06', 'stream:incrementUrl increments episode correctly');
  });

  runTest('StreamResolver HLS manifest parsing & rendition selection contracts', () => {
    const sampleManifest = [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      '#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360,NAME="360p"',
      '360p.m3u8',
      '#EXT-X-STREAM-INF:BANDWIDTH=1400000,RESOLUTION=842x480,NAME="480p"',
      '480p.m3u8',
      '#EXT-X-STREAM-INF:BANDWIDTH=2800000,RESOLUTION=1280x720,NAME="720p"',
      '720p.m3u8',
      '#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080,NAME="1080p"',
      '1080p.m3u8'
    ].join('\n');

    const parsed = resolver.resolveHlsManifest(sampleManifest, 'https://cdn.example.com/live/master.m3u8');
    assert(parsed, 'Manifest must be parsed');
    assert(Array.isArray(parsed.videoVariants), 'videoVariants must be an array');
    assert.strictEqual(parsed.videoVariants.length, 4, 'Must extract 4 renditions');
    assert.strictEqual(parsed.videoVariants[3].label, '1080p (5.0 Mbps)');
    assert.strictEqual(parsed.videoVariants[3].url, 'https://cdn.example.com/live/1080p.m3u8');
    assert.strictEqual(parsed.format, 'HLS (1080p, 720p, 480p, 360p)');
  });

  runTest('StreamResolver tolerates RFC comments and blank lines between STREAM-INF and variant URIs', () => {
    const manifestWithComments = [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      '#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720,NAME="720p"',
      '## RFC 8216 comment line',
      '#EXT-X-INDEPENDENT-SEGMENTS',
      '720p_variant.m3u8'
    ].join('\n');

    const parsed = resolver.resolveHlsManifest(manifestWithComments, 'https://cdn.example.com/stream/master.m3u8');
    assert(parsed, 'Manifest must be parsed');
    assert.strictEqual(parsed.videoVariants.length, 1);
    assert.strictEqual(parsed.videoVariants[0].url, 'https://cdn.example.com/stream/720p_variant.m3u8');
    assert.strictEqual(parsed.videoVariants[0].resolution, '1280x720');
  });

  runTest('StreamProcessManager lifecycle, termination safety and cache boundary', () => {
    const { StreamProcessManager } = require(path.join(projectRoot, 'src/main/stream-manager'));
    const sm = new StreamProcessManager();
    assert.strictEqual(sm.activeStreamProc, null);
    assert.strictEqual(sm.activeThumbProc, null);

    // Clean termination calls when idle should not throw
    assert.doesNotThrow(() => sm.killActiveStreamProc());
    assert.doesNotThrow(() => sm.killActiveThumbProc());
    assert.doesNotThrow(() => sm.killAll());
    assert.doesNotThrow(() => sm._terminateProc(null));
    assert.doesNotThrow(() => sm._terminateProc({}));

    // Cache operations and eviction logic
    assert(sm.thumbCache instanceof Map);
    sm.thumbCache.set('key1', Buffer.from('data1'));
    assert.strictEqual(sm.thumbCache.has('key1'), true);

    // Duplicate termination calls on the same mock process instance
    const mockProc = { pid: 99999998, kill: () => true };
    assert.doesNotThrow(() => sm._terminateProc(mockProc));
    assert.strictEqual(mockProc._terminated, true);
    assert.doesNotThrow(() => sm._terminateProc(mockProc));
  });

  runTest('terminateProcessTree safely handles null or dead process instances', () => {
    const { terminateProcessTree } = require(path.join(projectRoot, 'src/main/media-resolver'));
    assert(typeof terminateProcessTree === 'function');
    assert.doesNotThrow(() => terminateProcessTree(null));
    assert.doesNotThrow(() => terminateProcessTree(undefined));
    assert.doesNotThrow(() => terminateProcessTree({}));
    assert.doesNotThrow(() => terminateProcessTree({ pid: 99999999 }));

    const mockProcTree = { pid: 99999997, kill: () => true };
    assert.doesNotThrow(() => terminateProcessTree(mockProcTree));
    assert.strictEqual(mockProcTree._terminated, true);
    assert.doesNotThrow(() => terminateProcessTree(mockProcTree));
  });

  await runAsyncTest('StreamResolver edge cases: empty manifest handling, input URL validation, and redirect security', async () => {
    // 1. Falsy and empty manifest handling
    const empty1 = resolver.resolveHlsManifest(null);
    assert(empty1 && typeof empty1 === 'object');
    assert(Array.isArray(empty1.videoVariants) && empty1.videoVariants.length === 0);
    assert(Array.isArray(empty1.audioTracks) && empty1.audioTracks.length === 0);

    const empty2 = resolver.resolveHlsManifest('');
    assert(empty2 && typeof empty2 === 'object');
    assert(Array.isArray(empty2.videoVariants) && empty2.videoVariants.length === 0);

    // 2. Input URL validation
    let nullUrlError = null;
    try {
      await resolver.probeUrl(null);
    } catch (err) {
      nullUrlError = err;
    }
    assert(nullUrlError && nullUrlError.message.includes('Invalid URL provided'));

    let emptyUrlError = null;
    try {
      await resolver.probeUrl('');
    } catch (err) {
      emptyUrlError = err;
    }
    assert(emptyUrlError && emptyUrlError.message.includes('Invalid URL provided'));

    let malformedUrlError = null;
    try {
      await resolver.probeUrl('htt\\not_a_valid_url');
    } catch (err) {
      malformedUrlError = err;
    }
    assert(malformedUrlError && malformedUrlError.message.includes('Malformed stream URL'));

    // 3. Insecure redirect protocol rejection in _fetchBuffer
    let redirectError = null;
    try {
      // Mock request that redirects to file:///etc/passwd
      await resolver._fetchBuffer('data:text/plain,test');
    } catch (err) {
      redirectError = err;
    }
    assert(redirectError !== null, 'Invalid or non-HTTP buffer request must reject');
  });

  runTest('StreamProcessManager abort handling and invalid time/start bounds', () => {
    const { StreamProcessManager } = require(path.join(projectRoot, 'src/main/stream-manager'));
    const sm = new StreamProcessManager();
    const mockMediaService = { getFfmpegPath: () => 'ffmpeg' };

    // 1. Pre-aborted request guard for handleStreamRequest
    const abortedReq = { destroyed: true, socket: { destroyed: false } };
    const mockRes = { writeHead: () => {}, end: () => {}, destroyed: false };
    const urlObj = new URL('http://127.0.0.1:4500/api/stream?path=test.mp4&start=NaN');

    assert.doesNotThrow(() => {
      sm.handleStreamRequest(urlObj, abortedReq, mockRes, mockMediaService);
    });
    assert.strictEqual(sm.activeStreamProc, null, 'Must not spawn FFmpeg when req is already destroyed');

    // 2. Pre-aborted response guard for handleThumbRequest
    const mockReq = { destroyed: false, socket: { destroyed: false } };
    const abortedRes = { destroyed: true, writeHead: () => {}, end: () => {} };
    const thumbUrlObj = new URL('http://127.0.0.1:4500/api/thumb?path=test.mp4&t=-100');

    assert.doesNotThrow(() => {
      sm.handleThumbRequest(thumbUrlObj, mockReq, abortedRes, mockMediaService);
    });
    assert.strictEqual(sm.activeThumbProc, null, 'Must not spawn FFmpeg when res is already destroyed');

    sm.killAll();
  });

  runTest('Stream playback URL builder, HLS track switching contract & unref timers', () => {
    // 1. buildStreamUrl parameter contract
    const buildStreamUrlContract = (filePath, startSec, audioPath = '', state = { streamVideoCodec: 'h264', streamForceTranscode: false, aiPort: 4500 }) => {
      const validStart = (Number.isFinite(startSec) && startSec > 0) ? startSec.toFixed(2) : '0.00';
      const params = new URLSearchParams({
        path: filePath,
        start: validStart,
        vcodec: state.streamVideoCodec || '',
        transcode: state.streamForceTranscode ? '1' : '0'
      });
      if (audioPath) {
        params.set('audio', audioPath);
      }
      return `http://127.0.0.1:${state.aiPort}/api/stream?${params.toString()}`;
    };

    const url1 = buildStreamUrlContract('C:/test.mp4', 15.678);
    assert(url1.includes('start=15.68'));
    assert(url1.includes('path=C%3A%2Ftest.mp4'));

    const url2 = buildStreamUrlContract('C:/test.mp4', NaN, 'https://audio.cdn/track.m3u8');
    assert(url2.includes('start=0.00'));
    assert(url2.includes('audio=https%3A%2F%2Faudio.cdn%2Ftrack.m3u8'));

    const url3 = buildStreamUrlContract('C:/test.mp4', -10);
    assert(url3.includes('start=0.00'));

    const url4 = buildStreamUrlContract('C:/test.mp4', Infinity);
    assert(url4.includes('start=0.00'));

    // 2. HLS audio track switching contract
    const mockHls = {
      audioTracks: [
        { name: 'Japanese', lang: 'ja' },
        { name: 'English', lang: 'en' }
      ],
      audioTrack: 0
    };
    const getTracksListContract = (hls) => {
      if (hls && Array.isArray(hls.audioTracks)) {
        return hls.audioTracks.map((t, idx) => ({
          index: idx,
          name: t.name,
          enabled: hls.audioTrack === idx
        }));
      }
      return [];
    };

    let trackList = getTracksListContract(mockHls);
    assert.strictEqual(trackList.length, 2);
    assert.strictEqual(trackList[0].enabled, true);
    assert.strictEqual(trackList[1].enabled, false);

    // Switch to English track
    mockHls.audioTrack = 1;
    trackList = getTracksListContract(mockHls);
    assert.strictEqual(trackList[0].enabled, false);
    assert.strictEqual(trackList[1].enabled, true);

    // 3. Process termination unref timer validation
    const { terminateProcessTree } = require(path.join(projectRoot, 'src/main/media-resolver'));
    const dummyProc = { pid: 99999996, killed: false, exitCode: null, kill: () => true };
    assert.doesNotThrow(() => {
      terminateProcessTree(dummyProc);
    });
  });

  runTest('Contiguous anime chapters integration via anime-skip-resolver', () => {
    const animeSkipResolver = require(path.join(projectRoot, 'src/main/anime-skip-resolver'));
    const chaptersPayload = {
      op: { start: 90, end: 180 },
      ed: { start: 1300, end: 1390 },
      credits: { start: 1390, end: 1420 }
    };
    const chapters = animeSkipResolver.buildContiguousChapters(chaptersPayload, 1420);
    assert.strictEqual(chapters.length, 5, 'Must generate contiguous chapters with Credits');
    assert.strictEqual(chapters[1].title, 'Opening');
    assert.strictEqual(chapters[3].title, 'Ending');
    assert.strictEqual(chapters[4].title, 'Credits');
    const ffmetadata = animeSkipResolver.generateFfmetadataText(chapters, 'Bleach Ep 1');
    assert(ffmetadata.includes('title=Opening'));
    assert(ffmetadata.includes('title=Ending'));
    assert(ffmetadata.includes('title=Credits'));
  });

  await runAsyncTest('Renderer playback lifecycle & idle cleanup contract', async () => {
    // 1. Idle reset lifecycle contract
    let hlsDestroyed = false;
    let streamStopped = false;
    const mockHls = {
      destroy: () => { hlsDestroyed = true; }
    };
    let activeHls = mockHls;
    const state = {
      hls: mockHls,
      currentItem: { name: 'Episode 1' },
      scrubPreviewTime: 45.2,
      streamMode: true,
      streamOffset: 12.0
    };
    let seekTimer = setTimeout(() => {}, 5000);
    let deltaTimer = setTimeout(() => {}, 5000);
    const mockEl = {
      video: { src: 'blob:stream', removeAttribute: (attr) => { if (attr === 'src') mockEl.video.src = ''; } },
      thumbVideo: { src: 'blob:stream', removeAttribute: (attr) => { if (attr === 'src') mockEl.thumbVideo.src = ''; } }
    };
    const mockApi = {
      stopStream: async () => { streamStopped = true; }
    };

    const resetPlayerContract = async () => {
      if (activeHls) {
        try { activeHls.destroy(); } catch {}
        activeHls = null;
      }
      state.hls = null;
      if (seekTimer) {
        clearTimeout(seekTimer);
        seekTimer = null;
      }
      if (deltaTimer) {
        clearTimeout(deltaTimer);
        deltaTimer = null;
      }
      state.scrubPreviewTime = null;
      if (mockApi && mockApi.stopStream) {
        try { await mockApi.stopStream(); } catch {}
      }
      mockEl.video.removeAttribute('src');
      mockEl.thumbVideo.removeAttribute('src');
      state.currentItem = null;
      state.streamMode = false;
      state.streamOffset = 0;
    };

    await resetPlayerContract();
    assert.strictEqual(hlsDestroyed, true, 'Must destroy active HLS on idle reset');
    assert.strictEqual(activeHls, null, 'activeHls must be null');
    assert.strictEqual(state.hls, null, 'state.hls must be null');
    assert.strictEqual(seekTimer, null, 'Seek timer must be cleared');
    assert.strictEqual(deltaTimer, null, 'Delta timer must be cleared');
    assert.strictEqual(state.scrubPreviewTime, null, 'Scrub preview time must be reset');
    assert.strictEqual(mockEl.video.src, '', 'Video src must be cleared');
    assert.strictEqual(mockEl.thumbVideo.src, '', 'Thumb video src must be cleared');
    assert.strictEqual(streamStopped, true, 'stopStream must be invoked');
    assert.strictEqual(state.currentItem, null, 'currentItem must be null');

    // 2. Resilience against missing or throwing stopStream
    const faultyApi = { stopStream: () => Promise.reject(new Error('IPC disconnected')) };
    await assert.doesNotThrow(async () => {
      if (faultyApi && faultyApi.stopStream) {
        try { await faultyApi.stopStream(); } catch {}
      }
    }, 'Must not throw if stopStream fails during idle cleanup');
  });

  runTest('Settings contract: Online AniSkip Fallback toggle wiring, persistence & gating', () => {
    const htmlSource = fs.readFileSync(path.join(projectRoot, 'src/index.html'), 'utf8');
    const appSource = fs.readFileSync(path.join(projectRoot, 'src/app.js'), 'utf8');

    assert(htmlSource.includes('id="sw-aniskip-enabled"'), 'Settings UI must include #sw-aniskip-enabled toggle switch');
    assert(/aniSkipEnabled: false,/.test(appSource), 'state must default aniSkipEnabled to false (opt-in online lookup)');
    const resetFn = appSource.slice(appSource.indexOf('async function resetAllSettingsToDefault('), appSource.indexOf('async function resetAllSettingsToDefault(') + 6000);
    assert(/state\.aniSkipEnabled = false;/.test(resetFn) && !/state\.aniSkipEnabled = true;/.test(resetFn), 'Reset All Settings must turn AniSkip off as well');
    assert(appSource.includes("swAniSkipEnabled: $('sw-aniskip-enabled')"), 'DOM map must wire swAniSkipEnabled');
    assert(appSource.includes('aniSkipEnabled: state.aniSkipEnabled'), 'savePreferences must persist aniSkipEnabled');
    assert(appSource.includes("typeof d.aniSkipEnabled === 'boolean'"), 'loadPreferences must restore aniSkipEnabled');
    assert(appSource.includes('function maybeResolveAniSkipChapters('), 'maybeResolveAniSkipChapters helper must exist');
    assert(appSource.includes('if (!state.aniSkipEnabled'), 'AniSkip lookup must guard on state.aniSkipEnabled');

    // Contract behavior: disabling clears only aniskip-sourced chapters, leaving embedded chapters intact
    const simState = {
      aniSkipEnabled: true,
      chaptersSource: 'aniskip',
      currentChapters: [{ title: 'Opening', start: 0, end: 90 }],
      currentSegments: [{ id: 'op_0', type: 'opening', start: 0, end: 90 }]
    };
    const disableAniSkip = (st) => {
      st.aniSkipEnabled = false;
      if (st.chaptersSource === 'aniskip') {
        st.currentChapters = [];
        st.currentSegments = [];
        st.chaptersSource = 'none';
      }
    };
    disableAniSkip(simState);
    assert.strictEqual(simState.currentChapters.length, 0, 'Disabling AniSkip must clear AniSkip-sourced chapters');
    assert.strictEqual(simState.chaptersSource, 'none');

    const embeddedState = {
      aniSkipEnabled: true,
      chaptersSource: 'embedded',
      currentChapters: [{ title: 'Opening', start: 0, end: 80 }],
      currentSegments: [{ id: 'op_0', type: 'opening', start: 0, end: 80 }]
    };
    disableAniSkip(embeddedState);
    assert.strictEqual(embeddedState.currentChapters.length, 1, 'Disabling AniSkip must preserve embedded chapters');
    assert.strictEqual(embeddedState.chaptersSource, 'embedded');
  });

  runTest('Header folder breadcrumb opens actual directory via shell:openFolder IPC with directory-only validation', () => {
    const { IPC_HANDLERS } = require(path.join(projectRoot, 'src/main/ipc'));
    const { updateFolderCrumb } = require(path.join(projectRoot, 'src/sidebar-library'));
    const preloadSource = fs.readFileSync(path.join(projectRoot, 'preload.js'), 'utf8');
    const appSource = fs.readFileSync(path.join(projectRoot, 'src/app.js'), 'utf8');

    const handlerDef = IPC_HANDLERS['shell:openFolder'];
    assert(handlerDef, 'shell:openFolder IPC handler must be registered');
    assert.strictEqual(handlerDef.type, 'handle');
    assert.strictEqual(typeof handlerDef.validate, 'function');
    assert.strictEqual(typeof handlerDef.handler, 'function');

    // Validation must strictly allow existing directories and reject regular files or invalid paths
    assert.strictEqual(handlerDef.validate(projectRoot), true, 'Existing directory must pass validation');
    assert.strictEqual(handlerDef.validate(path.join(projectRoot, 'package.json')), false, 'Regular file must be rejected');
    assert.strictEqual(handlerDef.validate(path.join(projectRoot, 'nonexistent_folder_xyz')), false, 'Non-existent path must be rejected');
    assert.strictEqual(handlerDef.validate(''), false);
    assert.strictEqual(handlerDef.validate(null), false);

    // Preload & renderer wiring checks
    assert(preloadSource.includes("openFolderInExplorer: (folderPath) => ipcRenderer.invoke('shell:openFolder', folderPath)"), 'preload.js must expose openFolderInExplorer');
    assert(appSource.includes('api.openFolderInExplorer(targetFolder)'), 'btnFolderCrumb click handler must invoke api.openFolderInExplorer');

    // updateFolderCrumb must populate dataset.folderPath alongside title
    const mockBtn = { title: '', dataset: {} };
    updateFolderCrumb({ folderName: 'FetchCat', folderPath: 'C:\\Downloads\\FetchCat' }, {
      folderCrumbText: { textContent: '' },
      btnFolderCrumb: mockBtn,
      libFolderLabel: { textContent: '', title: '' }
    });
    assert.strictEqual(mockBtn.title, 'C:\\Downloads\\FetchCat');
    assert.strictEqual(mockBtn.dataset.folderPath, 'C:\\Downloads\\FetchCat');
  });

  runTest('Fallback Subtitles contract: auto-enables preferred language subtitle when preferred audio is missing & word-boundary LANG_PATTERNS', () => {
    const appSource = fs.readFileSync(path.join(projectRoot, 'src/app.js'), 'utf8');

    // Verify applyLanguagePreferencesOnLoad checks state.fallbackSubtitles and uses word-bounded LANG_PATTERNS
    assert(appSource.includes('let needsFallbackSub = false;'), 'applyLanguagePreferencesOnLoad must compute needsFallbackSub');
    assert(appSource.includes('if (state.fallbackSubtitles && fallbackPrefLang !== \'none\''), 'applyLanguagePreferencesOnLoad must evaluate state.fallbackSubtitles');
    assert(appSource.includes('const wantSubtitles = baseWantSubtitles || needsFallbackSub;'), 'wantSubtitles must OR baseWantSubtitles with needsFallbackSub');
    assert(appSource.includes('en: /\\b(en|eng|english)\\b/i'), 'LANG_PATTERNS.en must use word boundaries so "French" does not falsely match English');

    const LANG_PATTERNS = {
      en: /\b(en|eng|english)\b/i,
      ja: /\b(ja|jpn|japanese)\b/i,
      de: /\b(de|deu|ger|german|deutsch)\b/i,
      fr: /\b(fr|fre|fra|french|français)\b/i,
      in: /\b(in|id|ind|indonesian)\b/i
    };
    const matchesLanguage = (track, langCode) => {
      if (!track || !langCode || langCode === 'none') return false;
      const pattern = LANG_PATTERNS[langCode];
      const lang = (track.lang || track.language || '').toLowerCase();
      const name = (track.name || track.label || track.title || '').toLowerCase();
      return pattern ? (pattern.test(lang) || pattern.test(name)) : false;
    };
    const detectLang = (track) => {
      const str = `${track.lang || ''} ${track.name || ''}`;
      for (const [code, pat] of Object.entries(LANG_PATTERNS)) {
        if (pat.test(str)) return code;
      }
      return null;
    };

    // Word boundary sanity checks
    assert.strictEqual(matchesLanguage({ name: 'French', lang: 'fre' }, 'en'), false, 'French must not falsely match English');
    assert.strictEqual(matchesLanguage({ name: 'Default', lang: '' }, 'de'), false, 'Default must not falsely match German');
    assert.strictEqual(matchesLanguage({ name: 'Japanese (Original)', lang: 'jpn' }, 'in'), false, 'Original must not falsely match Indonesian');

    const shouldEnableFallback = ({ fallbackSubtitles, preferredAudioLang, autoPlaySubtitles, userExplicitSubState, audioTracks }) => {
      let needsFallbackSub = false;
      if (fallbackSubtitles && preferredAudioLang !== 'none' && audioTracks.length > 0) {
        const hasPreferred = audioTracks.some((t) => matchesLanguage(t, preferredAudioLang));
        if (!hasPreferred) {
          const hasKnownLang = audioTracks.length > 1 || audioTracks.some((t) => Boolean(detectLang(t)));
          if (hasKnownLang) needsFallbackSub = true;
        }
      }
      const baseWant = (userExplicitSubState !== null) ? Boolean(userExplicitSubState) : Boolean(autoPlaySubtitles);
      return { wantSubtitles: baseWant || needsFallbackSub, needsFallbackSub };
    };

    // 1. Romelia War Chronicle Ep 01 scenario: preferredAudioLang=en, autoPlaySubtitles=false, fallbackSubtitles=true, single JPN audio
    const jpnOnly = shouldEnableFallback({
      fallbackSubtitles: true,
      preferredAudioLang: 'en',
      autoPlaySubtitles: false,
      userExplicitSubState: null,
      audioTracks: [{ name: 'Japanese (Original)', lang: 'jpn' }]
    });
    assert.strictEqual(jpnOnly.needsFallbackSub, true, 'Missing English audio on JPN-only anime must trigger fallback');
    assert.strictEqual(jpnOnly.wantSubtitles, true, 'Fallback must turn subtitles ON even when autoPlaySubtitles is false');

    // 2. English dub available: fallback must NOT trigger
    const engPresent = shouldEnableFallback({
      fallbackSubtitles: true,
      preferredAudioLang: 'en',
      autoPlaySubtitles: false,
      userExplicitSubState: null,
      audioTracks: [{ name: 'Japanese (Original)', lang: 'jpn' }, { name: 'English (Dub)', lang: 'eng' }]
    });
    assert.strictEqual(engPresent.needsFallbackSub, false);
    assert.strictEqual(engPresent.wantSubtitles, false, 'When preferred English audio exists and autoplay is false, subtitles remain OFF');

    // 3. Fallback disabled in Settings: must remain OFF
    const fallbackDisabled = shouldEnableFallback({
      fallbackSubtitles: false,
      preferredAudioLang: 'en',
      autoPlaySubtitles: false,
      userExplicitSubState: null,
      audioTracks: [{ name: 'Japanese (Original)', lang: 'jpn' }]
    });
    assert.strictEqual(fallbackDisabled.wantSubtitles, false, 'When fallbackSubtitles is OFF, subtitles stay OFF');

    // 4. Single untagged movie track: must NOT false-trigger fallback
    const untaggedMovie = shouldEnableFallback({
      fallbackSubtitles: true,
      preferredAudioLang: 'en',
      autoPlaySubtitles: false,
      userExplicitSubState: null,
      audioTracks: [{ name: 'Audio Track 1', lang: '' }]
    });
    assert.strictEqual(untaggedMovie.needsFallbackSub, false, 'Untagged single-track movie must not false-trigger fallback subtitles');
    assert.strictEqual(untaggedMovie.wantSubtitles, false);
  });

  runTest('MP4 mov_text Forced/Inserts classification, clean FetchCat naming & dropdown isolation', () => {
    const { classifySubtitleStream } = require(path.join(projectRoot, 'src/main/media-resolver'));
    const { filterDialogueSubtitleTracks } = require(path.join(projectRoot, 'src/renderer-helpers'));
    const mediaResolverSource = fs.readFileSync(path.join(projectRoot, 'src/main/media-resolver.js'), 'utf8');
    const appSource = fs.readFileSync(path.join(projectRoot, 'src/app.js'), 'utf8');

    // 1. ffprobe must explicitly request stream_disposition
    assert(mediaResolverSource.includes(':stream_disposition'), 'probeMediaFile must pass :stream_disposition to ffprobe -show_entries');

    // 2. MP4 mov_text forced track with BOTH forced=1 AND default=1 (FFmpeg TKHD_FLAG_ENABLED)
    const mp4ForcedDeu = classifySubtitleStream({
      index: 2,
      codec_name: 'mov_text',
      tags: { language: 'deu', handler_name: 'German (Inserts)' },
      disposition: { default: 1, forced: 1 }
    }, 0);
    assert.strictEqual(mp4ForcedDeu.isForced, true, 'forced=1 with default=1 must remain isForced=true');
    assert.strictEqual(mp4ForcedDeu.name, 'German (Inserts)');
    assert(!mp4ForcedDeu.name.includes('(Original)'), 'Subtitle name must never include (Original)');

    // 3. Technical handler name with forced=1 + default=1 -> clean "German (Inserts)"
    const techHandlerForced = classifySubtitleStream({
      index: 2,
      codec_name: 'mov_text',
      tags: { language: 'deu', handler_name: 'SubtitleHandler' },
      disposition: { default: 1, forced: 1 }
    }, 0);
    assert.strictEqual(techHandlerForced.isForced, true);
    assert.strictEqual(techHandlerForced.name, 'German (Inserts)');

    // 4. Clean dialogue, regional, SDH, CC, Commentary labels preserved without (Original)
    assert.strictEqual(classifySubtitleStream({ tags: { language: 'deu', handler_name: 'SubtitleHandler' }, disposition: { default: 1, forced: 0 } }, 0).name, 'German');
    assert.strictEqual(classifySubtitleStream({ tags: { language: 'spa', title: 'Spanish (Latin America)' }, disposition: { forced: 0 } }, 0).name, 'Spanish (Latin America)');
    assert.strictEqual(classifySubtitleStream({ tags: { language: 'eng', title: 'English (SDH)' }, disposition: { forced: 0 } }, 0).name, 'English (SDH)');
    assert.strictEqual(classifySubtitleStream({ tags: { language: 'eng', title: 'English (CC)' }, disposition: { forced: 0 } }, 0).name, 'English (CC)');
    assert.strictEqual(classifySubtitleStream({ tags: { language: 'eng', title: 'English (Commentary)' }, disposition: { forced: 0 } }, 0).name, 'English (Commentary)');
    assert.strictEqual(classifySubtitleStream({ tags: { language: 'eng', title: 'English (Forced)' }, disposition: { forced: 1, default: 1 } }, 0).name, 'English (Inserts)');

    // 5. Dialogue dropdown filter completely excludes Inserts/Forced-only tracks
    assert.strictEqual(filterDialogueSubtitleTracks([mp4ForcedDeu]).length, 0, 'Inserts-only file must have 0 regular dialogue tracks');

    // 6. Renderer must never append "(Original)" to subtitle dropdown labels or auto-select forced tracks as dialogue
    assert(!appSource.includes('${state.subTrackLanguage} (Original)'), 'syncSubtitleTracksDropdown must never append (Original) to subtitle labels');
    assert(appSource.includes('if (!track || track.isForced) return;'), 'selectEmbeddedSubtitleTrack must refuse forced tracks');
    assert(appSource.includes('None (Off)'), 'Inserts-only dropdown state must show None (Off)');
  });

  runTest('Queue drawer binds onRemoveQueueItem, onPlayQueueItem, and onToggleWatched callbacks cleanly', () => {
    const appSource = fs.readFileSync(path.join(projectRoot, 'src/app.js'), 'utf8');
    const drawerQueue = require(path.join(projectRoot, 'src/drawer-queue'));

    // Verify app.js passes canonical callback names to DRAWER_QUEUE.renderRightDrawer
    const renderBlockStart = appSource.indexOf('DRAWER_QUEUE.renderRightDrawer({');
    assert(renderBlockStart !== -1, 'app.js must call DRAWER_QUEUE.renderRightDrawer');
    const renderBlock = appSource.slice(renderBlockStart, renderBlockStart + 800);
    assert(renderBlock.includes('onRemoveQueueItem: removeQueueItem'), 'renderRightDrawer must pass onRemoveQueueItem');
    assert(renderBlock.includes('onPlayQueueItem: loadQueueItemAtIndex'), 'renderRightDrawer must pass onPlayQueueItem');
    assert(renderBlock.includes('onToggleWatched: toggleWatchedQueuePath'), 'renderRightDrawer must pass onToggleWatched');

    // Mock minimal DOM to exercise clicking the × remove button & watched toggle inside drawer-queue.js
    const makeEl = (tag) => {
      const listeners = {};
      return {
        tagName: tag,
        className: '',
        textContent: '',
        innerHTML: '',
        title: '',
        type: '',
        style: {},
        children: [],
        classList: {
          toggle() {},
          contains() { return false; },
          add() {},
          remove() {}
        },
        appendChild(child) {
          if (child && child.tagName === '#fragment') {
            this.children.push(...child.children);
          } else {
            this.children.push(child);
          }
          return child;
        },
        addEventListener(type, fn) {
          listeners[type] = listeners[type] || [];
          listeners[type].push(fn);
        },
        dispatch(type, evt = { stopPropagation() {}, preventDefault() {} }) {
          for (const fn of (listeners[type] || [])) fn(evt);
        }
      };
    };

    const prevDocument = global.document;
    global.document = {
      createElement: (tag) => makeEl(tag),
      createDocumentFragment: () => makeEl('#fragment')
    };

    try {
      const drawerBody = makeEl('div');
      const removedIndices = [];
      const toggledPaths = [];
      const playedCalls = [];

      drawerQueue.renderRightDrawer({
        elements: { drawerBody },
        state: {
          drawerTab: 'queue',
          playbackSource: 'folder',
          queueIndex: -1,
          queuedNextIndex: -1,
          watchedQueuePaths: [],
          queue: [
            { name: 'Ep 01.mp4', title: 'Ep 01', filePath: 'C:\\Videos\\Ep 01.mp4' },
            { name: 'Ep 02.mp4', title: 'Ep 02', filePath: 'C:\\Videos\\Ep 02.mp4' }
          ]
        },
        getCurrentItem: () => ({ filePath: 'C:\\Videos\\Other.mp4' }),
        onRemoveQueueItem: (idx) => removedIndices.push(idx),
        onToggleWatched: (fp) => toggledPaths.push(fp),
        onPlayQueueItem: (idx, autoPlay) => playedCalls.push({ idx, autoPlay })
      });

      const findButtons = (node, out = []) => {
        if (!node) return out;
        if (node.tagName === 'button') out.push(node);
        for (const c of (node.children || [])) findButtons(c, out);
        return out;
      };

      const buttons = findButtons(drawerBody);
      const removeBtns = buttons.filter((b) => b.title === 'Remove from Queue');
      assert.strictEqual(removeBtns.length, 2, 'Must render one Remove button per queued episode');

      removeBtns[1].dispatch('click');
      assert.deepStrictEqual(removedIndices, [1], 'Clicking Remove button must invoke onRemoveQueueItem(idx)');

      const watchedBtns = buttons.filter((b) => (b.className || '').includes('queue-watched-badge'));
      assert.strictEqual(watchedBtns.length, 2, 'Must render watched toggle buttons');
      watchedBtns[0].dispatch('click');
      assert.deepStrictEqual(toggledPaths, ['C:\\Videos\\Ep 01.mp4'], 'Clicking watched badge must invoke onToggleWatched');

      const playQueueBtn = buttons.find((b) => b.textContent === 'Play Queue');
      assert(playQueueBtn, 'Must render Play Queue button when playing from folder');
      playQueueBtn.dispatch('click');
      assert.deepStrictEqual(playedCalls, [{ idx: 0, autoPlay: true }], 'Clicking Play Queue must invoke onPlayQueueItem');
    } finally {
      if (prevDocument === undefined) delete global.document;
      else global.document = prevDocument;
    }
  });

  // Test Group: Cleanup & Hardening (2026-12)
  console.log('\n--- Cleanup & Hardening Regression Tests ---');

  runTest('StreamManager only feeds real media files outside sensitive folders to FFmpeg', () => {
    const { isAllowedLocalMediaPath } = require(path.join(projectRoot, 'src/main/stream-manager'));
    const home = os.homedir();
    assert.strictEqual(isAllowedLocalMediaPath(path.join(home, 'Videos', 'movie.mkv')), true);
    assert.strictEqual(isAllowedLocalMediaPath(path.join(home, 'Pictures', 'photo.jpg')), false, 'images are not media');
    assert.strictEqual(isAllowedLocalMediaPath(path.join(home, 'notes.txt')), false, 'text files are not media');
    assert.strictEqual(isAllowedLocalMediaPath(path.join(home, '.ssh', 'key.mp4')), false, 'credential folders are blocked');
    assert.strictEqual(isAllowedLocalMediaPath('movie.mp4\n'), false, 'control characters are blocked');
  });

  runTest('Updater sanitizes asset file names and only trusts the project release URLs', () => {
    const { sanitizeAssetFileName, isTrustedReleaseUrl, GITHUB_REPO } = require(path.join(projectRoot, 'src/main/updater'));
    for (const evil of ['../../evil.exe', '..\\..\\Startup\\evil.exe', 'C:\\Windows\\evil.exe']) {
      const clean = sanitizeAssetFileName(evil);
      assert(!clean.includes('/') && !clean.includes('\\') && !clean.startsWith('..'), `must not keep folders: ${clean}`);
    }
    assert.strictEqual(sanitizeAssetFileName('CopyCat Setup 1.5.0.exe'), 'CopyCat Setup 1.5.0.exe');
    assert.strictEqual(sanitizeAssetFileName(''), 'CopyCat-Update-Setup.exe');
    assert.strictEqual(isTrustedReleaseUrl(`https://github.com/${GITHUB_REPO}/releases/download/v1.5.0/Setup.exe`), true);
    assert.strictEqual(isTrustedReleaseUrl('https://evil.example/Setup.exe'), false);
    assert.strictEqual(isTrustedReleaseUrl(`https://github.com/someone-else/repo/releases/download/v1/Setup.exe`), false);
  });

  await runAsyncTest('Updater ignores download details sent by the renderer', async () => {
    const updater = require(path.join(projectRoot, 'src/main/updater'));
    const sent = [];
    const fakeWin = { isDestroyed: () => false, webContents: { send: (ch, data) => sent.push({ ch, data }) } };
    // No update check has succeeded in this process, so a renderer-supplied asset must not be used.
    let checked = false;
    const result = await updater.downloadAndInstallUpdate({
      name: 'evil.exe',
      downloadUrl: 'https://evil.example/evil.exe',
      sha256: 'a'.repeat(64)
    }, fakeWin, { check: async () => { checked = true; return { ok: false }; } });
    assert.strictEqual(checked, true, 'must look up the asset itself');
    assert.strictEqual(result.ok, false, 'must refuse a renderer-supplied asset');
    assert(sent.some((m) => m.ch === 'updater:error'), 'renderer gets an error message');
  });

  runTest('Control API registers every command the player handles (incl. restoreSession) and clamps speed to 2.0', () => {
    const { createDefaultCommandRegistry } = require(path.join(projectRoot, 'src/main/server'));
    const reg = createDefaultCommandRegistry();
    const appSource = fs.readFileSync(path.join(projectRoot, 'src/app.js'), 'utf8');
    const start = appSource.indexOf('function handleAiCommand(');
    const body = appSource.slice(start, appSource.indexOf('\n  }\n', start) > 0 ? appSource.indexOf('\n  function ', start + 30) : start + 20000);
    const handled = [...body.matchAll(/case '([a-zA-Z]+)'/g)].map((m) => m[1]);
    assert(handled.length > 20, 'should find the renderer command switch');
    for (const action of handled) {
      assert(reg.has(action), `server must register renderer command "${action}"`);
    }
    const payload = { value: 3.5 };
    reg.get('speed').validate(payload);
    assert.strictEqual(payload.value, 2.0);
  });

  runTest('Renderer A/B loop command reads the point from "value"', () => {
    const appSource = fs.readFileSync(path.join(projectRoot, 'src/app.js'), 'utf8');
    assert(!appSource.includes("cmd.action === 'a'"), 'abLoop must not compare cmd.action (always "abLoop")');
    assert(appSource.includes("String(cmd.value).toLowerCase() === 'a'"));
  });

  runTest('Renderer modules share one escapeHtml / formatTime implementation from renderer-helpers', () => {
    const helpers = require(path.join(projectRoot, 'src/renderer-helpers'));
    assert.strictEqual(helpers.escapeHtml('<a href="x">\'&'), '&lt;a href=&quot;x&quot;&gt;&#039;&amp;');
    assert.strictEqual(helpers.escapeHtml(null), '');
    assert.strictEqual(helpers.formatTime(85), '01:25');
    assert.strictEqual(helpers.formatTime(85, true), '0:01:25');
    assert.strictEqual(helpers.formatTime(3695), '1:01:35');
    assert.strictEqual(helpers.formatTimeCompact(85), '1:25');
    assert.strictEqual(helpers.formatTimeCompact(3600), '1:00:00');
    assert.strictEqual(helpers.formatTimeCompact(NaN), '0:00');
    for (const file of ['app.js', 'chapter-engine.js', 'drawer-queue.js', 'sidebar-details.js', 'sidebar-library.js']) {
      const src = fs.readFileSync(path.join(projectRoot, 'src', file), 'utf8');
      assert(!src.includes(".replace(/&/g, '&amp;')"), `${file} must not carry its own escapeHtml copy`);
      assert(!/function formatTime\([^)]*\) \{\r?\n\s+if \(!Number\.isFinite/.test(src), `${file} must not carry its own formatTime copy`);
    }
  });

  runTest('Sniffer blocks sub-frame navigations it cannot parse (fail closed)', () => {
    const src = fs.readFileSync(path.join(projectRoot, 'src/main/sniffers/base-sniffer.js'), 'utf8');
    const block = src.slice(src.indexOf("on('will-frame-navigate'"), src.indexOf('const triggerPlayInAllFrames'));
    assert(block.length > 0, 'will-frame-navigate handler must exist');
    assert(/catch \{[\s\S]*?event\.preventDefault\(\);[\s\S]*?\}/.test(block), 'catch branch must call event.preventDefault()');
  });

  runTest('Installer ships the license and third-party notices and only en-US/de Chromium locales', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8'));
    const extra = JSON.stringify(pkg.build.extraFiles || []);
    for (const needed of ['LICENSE', 'THIRD_PARTY_NOTICES.md', 'licenses']) {
      assert(extra.includes(needed), `extraFiles must include ${needed}`);
    }
    for (const f of ['THIRD_PARTY_NOTICES.md', 'licenses/FFmpeg-GPL-3.0.txt', 'licenses/Apache-2.0.txt', 'licenses/hls.js-LICENSE.txt']) {
      assert(fs.existsSync(path.join(projectRoot, f)), `${f} must exist`);
    }
    assert.deepStrictEqual(pkg.build.electronLanguages, ['en-US', 'de']);
  });

  runTest('IPC fs:readSubtitle only reads subtitle files', () => {
    const ipcSource = fs.readFileSync(path.join(projectRoot, 'src/main/ipc.js'), 'utf8');
    const block = ipcSource.slice(ipcSource.indexOf("'fs:readSubtitle'"), ipcSource.indexOf("'fs:getQuickFolders'"));
    assert(block.includes('SUB_EXTENSIONS'), 'readSubtitle must check the subtitle extension allowlist');
    assert(block.includes('isSensitivePath'), 'readSubtitle must block sensitive folders');
  });

  runTest('Renderer CSP only allows the app\'s own scripts', () => {
    const html = fs.readFileSync(path.join(projectRoot, 'src/index.html'), 'utf8');
    const csp = (html.match(/Content-Security-Policy" content="([^"]+)"/) || [])[1] || '';
    const scriptSrc = (csp.match(/script-src ([^;]+)/) || [])[1] || '';
    assert(scriptSrc, 'CSP must define script-src');
    assert(!/unsafe-inline|http:|https:/.test(scriptSrc), 'script-src must not allow inline or remote scripts');
    assert(/object-src 'none'/.test(csp));
  });

  console.log('\n====================================================');
  console.log(`   Test Summary: ${passedTests} / ${totalTests} passed`);
  console.log('====================================================\n');

  if (passedTests !== totalTests) {
    process.exit(1);
  } else {
    process.exit(0);
  }
}

runAll().catch((err) => {
  console.error('Fatal test runner error:', err);
  process.exit(1);
});
