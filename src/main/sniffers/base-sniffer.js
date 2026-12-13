// src/main/sniffers/base-sniffer.js
// Core Browser Engine, Dynamic CDN Header Registry & Shared Infrastructure for Sniffer Strategies

const net = require('net');
const dns = require('dns');
const { BrowserWindow, session } = require('electron');
const { createLogger } = require('../logger');

const logger = createLogger('StreamSniffer');

const SNIFF_CACHE_TTL_MS = 5 * 60 * 1000;
const SNIFF_CACHE_MAX_ENTRIES = 50;
const HOST_HEADER_REGISTRY_MAX = 500;
const sniffCache = new Map(); // webpageUrl -> { timestamp, result }

// Electron never frees a session created with fromPartition(), so a fresh partition per sniff
// leaked one session (plus its webRequest closures) every time. In-memory partitions are
// instead reused from a small pool, cleared of handlers, storage and cache between sniffs.
const idleSnifferPartitions = [];
let snifferPartitionCounter = 0;

function acquireSnifferPartition() {
  return idleSnifferPartitions.pop() || `sniffer-${++snifferPartitionCounter}`;
}

async function releaseSnifferSession(sess, partition) {
  if (!sess) return;
  try {
    sess.webRequest.onBeforeRequest(null);
    sess.webRequest.onBeforeSendHeaders(null);
  } catch {}
  try { if (typeof sess.setPermissionRequestHandler === 'function') sess.setPermissionRequestHandler(null); } catch {}
  try { if (typeof sess.clearStorageData === 'function') await sess.clearStorageData(); } catch {}
  try { if (typeof sess.clearCache === 'function') await sess.clearCache(); } catch {}
  if (partition) idleSnifferPartitions.push(partition);
}

/** Store a sniff result, dropping expired entries and the oldest ones beyond the cap. */
function rememberSniffResult(url, result) {
  const now = Date.now();
  for (const [key, entry] of sniffCache) {
    if (now - entry.timestamp >= SNIFF_CACHE_TTL_MS) sniffCache.delete(key);
  }
  sniffCache.delete(url);
  sniffCache.set(url, { timestamp: now, result });
  while (sniffCache.size > SNIFF_CACHE_MAX_ENTRIES) sniffCache.delete(sniffCache.keys().next().value);
}

// Dynamic registry mapping CDN hostnames (e.g. video4.videa.hu) -> { Referer, Origin } seen on the page that used them
const hostHeaderRegistry = new Map();

/** Lower-cases a hostname and strips IPv6 brackets, an IPv6 zone id and trailing dots ("localhost."). */
function normalizeHostname(hostname) {
  return String(hostname).trim().toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/%.*$/, '')
    .replace(/\.+$/, '');
}

function isPrivateIpv4Octets(b0, b1) {
  if (b0 === 127) return true;                        // 127.0.0.0/8 loopback
  if (b0 === 0) return true;                          // 0.0.0.0/8 "this network"
  if (b0 === 10) return true;                         // 10.0.0.0/8 RFC 1918
  if (b0 === 172 && b1 >= 16 && b1 <= 31) return true; // 172.16.0.0/12 RFC 1918
  if (b0 === 192 && b1 === 168) return true;          // 192.168.0.0/16 RFC 1918
  if (b0 === 169 && b1 === 254) return true;          // 169.254.0.0/16 link-local / cloud metadata
  if (b0 === 100 && b1 >= 64 && b1 <= 127) return true; // 100.64.0.0/10 CGNAT
  if (b0 >= 224) return true;                         // multicast, reserved, broadcast
  return false;
}

/** Parses an IPv6 literal (with optional embedded dotted IPv4 tail) into eight 16-bit groups, or null. */
function parseIpv6Groups(addr) {
  if (!net.isIPv6(addr)) return null;
  let text = addr;
  const v4Tail = text.match(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (v4Tail) {
    const [a, b, c, d] = v4Tail.slice(1).map(Number);
    text = text.slice(0, v4Tail.index) + ((a << 8) | b).toString(16) + ':' + ((c << 8) | d).toString(16);
  }
  const halves = text.split('::');
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length > 1 && halves[1] ? halves[1].split(':') : [];
  const fill = halves.length > 1 ? 8 - head.length - tail.length : 0;
  const groups = [...head, ...new Array(fill).fill('0'), ...tail].map((g) => parseInt(g, 16));
  return groups.length === 8 && groups.every((g) => g >= 0 && g <= 0xffff) ? groups : null;
}

/**
 * Test whether a hostname literal points to a private (RFC 1918), loopback, link-local, or internal
 * network address. Covers IPv4-mapped/compatible IPv6 (::ffff:7f00:1), NAT64 and 6to4 forms of
 * private IPv4 addresses. DNS names are only judged by name here; use hostResolvesToPrivate for those.
 * @param {string} hostname
 * @returns {boolean} True if private/loopback/internal, false if public host
 */
function isPrivateOrLoopbackHost(hostname) {
  if (!hostname || typeof hostname !== 'string') return true;
  const cleanHost = normalizeHostname(hostname);
  if (!cleanHost) return true;

  if (cleanHost === 'localhost' || cleanHost.endsWith('.localhost')) return true;

  // IPv4 dotted-decimal: A.B.C.D (a malformed octet is blocked)
  const ipv4Match = cleanHost.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const octets = ipv4Match.slice(1).map(Number);
    if (octets.some((o) => o > 255)) return true;
    return isPrivateIpv4Octets(octets[0], octets[1]);
  }

  if (cleanHost.includes(':')) {
    const g = parseIpv6Groups(cleanHost);
    if (!g) return true; // unparsable IPv6 literal: fail closed
    const embeddedV4Private = (hi, lo) => isPrivateIpv4Octets(hi >> 8, hi & 0xff) || (hi === 0 && lo === 0);
    const firstFiveZero = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0;
    if (firstFiveZero && g[5] === 0 && g[6] === 0 && g[7] <= 1) return true;      // :: and ::1
    if (firstFiveZero && g[5] === 0xffff) return embeddedV4Private(g[6], g[7]);   // ::ffff:a.b.c.d (IPv4-mapped)
    if (firstFiveZero && g[5] === 0) return embeddedV4Private(g[6], g[7]);        // ::a.b.c.d (IPv4-compatible)
    if (g[0] === 0x64 && g[1] === 0xff9b && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) {
      return embeddedV4Private(g[6], g[7]);                                          // 64:ff9b::/96 NAT64
    }
    if (g[0] === 0x64 && g[1] === 0xff9b && g[2] === 1) return true;                 // 64:ff9b:1::/48 local NAT64
    if (g[0] === 0x2002) return embeddedV4Private(g[1], g[2]);                       // 2002::/16 6to4
    if ((g[0] & 0xfe00) === 0xfc00) return true;                                     // fc00::/7 unique local
    if ((g[0] & 0xffc0) === 0xfe80) return true;                                     // fe80::/10 link-local
    if ((g[0] & 0xffc0) === 0xfec0) return true;                                     // fec0::/10 site-local (deprecated)
    if ((g[0] & 0xff00) === 0xff00) return true;                                     // ff00::/8 multicast
    return false;
  }

  return false;
}

/**
 * Returns a cached host -> addresses lookup. Prefers the sniffer session's own Chromium resolver
 * (session.resolveHost) so the answer matches what the page's requests will use.
 * Resolves to an array of address strings, or null when the name cannot be resolved.
 */
function createHostResolver(sess) {
  const cache = new Map();
  const lookup = (host) => {
    if (sess && typeof sess.resolveHost === 'function') {
      return sess.resolveHost(host).then((r) => (r && Array.isArray(r.endpoints) ? r.endpoints.map((e) => e.address) : []));
    }
    return dns.promises.lookup(host, { all: true, verbatim: true }).then((list) => list.map((e) => e.address));
  };
  return (host) => {
    if (!cache.has(host)) cache.set(host, lookup(host).catch(() => null));
    return cache.get(host);
  };
}

/**
 * True when the host is a private literal, or a DNS name that resolves to any private address
 * (e.g. 192.168.1.1.nip.io). failClosed decides the answer when the name cannot be resolved.
 */
async function hostResolvesToPrivate(hostname, resolveHost, { failClosed = true } = {}) {
  if (isPrivateOrLoopbackHost(hostname)) return true;
  const clean = normalizeHostname(hostname);
  if (net.isIP(clean)) return false;
  const addresses = await resolveHost(clean);
  if (!Array.isArray(addresses) || addresses.length === 0) return failClosed;
  return addresses.some((a) => isPrivateOrLoopbackHost(a));
}

/**
 * Register custom Referer / Origin headers for a discovered stream CDN hostname
 */
function registerStreamHostHeaders(targetUrl, headers = {}) {
  try {
    const parsed = new URL(targetUrl);
    const host = parsed.hostname.toLowerCase();
    if (!host) return;
    const existing = hostHeaderRegistry.get(host) || {};
    hostHeaderRegistry.delete(host); // re-insert as most recent
    hostHeaderRegistry.set(host, {
      Referer: headers.Referer || existing.Referer || `${parsed.origin}/`,
      Origin: headers.Origin || existing.Origin || parsed.origin
    });
    while (hostHeaderRegistry.size > HOST_HEADER_REGISTRY_MAX) {
      hostHeaderRegistry.delete(hostHeaderRegistry.keys().next().value);
    }
  } catch {}
}

/**
 * Resolve the required anti-hotlink Referer & Origin headers for any stream or segment URL
 */
function getRequiredHeadersForUrl(targetUrl, customHeaders = {}) {
  let parsed = null;
  try { parsed = new URL(targetUrl); } catch {}
  const host = parsed ? parsed.hostname.toLowerCase() : '';
  const defaultOrigin = parsed ? parsed.origin : '';

  const registered = host ? hostHeaderRegistry.get(host) : null;

  const referer = customHeaders.Referer
    || registered?.Referer
    || defaultOrigin;

  const origin = customHeaders.Origin
    || registered?.Origin
    || defaultOrigin;

  return {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
    ...(referer ? { 'Referer': referer } : {}),
    ...(origin ? { 'Origin': origin } : {}),
    ...customHeaders
  };
}

/**
 * Run a headless sniffer session using a specialized Strategy object
 * @param {string} webpageUrl
 * @param {number} timeoutMs
 * @param {object} strategy
 */
function runSnifferSession(webpageUrl, timeoutMs, strategy) {
  const normalizedUrl = (webpageUrl || '').trim();

  return new Promise((resolve) => {
    let finished = false;
    let snifferWin = null;
    let timer = null;
    let settleTimer = null;

    const capturedStreams = [];
    const capturedSubtitles = [];

    let pageOrigin = '';
    try { pageOrigin = new URL(normalizedUrl).origin; } catch {}

    const collectInPageSubtitles = async () => {
      if (!snifferWin || snifferWin.isDestroyed()) return;
      try {
        const frames = [
          snifferWin.webContents.mainFrame,
          ...(snifferWin.webContents.mainFrame?.frames || [])
        ];
        for (const frame of frames) {
          if (!frame || frame.isDestroyed()) continue;
          try {
            const execPromise = frame.executeJavaScript(`
              (async () => {
                const results = [];
                const formatTime = (sec) => {
                  if (isNaN(sec) || sec < 0) sec = 0;
                  const h = Math.floor(sec / 3600);
                  const m = Math.floor((sec % 3600) / 60);
                  const s = Math.floor(sec % 60);
                  const ms = Math.floor((sec % 1) * 1000);
                  return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0') + '.' + String(ms).padStart(3, '0');
                };

                // 1. Vidstack or custom player textTracks (modern HTML5 players)
                const mp = document.querySelector('media-player');
                if (mp && mp.textTracks) {
                  for (let i = 0; i < mp.textTracks.length; i++) {
                    const t = mp.textTracks[i];
                    if (t.kind === 'subtitles' || t.kind === 'captions') {
                      try {
                        t.mode = 'showing';
                        await new Promise(r => setTimeout(r, 150));
                        let content = '';
                        if (t.src) {
                          try {
                            content = await fetch(t.src).then(r => r.text()).catch(() => '');
                          } catch {}
                        }
                        if ((!content || content.length < 10) && t.cues && t.cues.length > 0) {
                          let vtt = 'WEBVTT\\n\\n';
                          for (let c = 0; c < t.cues.length; c++) {
                            const cue = t.cues[c];
                            vtt += formatTime(cue.startTime) + ' --> ' + formatTime(cue.endTime) + '\\n' + (cue.text || '') + '\\n\\n';
                          }
                          content = vtt;
                        }
                        results.push({
                          label: t.label || t.language || ('Track ' + (i + 1)),
                          lang: t.language || 'und',
                          url: t.src || '',
                          content: (content && content.length > 10) ? content : null
                        });
                      } catch {}
                    }
                  }
                }

                // 2. Standard HTML5 <video> and <track> elements
                const v = document.querySelector('video');
                if (v) {
                  const trackEls = Array.from(v.querySelectorAll('track'));
                  for (let i = 0; i < trackEls.length; i++) {
                    const t = trackEls[i];
                    const label = t.label || t.srclang || ('Track ' + (i + 1));
                    if (!results.some(s => s.label === label)) {
                      let content = '';
                      if (t.src) {
                        try {
                          content = await fetch(t.src).then(r => r.text()).catch(() => '');
                        } catch {}
                      }
                      if ((!content || content.length < 10) && t.track && t.track.cues && t.track.cues.length > 0) {
                        let vtt = 'WEBVTT\\n\\n';
                        for (let c = 0; c < t.track.cues.length; c++) {
                          const cue = t.track.cues[c];
                          vtt += formatTime(cue.startTime) + ' --> ' + formatTime(cue.endTime) + '\\n' + (cue.text || '') + '\\n\\n';
                        }
                        content = vtt;
                      }
                      results.push({
                        label,
                        lang: t.srclang || 'und',
                        url: t.src || '',
                        content: (content && content.length > 10) ? content : null
                      });
                    }
                  }
                }

                return results;
              })()
            `).catch(() => []);
            const timeoutPromise = new Promise((r) => setTimeout(() => r([]), 450));
            const list = await Promise.race([execPromise, timeoutPromise]);

            if (Array.isArray(list)) {
              for (const item of list) {
                if (item && item.label && (item.content || item.url)) {
                  if (!capturedSubtitles.some((s) => s.label === item.label)) {
                    capturedSubtitles.push(item);
                  }
                }
              }
            }
          } catch (err) {
            logger.debug('Collecting in-page subtitles failed for a frame:', err.message);
          }
        }
      } catch (err) {
        logger.debug('Error collecting in-page subtitles:', err.message);
      }
    };

    let activeSniffSession = null;
    let activePartition = null;

    const finalize = async (result) => {
      if (finished) return;
      finished = true;
      if (timer) clearTimeout(timer);
      if (settleTimer) clearTimeout(settleTimer);

      if (snifferWin && !snifferWin.isDestroyed()) {
        try {
          await Promise.race([
            collectInPageSubtitles(),
            new Promise((r) => setTimeout(r, 600))
          ]);
        } catch {}
        try {
          snifferWin.destroy();
        } catch {}
      }
      snifferWin = null;
      if (activeSniffSession) {
        const sess = activeSniffSession;
        activeSniffSession = null;
        releaseSnifferSession(sess, activePartition).catch(() => {});
      }

      if (result) {
        result.subtitles = capturedSubtitles.slice(0, 8);
      }

      if (result && result.streamUrl) {
        rememberSniffResult(normalizedUrl, result);
      }
      resolve(result);
    };

    const buildResultFromCaptured = () => {
      if (capturedStreams.length === 0) return null;
      const primary = capturedStreams[0];
      let pageTitle = '';
      try {
        if (snifferWin && !snifferWin.isDestroyed()) pageTitle = snifferWin.webContents.getTitle();
      } catch {}

      return {
        streamUrl: primary.url,
        subStreamUrl: primary.url,
        dubStreamUrl: null,
        title: pageTitle || 'Extracted Video Stream',
        isHls: primary.isHls,
        isDash: primary.isDash,
        subtitles: capturedSubtitles.slice(0, 8),
        pageUrl: normalizedUrl,
        strategy: strategy.name
      };
    };

    timer = setTimeout(async () => {
      logger.debug(`[${strategy.name}] Sniffer timeout reached (${timeoutMs}ms)`);
      await finalize(buildResultFromCaptured());
    }, timeoutMs);

    try {
      if (!session || typeof session.fromPartition !== 'function' || !BrowserWindow) {
        logger.debug('Stream sniffer invoked outside Electron runtime; skipping browser sniffing.');
        return resolve(null);
      }
      const partition = acquireSnifferPartition();
      const sniffSession = session.fromPartition(partition);
      activeSniffSession = sniffSession;
      activePartition = partition;

      // Block all device permissions for the ephemeral sniffer session
      if (typeof sniffSession.setPermissionRequestHandler === 'function') {
        sniffSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
      }

      sniffSession.webRequest.onBeforeSendHeaders((details, callback) => {
        const u = details.url;
        const lower = u.toLowerCase();

        // 1. Delegate to strategy-specific headers hook if available
        if (typeof strategy.onBeforeSendHeaders === 'function') {
          const handled = strategy.onBeforeSendHeaders(details, {
            registerStreamHostHeaders,
            pageOrigin,
            normalizedUrl
          });
          if (handled) {
            return callback({ cancel: false, requestHeaders: details.requestHeaders });
          }
        }

        // 2. Default dynamic CDN header registration
        const ref = details.requestHeaders['Referer'] || details.requestHeaders['referer'] || details.referrer || '';
        const orig = details.requestHeaders['Origin'] || details.requestHeaders['origin'] || '';
        if (ref || orig) {
          const effectiveRef = ref || (pageOrigin ? `${pageOrigin}/` : '');
          const effectiveOrig = orig || pageOrigin || '';
          if (effectiveRef && (/\.m3u8|\/m\/|\/a\/|\.mpd|\.mp4|\.vtt|\.srt|\/sub/i.test(u) || details.resourceType === 'media' || lower.includes('videa.hu') || lower.includes('indavideo.hu'))) {
            registerStreamHostHeaders(u, {
              Referer: effectiveRef,
              Origin: effectiveOrig
            });
          }
        }

        callback({ cancel: false, requestHeaders: details.requestHeaders });
      });

      // A public page must not be able to reach into the local network or this PC. The sniffer
      // runs with webSecurity disabled, so without this a page could read e.g. a router's admin UI.
      // (If the page itself is on the local network, e.g. a home media server, it stays allowed.)
      // Host names are resolved too, so names that point into the LAN (192.168.1.1.nip.io,
      // DNS rebinding) are caught, and a LAN page reached by name (nas.local) counts as private.
      const resolveSnifferHost = createHostResolver(sniffSession);
      let pageHostname = null;
      try { pageHostname = new URL(normalizedUrl).hostname; } catch {}
      const pageIsPrivatePromise = pageHostname === null
        ? Promise.resolve(true)
        : hostResolvesToPrivate(pageHostname, resolveSnifferHost, { failClosed: false });

      const isBlockedPrivateRequest = async (url) => {
        if (await pageIsPrivatePromise) return false;
        let hostname;
        try { hostname = new URL(url).hostname; } catch { return true; } // fail closed
        return hostResolvesToPrivate(hostname, resolveSnifferHost, { failClosed: true });
      };

      const handleSnifferRequest = (details, callback) => {
        const u = details.url;
        const lower = u.toLowerCase();

        // Check if request is considered an ad
        const isAd = (
          lower.includes('google-analytics') ||
          lower.includes('doubleclick') ||
          lower.includes('adservice') ||
          lower.includes('popads') ||
          lower.includes('exoclick') ||
          lower.includes('adocean') ||
          lower.includes('2mdn.net') ||
          (typeof strategy.isAdUrl === 'function' && strategy.isAdUrl(u, details))
        );

        if (!isAd && !finished) {
          // 1. Check for subtitle tracks (.vtt / .srt or CDN /s/ /sub/ paths)
          if ((/\.(vtt|srt)(\?|$)/i.test(u) || lower.includes('/sub.vtt') || lower.includes('/subtitles/') || /\/s\/[a-zA-Z0-9_\-]+/i.test(u) || lower.includes('/sub/')) && !lower.includes('thumb') && !lower.includes('sprite')) {
            if (!capturedSubtitles.some((s) => s.url === u)) {
              let subLabel = 'Subtitle';
              try {
                const seg = new URL(u).pathname.split('/').pop() || '';
                subLabel = seg.replace(/\.(vtt|srt)$/i, '') || `Track ${capturedSubtitles.length + 1}`;
              } catch {}
              capturedSubtitles.push({ url: u, label: subLabel });
            }
          }

          // 2. Check for media streams via strategy classifier or universal defaults
          let mediaCheck = null;
          if (typeof strategy.classifyMediaRequest === 'function') {
            mediaCheck = strategy.classifyMediaRequest(details, u, lower);
          }

          if (!mediaCheck) {
            const isStaticAsset = /\.(js|css|png|jpg|jpeg|gif|webp|svg|woff|woff2|ttf|eot|ico)(\?|$)/i.test(u);
            if (!isStaticAsset) {
              const isHls = lower.includes('.m3u8') || lower.includes('/m/') || lower.includes('/pl.');
              const isDash = lower.includes('.mpd');
              const isDirectVideo = details.resourceType === 'media' || /\.(mp4|webm|m4v|mkv)(\?|$)/i.test(u) || lower.includes('.mp4') || lower.includes('.webm') || (lower.includes('video') && /\/static\/[0-9]+p\//.test(lower));
              if (isHls || isDash || isDirectVideo) {
                mediaCheck = { isHls, isDash, isDirectVideo };
              }
            }
          }

          if (mediaCheck) {
            const { isHls, isDash } = mediaCheck;
            if (!capturedStreams.some((s) => s.url === u)) {
              logger.info(`[${strategy.name}] Sniffer captured media stream:`, u);
              capturedStreams.push({ url: u, isHls, isDash });

              if (!settleTimer) {
                settleTimer = setTimeout(() => {
                  finalize(buildResultFromCaptured());
                }, strategy.settleDelayMs || 850);
              }
            }
          }
        }

        callback({});
      };

      sniffSession.webRequest.onBeforeRequest({ urls: ['*://*/*'] }, (details, callback) => {
        isBlockedPrivateRequest(details.url).then((blocked) => {
          if (blocked) {
            logger.warn(`Blocked sniffer request from public page to private/loopback host: ${details.url}`);
            callback({ cancel: true });
          } else {
            handleSnifferRequest(details, callback);
          }
        }, () => callback({ cancel: true }));
      });

      snifferWin = new BrowserWindow({
        show: false,
        width: 1280,
        height: 720,
        webPreferences: {
          session: sniffSession,
          webSecurity: false,
          nodeIntegration: false,
          contextIsolation: true
        }
      });

      snifferWin.webContents.setAudioMuted(true);

      // Hardened Security Isolation Boundary for Headless Sniffer Window:
      // 1. Block opening any popup or secondary window
      if (typeof snifferWin.webContents.setWindowOpenHandler === 'function') {
        snifferWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      }

      // 2. Allow only http: and https: protocols; block private/loopback IP ranges and non-web schemes
      snifferWin.webContents.on('will-navigate', (event, navUrl) => {
        try {
          const u = new URL(navUrl);
          if (u.protocol !== 'http:' && u.protocol !== 'https:') {
            event.preventDefault();
            logger.warn(`Blocked sniffer navigation to forbidden protocol: ${navUrl}`);
            return;
          }
          if (isPrivateOrLoopbackHost(u.hostname)) {
            event.preventDefault();
            logger.warn(`Blocked sniffer navigation to private/loopback host: ${navUrl}`);
            return;
          }
        } catch {
          event.preventDefault();
        }
      });

      // 3. Block subframes from navigating to private/loopback endpoints, non-HTTP protocols or local files
      snifferWin.webContents.on('will-frame-navigate', (event) => {
        try {
          const u = new URL(event.url);
          if (u.protocol !== 'http:' && u.protocol !== 'https:') {
            event.preventDefault();
            logger.warn(`Blocked sniffer frame navigation to non-HTTP protocol: ${event.url}`);
            return;
          }
          if (isPrivateOrLoopbackHost(u.hostname)) {
            event.preventDefault();
            logger.warn(`Blocked sniffer frame navigation to private/loopback target: ${event.url}`);
            return;
          }
        } catch {
          // An unparsable URL is blocked, like in the main-frame will-navigate handler (fail closed).
          event.preventDefault();
        }
      });

      const triggerPlayInAllFrames = () => {
        if (finished || !snifferWin || snifferWin.isDestroyed() || capturedStreams.length > 0) return;
        const frames = [
          snifferWin.webContents.mainFrame,
          ...(snifferWin.webContents.mainFrame?.frames || [])
        ];
        const extraSelectors = strategy.playSelectors ? `, ${strategy.playSelectors}` : '';
        for (const frame of frames) {
          if (!frame || frame.isDestroyed()) continue;
          frame.executeJavaScript(`
            try {
              const v = document.querySelector('video');
              if (v) { v.muted = true; v.play().catch(() => {}); }
              const playBtn = document.querySelector('#big_play, .bigplay, .play_button, [aria-label*="Play" i], .vds-play-button, .jw-icon-display, .plyr__control--overlaid, .vjs-big-play-button${extraSelectors}');
              if (playBtn) playBtn.click();
            } catch {}
          `).catch(() => {});
        }
      };

      snifferWin.webContents.on('did-finish-load', () => {
        setTimeout(triggerPlayInAllFrames, 500);
        setTimeout(triggerPlayInAllFrames, 1600);
        setTimeout(triggerPlayInAllFrames, 3200);
      });

      snifferWin.loadURL(normalizedUrl, {
        userAgent: strategy.userAgent || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36'
      }).catch((err) => {
        logger.debug(`[${strategy.name}] Sniffer page load notice:`, err.message);
      });
    } catch (err) {
      logger.error(`[${strategy.name}] Failed to launch stream sniffer:`, err.message);
      finalize(null);
    }
  });
}

module.exports = {
  isPrivateOrLoopbackHost,
  hostResolvesToPrivate,
  createHostResolver,
  registerStreamHostHeaders,
  getRequiredHeadersForUrl,
  sniffCache,
  rememberSniffResult,
  acquireSnifferPartition,
  releaseSnifferSession,
  SNIFF_CACHE_TTL_MS,
  runSnifferSession,
  logger
};
