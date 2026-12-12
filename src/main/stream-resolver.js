// src/main/stream-resolver.js
// Dedicated Stream Inspection, URL Parsing, and Web Stream Resolution Service for VLCopyCat

const http = require('http');
const https = require('https');
const { createLogger } = require('./logger');
const { extractStreamFromWebpage, getRequiredHeadersForUrl } = require('./stream-sniffer');
const animeSkipResolver = require('./anime-skip-resolver');

const logger = createLogger('StreamResolver');

function formatBytes(bytes) {
  if (!bytes || bytes <= 0 || isNaN(bytes)) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(1)} ${units[i]}`;
}

function formatDuration(sec) {
  if (!sec || isNaN(sec) || sec <= 0) return '00:00';
  const s = Math.floor(sec);
  const m = Math.floor(s / 60);
  const h = Math.floor(m / 60);
  const remSec = s % 60;
  const remMin = m % 60;
  const p = (n) => String(n).padStart(2, '0');
  if (h > 0) return `${h}:${p(remMin)}:${p(remSec)}`;
  return `${p(remMin)}:${p(remSec)}`;
}

function stripLanguageTags(str) {
  if (!str || typeof str !== 'string') return '';
  return str
    .replace(/\s*[\(\[]\s*(?:English(?:\s*(?:Dub|Sub))?|Japanese(?:\s*(?:Original|Sub))?|Dual(?:\s*Audio)?|Dub|Sub|Eng|Jpn|Jap|Original)\s*[\)\]]/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function formatDoubleDigitEpisode(str) {
  if (!str || typeof str !== 'string') return '';
  let result = str.replace(/(\b(?:Episode|Ep\.?|E)\s*[-_]?\s*)(\d+)\b/gi, (match, prefix, num) => {
    return prefix + (num.length === 1 ? `0${num}` : num);
  });
  result = result.replace(/(\s*[-–—]\s*)(\d+)(\s*)$/, (match, prefix, num, suffix) => {
    return prefix + (num.length === 1 ? `0${num}` : num) + suffix;
  });
  return result;
}

function sanitizeFilename(name) {
  if (!name || typeof name !== 'string') return 'Stream Video';
  let clean = stripLanguageTags(name);
  clean = formatDoubleDigitEpisode(clean);
  return clean.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').replace(/\s+/g, ' ').trim() || 'Stream Video';
}

function normalizeLanguageCode(lang, name = '') {
  const l = String(lang || '').toLowerCase().trim();
  const n = String(name || '').toLowerCase().trim();
  if (l === 'ja' || l === 'jpn' || l === 'japanese' || /japanese|japán|japan/i.test(n)) return 'jpn';
  if (l === 'en' || l === 'eng' || l === 'english' || /english|angol/i.test(n)) return 'eng';
  if (l === 'hu' || l === 'hun' || l === 'hungarian' || /hungarian|magyar/i.test(n)) return 'hun';
  if (/^(in|id)/i.test(l) || /indonesian|indo/i.test(n)) return 'ind';
  if (/^th/i.test(l) || /thai/i.test(n)) return 'tha';
  if (/^(de|ger)/i.test(l) || /german|deutsch/i.test(n)) return 'ger';
  if (/^(es|spa)/i.test(l) || /spanish|espanol/i.test(n)) return 'spa';
  if (/^(fr|fra|fre)/i.test(l) || /french|francais/i.test(n)) return 'fra';
  if (/^(it|ita)/i.test(l) || /italian/i.test(n)) return 'ita';
  if (/^(ko|kor)/i.test(l) || /korean/i.test(n)) return 'kor';
  if (/^(zh|chi|zho)/i.test(l) || /chinese/i.test(n)) return 'chi';
  if (/^(pt|por)/i.test(l) || /portuguese/i.test(n)) return 'por';
  if (/^(ru|rus)/i.test(l) || /russian/i.test(n)) return 'rus';
  if (/^(ar|ara)/i.test(l) || /arabic/i.test(n)) return 'ara';
  if (/^(vi|vie)/i.test(l) || /vietnamese/i.test(n)) return 'vie';
  return l.length === 3 ? l : (l || 'und');
}

function parseEpisodeFromUrl(url) {
  if (!url || typeof url !== 'string') return null;
  const patterns = [
    { regex: /([?&](?:ep|episode|e)=)(\d+)/i, type: 'query' },
    { regex: /((?:[/-]|^)(?:episode|ep)[/-])(\d+)/i, type: 'slug' },
    { regex: /((?:[/-]|^)e)(\d+)(?=[/-]|\.|$)/i, type: 'short' },
    { regex: /([-_.])(\d+)(?=(?:\.[a-z0-9]+|\/)?$)/i, type: 'tail' }
  ];
  for (const { regex, type } of patterns) {
    const m = url.match(regex);
    if (m) {
      return {
        prefix: m[1],
        numStr: m[2],
        num: parseInt(m[2], 10),
        padLength: m[2].length,
        index: m.index,
        fullMatch: m[0],
        type
      };
    }
  }
  return null;
}

function incrementEpisodeUrl(url, step = 1) {
  const info = parseEpisodeFromUrl(url);
  if (!info) return null;
  const nextNum = Math.max(1, info.num + step);
  const nextNumStr = String(nextNum).padStart(info.padLength, '0');
  const replacement = info.prefix + nextNumStr;
  return url.replace(info.fullMatch, replacement);
}

function replaceEpisodeInUrl(url, targetNum) {
  const info = parseEpisodeFromUrl(url);
  if (!info) return url;
  const numStr = String(targetNum).padStart(info.padLength, '0');
  const replacement = info.prefix + numStr;
  return url.replace(info.fullMatch, replacement);
}

function extractSeriesTitleGuess(url, rawTitle = '') {
  if (rawTitle && rawTitle.trim()) {
    let clean = stripLanguageTags(rawTitle.trim())
      .replace(/\s*[-_]\s*episode\s*\d+/i, '')
      .replace(/\s*[-_]\s*ep\s*\d+/i, '')
      .replace(/\s*E\d+\b/i, '')
      .trim();
    if (clean) return clean;
  }
  try {
    const parsed = new URL(url);
    const pathParts = parsed.pathname.split('/').filter(Boolean);
    for (let i = pathParts.length - 1; i >= 0; i--) {
      let segment = pathParts[i]
        .replace(/\.(html|php|mp4|m3u8)$/i, '')
        .replace(/[-_]?(?:episode|ep)[-_]?\d+/i, '')
        .replace(/[-_]?e\d+/i, '')
        .replace(/[-_]\d+$/, '')
        .replace(/[-_]+/g, ' ')
        .trim();
      if (segment && !/^(watch|video|play|anime|stream)$/i.test(segment)) {
        segment = stripLanguageTags(segment);
        return segment.replace(/\b\w/g, c => c.toUpperCase());
      }
    }
  } catch {}
  return 'Anime Series';
}

function getStreamHeaders(targetUrl, customHeaders = {}) {
  const defaultHeaders = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
    'Accept': '*/*',
    'Accept-Language': 'en-US,en;q=0.9,ja;q=0.8,hu;q=0.7',
    'Sec-Fetch-Mode': 'cors',
    'Sec-Fetch-Dest': 'empty'
  };

  try {
    const parsed = new URL(targetUrl);
    defaultHeaders['Origin'] = `${parsed.protocol}//${parsed.host}`;
    defaultHeaders['Referer'] = `${parsed.protocol}//${parsed.host}/`;
  } catch {}

  const hostHeaders = getRequiredHeadersForUrl(targetUrl);
  return { ...defaultHeaders, ...hostHeaders, ...customHeaders };
}

class StreamResolver {
  constructor() {
    this.name = 'StreamResolver';
  }

  formatBytes(bytes) {
    return formatBytes(bytes);
  }

  parseEpisodeFromUrl(url) {
    return parseEpisodeFromUrl(url);
  }

  incrementEpisodeUrl(url, step = 1) {
    return incrementEpisodeUrl(url, step);
  }

  replaceEpisodeInUrl(url, targetNum) {
    return replaceEpisodeInUrl(url, targetNum);
  }

  extractSeriesTitleGuess(url, rawTitle = '') {
    return extractSeriesTitleGuess(url, rawTitle);
  }

  stripLanguageTags(title) {
    return stripLanguageTags(title);
  }

  formatDoubleDigitEpisode(name) {
    return formatDoubleDigitEpisode(name);
  }

  normalizeLanguageCode(lang, name = '') {
    return normalizeLanguageCode(lang, name);
  }

  async _fetchBuffer(url, customHeaders = {}, maxRedirects = 4) {
    if (maxRedirects < 0) throw new Error('Too many HTTP redirects');
    return new Promise((resolve, reject) => {
      try {
        const parsed = new URL(url);
        const client = parsed.protocol === 'http:' ? http : https;
        const req = client.request(url, {
          method: 'GET',
          headers: getStreamHeaders(url, customHeaders),
          timeout: 8000
        }, (res) => {
          if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
            req.destroy();
            try {
              const nextUrl = new URL(res.headers.location, url).href;
              const nextParsed = new URL(nextUrl);
              if (nextParsed.protocol !== 'http:' && nextParsed.protocol !== 'https:') {
                return reject(new Error(`Insecure redirect protocol rejected: ${nextParsed.protocol}`));
              }
              return resolve(this._fetchBuffer(nextUrl, customHeaders, maxRedirects - 1));
            } catch (err) {
              return reject(new Error(`Invalid redirect location: ${err.message}`));
            }
          }
          if (res.statusCode < 200 || res.statusCode >= 300) {
            req.destroy();
            return reject(new Error(`HTTP ${res.statusCode} loading ${url}`));
          }
          const chunks = [];
          res.on('data', (d) => chunks.push(d));
          res.on('end', () => resolve(Buffer.concat(chunks)));
          res.on('error', (err) => {
            req.destroy();
            reject(err);
          });
        });
        req.on('error', reject);
        req.on('timeout', () => { req.destroy(); reject(new Error(`Timeout loading ${url}`)); });
        req.end();
      } catch (err) {
        reject(err);
      }
    });
  }

  parseHlsManifest(masterText, baseUrl = '') {
    const lines = String(masterText || '').split('\n').map((l) => l.trim()).filter(Boolean);
    const audioTracks = [];
    const subtitleTracks = [];
    const videoVariants = [];
    let bestAudioUrl = null;

    if (masterText.includes('#EXT-X-STREAM-INF')) {
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (line.startsWith('#EXT-X-MEDIA:')) {
          const uriMatch = line.match(/URI=["']([^"']+)["']/);
          const nameMatch = line.match(/NAME=["']([^"']+)["']/);
          const langMatch = line.match(/LANGUAGE=["']([^"']+)["']/);
          const isDefault = /DEFAULT=YES/i.test(line);

          if (uriMatch && uriMatch[1]) {
            try {
              const candidateUrl = baseUrl ? new URL(uriMatch[1], baseUrl).href : uriMatch[1];
              if (line.includes('TYPE=AUDIO')) {
                let trackName = (nameMatch && nameMatch[1]) || (langMatch && langMatch[1]) || `Audio ${audioTracks.length + 1}`;
                const trackLang = (langMatch && langMatch[1]) || 'und';
                if (/japanese|ja-jp|jpn/i.test(trackName) || /^ja/i.test(trackLang)) {
                  trackName = 'Japanese';
                } else if (/english|en-us|eng/i.test(trackName) || /^en/i.test(trackLang)) {
                  trackName = 'English';
                } else {
                  trackName = trackName.replace(/\s*\([^)]*\)/g, '').trim() || trackName;
                }
                audioTracks.push({
                  id: `audio_${audioTracks.length}`,
                  name: trackName,
                  lang: trackLang,
                  url: candidateUrl,
                  isDefault
                });
                if (isDefault || !bestAudioUrl) bestAudioUrl = candidateUrl;
              } else if (line.includes('TYPE=SUBTITLES')) {
                const subName = (nameMatch && nameMatch[1]) || (langMatch && langMatch[1]) || `Subtitle ${subtitleTracks.length + 1}`;
                const subLang = (langMatch && langMatch[1]) || 'und';
                const isForced = Boolean(/FORCED=YES/i.test(line) || /insert|forced|signs/i.test(subName));
                subtitleTracks.push({
                  id: `sub_${subtitleTracks.length}`,
                  name: subName,
                  lang: subLang,
                  url: candidateUrl,
                  isDefault,
                  isForced
                });
              }
            } catch {}
          }
        } else if (line.startsWith('#EXT-X-STREAM-INF')) {
          const bwMatch = line.match(/BANDWIDTH=(\d+)/);
          const resMatch = line.match(/RESOLUTION=(\d+x\d+)/);
          const nameMatch = line.match(/NAME=["']([^"']+)["']/);
          let variantLine = null;
          for (let j = i + 1; j < lines.length; j++) {
            if (!lines[j].startsWith('#')) {
              variantLine = lines[j];
              break;
            }
          }
          if (variantLine) {
            try {
              const variantUrl = baseUrl ? new URL(variantLine, baseUrl).href : variantLine;
              const bw = bwMatch ? parseInt(bwMatch[1], 10) : 0;
              const mbps = bw > 0 ? `${(bw / 1000000).toFixed(1)} Mbps` : '';
              const height = resMatch ? (parseInt(resMatch[1].split('x')[1], 10) || 0) : 0;
              const label = (nameMatch && nameMatch[1])
                ? `${nameMatch[1]}${mbps ? ` (${mbps})` : ''}`
                : (height > 0 ? `${height}p${mbps ? ` (${mbps})` : ''}` : (mbps || `Variant ${videoVariants.length + 1}`));
              videoVariants.push({
                url: variantUrl,
                bandwidth: bw,
                resolution: resMatch ? resMatch[1] : null,
                height,
                label
              });
            } catch {}
          }
        }
      }
    }

    const uniqueHeights = [...new Set(videoVariants.map(v => v.height).filter(h => h > 0))].sort((a, b) => b - a);
    const format = uniqueHeights.length > 0 ? `HLS (${uniqueHeights.map(h => `${h}p`).join(', ')})` : 'HLS (m3u8)';

    let durSec = 0;
    const extinfs = masterText.match(/#EXTINF:([\d.]+)/g) || [];
    for (const tag of extinfs) {
      const val = parseFloat(tag.replace('#EXTINF:', ''));
      if (!isNaN(val)) durSec += val;
    }

    return {
      masterUrl: baseUrl,
      videoUrl: videoVariants[videoVariants.length - 1]?.url || baseUrl,
      audioUrl: bestAudioUrl,
      audioTracks,
      subtitleTracks,
      videoVariants,
      format,
      durationSec: durSec,
      segmentCount: extinfs.length
    };
  }

  resolveHlsManifest(m3u8UrlOrText, customHeadersOrBase = {}) {
    if (!m3u8UrlOrText) {
      return this.parseHlsManifest('', '');
    }
    if (typeof m3u8UrlOrText === 'string' && (m3u8UrlOrText.includes('#EXTM3U') || m3u8UrlOrText.includes('#EXT-X-'))) {
      const baseUrl = typeof customHeadersOrBase === 'string' ? customHeadersOrBase : '';
      return this.parseHlsManifest(m3u8UrlOrText, baseUrl);
    }
    return this._resolveRemoteHls(m3u8UrlOrText, customHeadersOrBase);
  }

  async _resolveRemoteHls(m3u8Url, customHeaders = {}) {
    const masterBuf = await this._fetchBuffer(m3u8Url, customHeaders, 4);
    const masterText = masterBuf.toString('utf8');
    const parsed = this.parseHlsManifest(masterText, m3u8Url);

    if (parsed.videoVariants && parsed.videoVariants.length > 0) {
      const highestBw = [...parsed.videoVariants].sort((a, b) => b.bandwidth - a.bandwidth)[0];
      const chosenVideoUrl = highestBw?.url || m3u8Url;
      try {
        const vBuf = await this._fetchBuffer(chosenVideoUrl, customHeaders, 3);
        const vText = vBuf.toString('utf8');
        const extinfs = vText.match(/#EXTINF:([\d.]+)/g) || [];
        let durSec = 0;
        for (const tag of extinfs) {
          const val = parseFloat(tag.replace('#EXTINF:', ''));
          if (!isNaN(val)) durSec += val;
        }
        parsed.durationSec = durSec;
        parsed.segmentCount = extinfs.length;
      } catch (err) {
        logger.debug('Could not read the HLS variant playlist for its duration:', err.message);
      }
    }
    return parsed;
  }

  async probeUrl(rawUrl, maxRedirects = 5) {
    if (!rawUrl || typeof rawUrl !== 'string') {
      throw new Error('Invalid URL provided.');
    }

    const trimmed = rawUrl.trim();
    let isHls = false;
    let isDash = false;
    let contentType = '';
    let contentLength = 0;
    let derivedTitle = 'Stream Video';

    try {
      const parsed = new URL(trimmed);
      const lower = parsed.pathname.toLowerCase();
      if (lower.includes('.m3u8') || lower.includes('/m/')) isHls = true;
      if (lower.includes('.mpd')) isDash = true;

      const segments = parsed.pathname.split('/').filter(Boolean);
      const lastSeg = segments[segments.length - 1] || '';
      if (lastSeg && !lastSeg.includes('master') && !lastSeg.includes('index') && lastSeg.length < 65) {
        const epParam = parsed.searchParams.get('ep');
        const baseName = lastSeg.replace(/\.(m3u8|mpd|mp4|webm|mkv|ts)$/i, '').replace(/-/g, ' ');
        const epFormatted = epParam ? (epParam.length === 1 ? `0${epParam}` : epParam) : null;
        derivedTitle = sanitizeFilename(epFormatted ? `${baseName} - Episode ${epFormatted}` : baseName);
      }
    } catch {
      throw new Error('Malformed stream URL.');
    }

    const enrichHlsProbe = async (baseResult, sniffedExtra = null) => {
      if (!baseResult.isHls) return baseResult;
      try {
        const manifest = await this.resolveHlsManifest(baseResult.url);
        let audioTracks = Array.isArray(manifest.audioTracks) ? [...manifest.audioTracks] : [];

        if (
          sniffedExtra &&
          sniffedExtra.dubStreamUrl &&
          sniffedExtra.dubStreamUrl !== baseResult.url &&
          sniffedExtra.dubStreamUrl !== sniffedExtra.subStreamUrl
        ) {
          try {
            const dubManifest = await this.resolveHlsManifest(sniffedExtra.dubStreamUrl);
            const dubAudioTrack = dubManifest.audioTracks?.[0] || {
              id: 'dub',
              name: 'English',
              lang: 'en-US',
              url: dubManifest.audioUrl || sniffedExtra.dubStreamUrl,
              streamUrl: sniffedExtra.dubStreamUrl
            };
            dubAudioTrack.name = 'English';
            dubAudioTrack.streamUrl = sniffedExtra.dubStreamUrl;

            const hasEnglishTrack = audioTracks.some((a) => /english|en/i.test(a.name || '') || /en/i.test(a.lang || ''));
            if (!hasEnglishTrack) {
              const subAudioTrack = audioTracks[0] || {
                id: 'sub',
                name: 'Japanese',
                lang: 'ja-JP',
                isDefault: true,
                url: manifest.audioUrl || sniffedExtra.subStreamUrl || baseResult.url,
                streamUrl: sniffedExtra.subStreamUrl || baseResult.url
              };
              subAudioTrack.name = 'Japanese';
              subAudioTrack.streamUrl = sniffedExtra.subStreamUrl || baseResult.url;

              if (audioTracks.length <= 1) {
                audioTracks = [subAudioTrack, dubAudioTrack];
              } else {
                audioTracks.push(dubAudioTrack);
              }
            }
          } catch (err) {
            logger.debug('Dub stream manifest enrichment notice:', err.message);
          }
        }

        if (audioTracks.length === 0) {
          const titleCandidate = baseResult.title || derivedTitle || '';
          const isAnimeCandidate = animeSkipResolver.parseAnimeTitleAndEpisode(titleCandidate) || /(?:\[.*?\]|\b(?:ep(?:isode)?\.?\s*\d+|s\d+\s*e\d+|season\s*\d+|owarimonogatari|monogatari|naruto|piece|bleach|jujutsu|frieren|knight)\b)/i.test(titleCandidate) || (Array.isArray(baseResult.subtitles) && baseResult.subtitles.length > 0);
          const isDub = /dub/i.test(titleCandidate);
          if (isAnimeCandidate) {
            audioTracks.push({
              id: 'single_audio_0',
              name: isDub ? 'English (Dub)' : 'Japanese',
              lang: isDub ? 'eng' : 'jpn',
              isDefault: true,
              url: baseResult.url
            });
          }
        }

        const totalSegs = manifest.segmentCount || 0;
        const mergedSubtitles = [];
        const seenSubUrls = new Set();
        for (const s of [...(manifest.subtitleTracks || []), ...(baseResult.subtitles || [])]) {
          if (s && s.url && !seenSubUrls.has(s.url)) {
            seenSubUrls.add(s.url);
            mergedSubtitles.push(s);
          }
        }

        return {
          ...baseResult,
          masterUrl: manifest.masterUrl,
          videoUrl: manifest.videoUrl,
          audioUrl: manifest.audioUrl,
          videoVariants: manifest.videoVariants || [],
          audioTracks,
          subStreamUrl: sniffedExtra?.subStreamUrl || null,
          dubStreamUrl: sniffedExtra?.dubStreamUrl || null,
          subtitles: mergedSubtitles,
          durationSec: manifest.durationSec,
          durationFormatted: formatDuration(manifest.durationSec),
          segmentCount: totalSegs,
          sizeFormatted: manifest.durationSec > 0 ? `${formatDuration(manifest.durationSec)} (${totalSegs} segs)` : 'HLS Stream'
        };
      } catch {
        return baseResult;
      }
    };

    const fetchHeaders = (targetUrl, redirectsRemaining) => {
      return new Promise((resolve) => {
        try {
          const parsed = new URL(targetUrl);
          const client = parsed.protocol === 'http:' ? http : https;
          const req = client.request(targetUrl, {
            method: 'GET',
            headers: {
              ...getStreamHeaders(targetUrl),
              'Range': 'bytes=0-1024'
            },
            timeout: 7000
          }, (res) => {
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
              req.destroy();
              if (redirectsRemaining <= 0) {
                return resolve({
                  url: targetUrl,
                  originalUrl: trimmed,
                  title: derivedTitle,
                  isHls,
                  isDash,
                  isWebpage: false,
                  contentType: 'application/octet-stream',
                  format: 'Stream',
                  sizeBytes: 0,
                  sizeFormatted: 'Live Stream'
                });
              }
              try {
                const nextUrl = new URL(res.headers.location, targetUrl).href;
                return resolve(fetchHeaders(nextUrl, redirectsRemaining - 1));
              } catch {
                return resolve({
                  url: targetUrl,
                  originalUrl: trimmed,
                  title: derivedTitle,
                  isHls: false,
                  isDash: false,
                  isWebpage: false,
                  contentType: 'application/octet-stream',
                  format: 'Stream',
                  sizeBytes: 0,
                  sizeFormatted: 'Live Stream'
                });
              }
            }

            contentType = (res.headers['content-type'] || '').toLowerCase();
            contentLength = parseInt(res.headers['content-length'] || '0', 10);
            const disp = res.headers['content-disposition'] || '';

            if (disp && disp.includes('filename=')) {
              const m = disp.match(/filename\*?=['"]?(?:UTF-\d['"]*)?([^;\r\n"']*)['"]?/i);
              if (m && m[1]) derivedTitle = sanitizeFilename(decodeURIComponent(m[1]));
            }

            if (contentType.includes('mpegurl') || targetUrl.includes('.m3u8') || targetUrl.includes('/m/')) isHls = true;
            if (contentType.includes('dash') || targetUrl.includes('.mpd')) isDash = true;

            const isHtml = contentType.includes('text/html') || contentType.includes('application/xhtml');

            req.destroy();

            if (isHtml && !isHls && !isDash) {
              logger.info(`Webpage detected for ${trimmed}, attempting headless stream sniffing...`);
              extractStreamFromWebpage(trimmed, 12000).then(async (sniffed) => {
                if (sniffed && sniffed.streamUrl) {
                  logger.info(`Successfully auto-extracted stream from webpage: ${sniffed.streamUrl}`);
                  let cleanTitle = sanitizeFilename(sniffed.title || derivedTitle);
                  try {
                    const ep = new URL(trimmed).searchParams.get('ep');
                    if (ep && !/ep(isode)?\s*\d+/i.test(cleanTitle)) {
                      const epFormatted = ep.length === 1 ? `0${ep}` : ep;
                      cleanTitle = sanitizeFilename(`${cleanTitle} - Episode ${epFormatted}`);
                    }
                  } catch {}

                  let sizeFormatted = 'Live Stream';
                  let sizeBytes = 0;
                  if (!sniffed.isHls && !sniffed.isDash && sniffed.streamUrl) {
                    try {
                      const clientMod = sniffed.streamUrl.startsWith('http:') ? http : https;
                      const headLen = await new Promise((r) => {
                        const hreq = clientMod.request(sniffed.streamUrl, {
                          method: 'HEAD',
                          headers: getStreamHeaders(sniffed.streamUrl),
                          timeout: 3000
                        }, (hres) => {
                          const len = parseInt(hres.headers['content-length'] || '0', 10);
                          r(len);
                        });
                        hreq.on('timeout', () => {
                          try { hreq.destroy(); } catch {}
                          r(0);
                        });
                        hreq.on('error', () => r(0));
                        hreq.end();
                      });
                      if (headLen > 0) {
                        sizeBytes = headLen;
                        sizeFormatted = formatBytes(headLen);
                      }
                    } catch {}
                  }

                  const extracted = await enrichHlsProbe({
                    url: sniffed.streamUrl,
                    originalUrl: trimmed,
                    title: cleanTitle,
                    isHls: sniffed.isHls,
                    isDash: sniffed.isDash,
                    subtitles: sniffed.subtitles || [],
                    isWebpage: false,
                    contentType: sniffed.isHls ? 'application/vnd.apple.mpegurl' : 'video/mp4',
                    format: sniffed.isHls ? 'HLS (1080p Stream)' : (sniffed.isDash ? 'DASH (mpd)' : 'MP4/Stream'),
                    sizeBytes,
                    sizeFormatted,
                    autoExtracted: true
                  }, sniffed);
                  return resolve(extracted);
                }

                resolve({
                  url: targetUrl,
                  originalUrl: trimmed,
                  title: derivedTitle,
                  isHls: false,
                  isDash: false,
                  isWebpage: true,
                  contentType,
                  format: 'Webpage (HTML)',
                  sizeBytes: 0,
                  sizeFormatted: 'Website Page',
                  error: 'This URL is a website page (HTML), not a direct video stream (.m3u8 or .mp4).'
                });
              }).catch(() => {
                resolve({
                  url: targetUrl,
                  originalUrl: trimmed,
                  title: derivedTitle,
                  isHls: false,
                  isDash: false,
                  isWebpage: true,
                  contentType,
                  format: 'Webpage (HTML)',
                  sizeBytes: 0,
                  sizeFormatted: 'Website Page',
                  error: 'Could not extract video stream from webpage.'
                });
              });
              return;
            }

            const format = isHls ? 'HLS (m3u8)' : (isDash ? 'DASH (mpd)' : (contentType || 'Direct Video'));
            resolve(enrichHlsProbe({
              url: targetUrl,
              originalUrl: trimmed,
              title: derivedTitle,
              isHls,
              isDash,
              isWebpage: false,
              contentType,
              format,
              sizeBytes: contentLength,
              sizeFormatted: contentLength > 0 ? formatBytes(contentLength) : 'Live Stream'
            }));
          });

          req.on('error', (err) => {
            logger.warn(`Stream probe HEAD failed for ${targetUrl}: ${err.message}`);
            resolve({
              url: targetUrl,
              originalUrl: trimmed,
              title: derivedTitle,
              isHls,
              isDash,
              isWebpage: false,
              contentType: 'unknown',
              format: isHls ? 'HLS' : (isDash ? 'DASH' : 'Direct Media'),
              sizeBytes: 0,
              sizeFormatted: 'Live Stream'
            });
          });

          req.on('timeout', () => {
            req.destroy();
            resolve({
              url: targetUrl,
              originalUrl: trimmed,
              title: derivedTitle,
              isHls,
              isDash,
              isWebpage: false,
              contentType: 'timeout',
              format: 'Unknown',
              sizeBytes: 0,
              sizeFormatted: 'Live Stream'
            });
          });

          req.end();
        } catch {
          resolve({
            url: targetUrl,
            originalUrl: trimmed,
            title: derivedTitle,
            isHls: false,
            isDash: false,
            isWebpage: false,
            contentType: 'error',
            format: 'Unknown',
            sizeBytes: 0,
            sizeFormatted: 'Unknown'
          });
        }
      });
    };

    return fetchHeaders(trimmed, maxRedirects);
  }
}

const defaultStreamResolver = new StreamResolver();

function createStreamResolver() {
  return new StreamResolver();
}

module.exports = {
  StreamResolver,
  createStreamResolver,
  streamResolver: defaultStreamResolver,
  formatBytes,
  stripLanguageTags,
  formatDoubleDigitEpisode,
  normalizeLanguageCode,
  parseEpisodeFromUrl,
  incrementEpisodeUrl,
  replaceEpisodeInUrl,
  extractSeriesTitleGuess,
  sanitizeFilename
};
