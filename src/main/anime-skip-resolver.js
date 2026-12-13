// src/main/anime-skip-resolver.js
// Automated MyAnimeList & AniSkip Integration for CopyCat Media Player
// Resolves anime title -> MAL ID via AniList GraphQL, queries AniSkip for exact OP/ED intervals,
// and generates contiguous in-memory chapter boundaries for real-time in-player timeline skipping.

const https = require('https');
const { createLogger } = require('./logger');

const logger = createLogger('AnimeSkipResolver');

// In-memory caches to prevent redundant network requests.
// Hits are kept for the session; a definitive "not found" for a while; a failed request
// (timeout, HTTP 429 rate limit, 5xx) only briefly, so a hiccup does not disable chapters
// for that show until the app restarts. Each cache is bounded (least recently used goes first).
const CACHE_MAX_ENTRIES = 300;
const NOT_FOUND_TTL_MS = 30 * 60 * 1000;
const TRANSIENT_FAILURE_TTL_MS = 60 * 1000;

const malIdCache = new Map(); // seriesTitle.toLowerCase() -> { value, expires }
const skipTimesCache = new Map(); // `${malId}_${episode}` -> { value, expires }

/** Returns the cached value, or undefined when missing or expired. */
function cacheGet(map, key) {
  const entry = map.get(key);
  if (!entry) return undefined;
  if (entry.expires && Date.now() > entry.expires) {
    map.delete(key);
    return undefined;
  }
  map.delete(key); // refresh LRU position
  map.set(key, entry);
  return entry.value;
}

function cacheSet(map, key, value, ttlMs = 0) {
  map.delete(key);
  map.set(key, { value, expires: ttlMs > 0 ? Date.now() + ttlMs : 0 });
  while (map.size > CACHE_MAX_ENTRIES) {
    map.delete(map.keys().next().value);
  }
}

/** HTTP statuses that mean "try again later" rather than "this does not exist". */
function isTransientStatus(status) {
  return status === 408 || status === 429 || status >= 500 || !status;
}

// Indirection so tests can stub the network.
let requestImpl = (...args) => requestJson(...args);
function _setRequestImplForTests(fn) {
  requestImpl = typeof fn === 'function' ? fn : (...args) => requestJson(...args);
  malIdCache.clear();
  skipTimesCache.clear();
}

/**
 * Perform a resilient HTTPS request with strict timeout
 */
// AniList / AniSkip answers are small JSON documents.
const MAX_JSON_RESPONSE_BYTES = 2 * 1024 * 1024;

/**
 * HTTPS JSON request. timeoutMs bounds the whole request (not just socket idle time) and the
 * body is capped at MAX_JSON_RESPONSE_BYTES; the promise always settles exactly once.
 */
function requestJson(url, options = {}, postData = null, timeoutMs = 4500) {
  return new Promise((resolve, reject) => {
    let parsedUrl;
    try {
      parsedUrl = new URL(url);
    } catch (e) {
      return reject(e);
    }

    let settled = false;
    let req = null;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadlineTimer);
      try { if (req) req.destroy(); } catch {}
      reject(err);
    };
    const succeed = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadlineTimer);
      resolve(value);
    };
    const deadlineTimer = setTimeout(() => fail(new Error(`Request timed out after ${timeoutMs}ms: ${url}`)), timeoutMs);
    if (typeof deadlineTimer.unref === 'function') deadlineTimer.unref();

    const reqOptions = {
      hostname: parsedUrl.hostname,
      port: parsedUrl.port || 443,
      path: parsedUrl.pathname + parsedUrl.search,
      method: options.method || (postData ? 'POST' : 'GET'),
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
        'Accept': 'application/json',
        ...(postData ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(postData) } : {}),
        ...(options.headers || {})
      },
      timeout: timeoutMs
    };

    req = (options.requestFn || https.request)(reqOptions, (res) => {
      let data = '';
      res.setEncoding('utf8'); // keep multi-byte characters intact across chunks
      res.on('data', (chunk) => {
        data += chunk;
        if (data.length > MAX_JSON_RESPONSE_BYTES) fail(new Error(`Response too large: ${url}`));
      });
      res.on('error', fail);
      res.on('aborted', () => fail(new Error(`Response aborted: ${url}`)));
      res.on('end', () => {
        try {
          succeed({ status: res.statusCode, json: JSON.parse(data), raw: data });
        } catch {
          succeed({ status: res.statusCode, json: null, raw: data });
        }
      });
    });

    req.on('timeout', () => fail(new Error(`Request timed out after ${timeoutMs}ms: ${url}`)));
    req.on('error', fail);

    if (postData) {
      req.write(postData);
    }
    req.end();
  });
}

/**
 * Extract series title and integer episode number from raw filename or stream title
 * Handles:
 *  - "The Exiled Heavy Knight Knows How to Game the System - Episode 21"
 *  - "The Exiled Heavy Knight Knows How to Game the System - 21"
 *  - "Solo Leveling S01E08 (1080p)"
 *  - "[Erai-raws] DanMachi Season 5 - Episode 03 [1080p][Multiple Subtitle].mp4"
 */
function parseAnimeTitleAndEpisode(rawTitle) {
  if (!rawTitle || typeof rawTitle !== 'string') return null;

  let clean = rawTitle.replace(/\.(mp4|mkv|webm|avi|ts|mov)$/i, '').trim();

  // Strip leading/trailing release group or resolution brackets e.g. [Erai-raws], [1080p]
  clean = clean.replace(/^\[[^\]]+\]\s*/, '').replace(/\s*\[[^\]]+\]$/, '');
  clean = clean.replace(/\s*\([^)]*(1080p|720p|480p|x264|x265|hevc|sub|dub|multi)[^)]*\)/gi, '');
  clean = clean.replace(/\s*\[[^\]]*(1080p|720p|480p|x264|x265|hevc|sub|dub|multi)[^\]]*\]/gi, '');

  let title = '';
  let episode = null;

  // Pattern 1: Title - Episode 21 or Title Ep. 21
  const epWordMatch = clean.match(/^(.*?)(?:[\s\-_]+(?:episode|ep\.?|folge)[\s\-_]*(\d+))(?:\s*\(?.*)?$/i);
  if (epWordMatch) {
    title = epWordMatch[1].trim();
    episode = parseInt(epWordMatch[2], 10);
  }

  // Pattern 2: Title S01E21 or Title S1E21
  if (!episode) {
    const sEpMatch = clean.match(/^(.*?)(?:[\s\-_]+s\d+[\s\-_]*e(\d+))(?:\s*\(?.*)?$/i);
    if (sEpMatch) {
      title = sEpMatch[1].trim();
      episode = parseInt(sEpMatch[2], 10);
    }
  }

  // Pattern 3: Title - 21 (Isolated episode number following a hyphen or separator)
  if (!episode) {
    const hyphenNumMatch = clean.match(/^(.*?)\s*-\s*(\d{1,4})(?:\s*\(?.*)?$/);
    if (hyphenNumMatch) {
      title = hyphenNumMatch[1].trim();
      episode = parseInt(hyphenNumMatch[2], 10);
    }
  }

  // Clean trailing hyphens, colons or spaces from title
  title = title.replace(/[\s\-_:]+$/, '').trim();

  if (title && Number.isInteger(episode) && episode > 0) {
    return { title, episode };
  }
  return null;
}

/**
 * Resolve series title to MyAnimeList ID via AniList GraphQL
 * Fast, free, robust, and requires zero API keys.
 */
async function resolveMalId(seriesTitle) {
  if (!seriesTitle || typeof seriesTitle !== 'string') return null;
  const key = seriesTitle.trim().toLowerCase();
  const cached = cacheGet(malIdCache, key);
  if (cached !== undefined) {
    return cached;
  }

  let ttl = TRANSIENT_FAILURE_TTL_MS;
  try {
    const query = `
      query ($search: String) {
        Media(search: $search, type: ANIME) {
          id
          idMal
          title {
            english
            romaji
          }
        }
      }
    `;
    const payload = JSON.stringify({
      query,
      variables: { search: seriesTitle.trim() }
    });

    const res = await requestImpl('https://graphql.anilist.co', {}, payload, 4000);
    if (res.status === 200 && res.json && res.json.data && res.json.data.Media) {
      const media = res.json.data.Media;
      const malId = media.idMal;
      if (malId) {
        cacheSet(malIdCache, key, malId);
        logger.info(`Resolved "${seriesTitle}" -> MAL ID ${malId} ("${media.title.english || media.title.romaji}")`);
        return malId;
      }
    }
    // AniList answers 404 for "no such anime"; that is definitive, unlike 429/5xx.
    if (!isTransientStatus(res.status)) ttl = NOT_FOUND_TTL_MS;
  } catch (err) {
    logger.debug(`AniList resolution failed for "${seriesTitle}":`, err.message);
  }

  cacheSet(malIdCache, key, null, ttl);
  return null;
}

/**
 * Low-level query to AniSkip API for raw skip intervals
 */
async function fetchAniSkipRaw(malId, episodeNumber, durationSec = 1420) {
  try {
    const durParam = Math.round(durationSec > 0 ? durationSec : 1420);
    const url = `https://api.aniskip.com/v2/skip-times/${malId}/${episodeNumber}?types=op&types=ed&types=mixed-op&types=mixed-ed&types=recap&episodeLength=${durParam}`;
    const res = await requestImpl(url, {}, null, 3500);

    if (res.status === 200 && res.json && res.json.found && Array.isArray(res.json.results)) {
      let op = null;
      let ed = null;

      for (const item of res.json.results) {
        if (!item || !item.interval) continue;
        const start = parseFloat(item.interval.startTime);
        const end = parseFloat(item.interval.endTime);
        if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;

        if (!op && (item.skipType === 'op' || item.skipType === 'mixed-op')) {
          op = { start, end };
        } else if (!ed && (item.skipType === 'ed' || item.skipType === 'mixed-ed')) {
          ed = { start, end };
        }
      }
      return { op, ed, transient: false };
    }
    // AniSkip answers 404 / found:false when nobody submitted times for the episode.
    return { op: null, ed: null, transient: isTransientStatus(res.status) };
  } catch (err) {
    logger.debug(`AniSkip raw fetch failed for MAL ID ${malId} ep ${episodeNumber}:`, err.message);
  }
  return { op: null, ed: null, transient: true };
}

/**
 * Fetch opening and ending skip intervals from AniSkip API
 * Strictly returns verified community intervals for the requested episode without guessing.
 * @param {number} malId MyAnimeList ID
 * @param {number} episodeNumber Episode number
 * @param {number} durationSec Media duration in seconds (for episode boundary validation)
 * @returns {Promise<{ op: { start: number, end: number } | null, ed: { start: number, end: number } | null } | null>}
 */
async function fetchAnimeSkipTimes(malId, episodeNumber, durationSec = 1420) {
  if (!malId || !episodeNumber) return null;
  const cacheKey = `${malId}_${episodeNumber}`;
  const cached = cacheGet(skipTimesCache, cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  const dur = durationSec > 0 ? durationSec : 1420;
  const current = await fetchAniSkipRaw(malId, episodeNumber, dur);
  const op = current.op;
  const ed = current.ed;

  if (op || ed) {
    const result = { op, ed };
    cacheSet(skipTimesCache, cacheKey, result);
    logger.info(`Anime skip times resolved for MAL ID ${malId} ep ${episodeNumber}: OP=${JSON.stringify(op)}, ED=${JSON.stringify(ed)}`);
    return result;
  }

  cacheSet(skipTimesCache, cacheKey, null, current.transient ? TRANSIENT_FAILURE_TTL_MS : NOT_FOUND_TTL_MS);
  return null;
}

/**
 * Build a contiguous, gap-free list of chapters across the full video duration
 * Supports Opening (OP), Ending (ED), and Credits chapters.
 * Clamps all bounds within [0, totalDurationSec]
 */
function buildContiguousChapters(skipData, totalDurationSec) {
  if (!skipData || (!skipData.op && !skipData.ed && !skipData.credits)) return [];
  let dur = Math.max(10, totalDurationSec || 1480);

  // If user-provided ending or credits bounds extend past dur, dynamically expand dur
  if (skipData.ed) {
    if (skipData.ed.end !== undefined && skipData.ed.end !== null && skipData.ed.end > dur) {
      dur = skipData.ed.end;
    }
    if (skipData.ed.start >= dur) {
      dur = skipData.ed.start + 90;
    }
  }
  if (skipData.credits) {
    if (skipData.credits.end !== undefined && skipData.credits.end !== null && skipData.credits.end > dur) {
      dur = skipData.credits.end;
    }
    if (skipData.credits.start >= dur) {
      dur = skipData.credits.start + 60;
    }
  }

  const chapters = [];
  let curTime = 0;

  // 1. Opening segment
  if (skipData.op && skipData.op.start < dur) {
    const opStart = Math.max(0, Math.min(dur - 2, skipData.op.start));
    const opEnd = Math.max(opStart + 2, Math.min(dur, skipData.op.end));

    if (opStart > 1.5) {
      chapters.push({
        start: 0,
        end: opStart,
        title: 'Prologue'
      });
    }

    chapters.push({
      start: opStart,
      end: opEnd,
      title: 'Opening'
    });
    curTime = opEnd;
  }

  // 2. Main Episode content & Ending
  if (skipData.ed && skipData.ed.start < dur) {
    const edStart = Math.max(curTime + 1, Math.min(dur - 1, skipData.ed.start));
    const rawEdEnd = (skipData.ed.end !== undefined && skipData.ed.end !== null) ? skipData.ed.end : dur;
    const edEnd = Math.max(edStart + 1, Math.min(dur, rawEdEnd));

    if (edStart > curTime) {
      chapters.push({
        start: curTime,
        end: edStart,
        title: 'Episode'
      });
    }

    chapters.push({
      start: edStart,
      end: edEnd,
      title: 'Ending'
    });
    curTime = edEnd;
  }

  // 3. Credits segment (strictly if credits was provided)
  if (skipData.credits && skipData.credits.start < dur) {
    const credStart = Math.max(curTime, Math.min(dur - 1, skipData.credits.start));
    const rawCredEnd = (skipData.credits.end !== undefined && skipData.credits.end !== null) ? skipData.credits.end : dur;
    const credEnd = Math.max(credStart + 1, Math.min(dur, rawCredEnd));

    if (credStart > curTime) {
      chapters.push({
        start: curTime,
        end: credStart,
        title: 'Episode'
      });
    }

    chapters.push({
      start: credStart,
      end: credEnd,
      title: 'Credits'
    });
    curTime = credEnd;
  }

  // 4. Remainder / Post-Credits / Preview
  if (curTime < dur - 0.5) {
    const isEndingOrCreditsPresent = chapters.some((c) => c.title === 'Ending' || c.title === 'Credits');
    chapters.push({
      start: curTime,
      end: dur,
      title: isEndingOrCreditsPresent ? 'Preview' : 'Episode'
    });
  }

  return chapters;
}

module.exports = {
  parseAnimeTitleAndEpisode,
  resolveMalId,
  fetchAnimeSkipTimes,
  buildContiguousChapters,
  requestJson,
  _setRequestImplForTests
};
