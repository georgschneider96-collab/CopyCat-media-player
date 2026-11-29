// src/main/anime-skip-resolver.js
// Automated MyAnimeList & AniSkip Integration for CopyCat Media Player
// Resolves anime title -> MAL ID via AniList GraphQL, queries AniSkip for exact OP/ED intervals,
// and generates contiguous in-memory chapter boundaries for real-time in-player timeline skipping.

const https = require('https');
const path = require('path');
const { createLogger } = require('./logger');

const logger = createLogger('AnimeSkipResolver');

// In-memory caches to prevent redundant network requests
const malIdCache = new Map(); // seriesTitle.toLowerCase() -> malId
const skipTimesCache = new Map(); // `${malId}_${episode}` -> skipData

/**
 * Perform a resilient HTTPS request with strict timeout
 */
function requestJson(url, options = {}, postData = null, timeoutMs = 4500) {
  return new Promise((resolve, reject) => {
    let parsedUrl;
    try {
      parsedUrl = new URL(url);
    } catch (e) {
      return reject(e);
    }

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

    const req = https.request(reqOptions, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try {
          const json = JSON.parse(data);
          resolve({ status: res.statusCode, json, raw: data });
        } catch {
          resolve({ status: res.statusCode, json: null, raw: data });
        }
      });
    });

    req.on('timeout', () => {
      req.destroy();
      reject(new Error(`Request timed out after ${timeoutMs}ms: ${url}`));
    });

    req.on('error', (err) => {
      reject(err);
    });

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
  if (malIdCache.has(key)) {
    return malIdCache.get(key);
  }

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

    const res = await requestJson('https://graphql.anilist.co', {}, payload, 4000);
    if (res.status === 200 && res.json && res.json.data && res.json.data.Media) {
      const media = res.json.data.Media;
      const malId = media.idMal;
      if (malId) {
        malIdCache.set(key, malId);
        logger.info(`Resolved "${seriesTitle}" -> MAL ID ${malId} ("${media.title.english || media.title.romaji}")`);
        return malId;
      }
    }
  } catch (err) {
    logger.debug(`AniList resolution failed for "${seriesTitle}":`, err.message);
  }

  malIdCache.set(key, null);
  return null;
}

const showMetadataCache = new Map(); // seriesTitle.toLowerCase() -> show metadata

/**
 * Clean HTML markup and formatting from AniList description / synopsis
 */
function cleanSynopsisText(raw) {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Query AniList for rich series / show metadata (title, year, studio, genres, synopsis)
 * Completely free, zero API keys, and fast cached responses.
 */
async function fetchAnimeShowMetadata(seriesTitle) {
  if (!seriesTitle || typeof seriesTitle !== 'string') return null;
  const key = seriesTitle.trim().toLowerCase();
  if (showMetadataCache.has(key)) {
    return showMetadataCache.get(key);
  }

  try {
    const query = `
      query ($search: String) {
        Media(search: $search, type: ANIME) {
          id
          idMal
          title {
            english
            romaji
            native
          }
          format
          season
          seasonYear
          startDate {
            year
          }
          episodes
          genres
          studios(isMain: true) {
            nodes {
              name
              isAnimationStudio
            }
          }
          description(asHtml: false)
        }
      }
    `;
    const payload = JSON.stringify({
      query,
      variables: { search: seriesTitle.trim() }
    });

    const res = await requestJson('https://graphql.anilist.co', {}, payload, 4000);
    if (res.status === 200 && res.json && res.json.data && res.json.data.Media) {
      const media = res.json.data.Media;
      if (media.idMal) {
        malIdCache.set(key, media.idMal);
      }
      const studioNode = (media.studios && Array.isArray(media.studios.nodes))
        ? (media.studios.nodes.find((s) => s.isAnimationStudio) || media.studios.nodes[0])
        : null;
      const result = {
        title: media.title?.english || media.title?.romaji || media.title?.native || seriesTitle,
        englishTitle: media.title?.english || '',
        romajiTitle: media.title?.romaji || '',
        format: media.format || '',
        year: media.startDate?.year || media.seasonYear || null,
        studio: studioNode?.name || '',
        genres: Array.isArray(media.genres) ? media.genres : [],
        synopsis: cleanSynopsisText(media.description)
      };
      showMetadataCache.set(key, result);
      return result;
    }
  } catch (err) {
    logger.debug(`AniList metadata resolution failed for "${seriesTitle}":`, err.message);
  }

  showMetadataCache.set(key, null);
  return null;
}

/**
 * Low-level query to AniSkip API for raw skip intervals
 */
async function fetchAniSkipRaw(malId, episodeNumber, durationSec = 1420) {
  try {
    const durParam = Math.round(durationSec > 0 ? durationSec : 1420);
    const url = `https://api.aniskip.com/v2/skip-times/${malId}/${episodeNumber}?types=op&types=ed&types=mixed-op&types=mixed-ed&types=recap&episodeLength=${durParam}`;
    const res = await requestJson(url, {}, null, 3500);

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
      return { op, ed };
    }
  } catch (err) {
    logger.debug(`AniSkip raw fetch failed for MAL ID ${malId} ep ${episodeNumber}:`, err.message);
  }
  return { op: null, ed: null };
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
  if (skipTimesCache.has(cacheKey)) {
    return skipTimesCache.get(cacheKey);
  }

  const dur = durationSec > 0 ? durationSec : 1420;
  const current = await fetchAniSkipRaw(malId, episodeNumber, dur);
  const op = current.op;
  const ed = current.ed;

  if (op || ed) {
    const result = { op, ed };
    skipTimesCache.set(cacheKey, result);
    logger.info(`Anime skip times resolved for MAL ID ${malId} ep ${episodeNumber}: OP=${JSON.stringify(op)}, ED=${JSON.stringify(ed)}`);
    return result;
  }

  skipTimesCache.set(cacheKey, null);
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

/**
 * Format chapters array into standard FFmpeg ffmetadata text
 */
function generateFfmetadataText(chapters, title = '') {
  let out = ';FFMETADATA1\n';
  if (title) {
    out += `title=${title.replace(/[=;#]/g, '')}\n`;
  }
  out += '\n';

  for (const ch of chapters) {
    const startMs = Math.round(ch.start * 1000);
    const endMs = Math.round(ch.end * 1000);
    if (endMs <= startMs) continue;

    out += '[CHAPTER]\n';
    out += 'TIMEBASE=1/1000\n';
    out += `START=${startMs}\n`;
    out += `END=${endMs}\n`;
    out += `title=${(ch.title || 'Chapter').replace(/[=;#]/g, '')}\n\n`;
  }

  return out;
}

/**
 * Autocorrect / autofill raw timestamp input into normalized MM:SS or HH:MM:SS format
 * Examples:
 *  - "1" -> "00:01"
 *  - "45" -> "00:45"
 *  - "130" -> "01:30"
 *  - "1830" -> "18:30"
 *  - "18.30" -> "18:30"
 *  - "11830" -> "01:18:30"
 *  - "1:30" -> "01:30"
 */
function formatTimecodeAutocorrect(raw) {
  if (raw === null || raw === undefined) return '';
  let str = String(raw).trim();
  if (!str) return '';

  // If user used dot or comma as separator (e.g. "18.30" or "1.30"), normalize to ":"
  if (/^\d+[.,]\d+([.,]\d+)?$/.test(str)) {
    str = str.replace(/[.,]/g, ':');
  }

  // Case A: Input contains colons (e.g. "1:30", "18:30", "1:5", "1:15:30")
  if (str.includes(':')) {
    const parts = str.split(':').map((p) => p.trim());
    if (parts.length === 2) {
      const m = parseInt(parts[0], 10) || 0;
      const s = parseInt(parts[1], 10) || 0;
      return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    }
    if (parts.length === 3) {
      const h = parseInt(parts[0], 10) || 0;
      const m = parseInt(parts[1], 10) || 0;
      const s = parseInt(parts[2], 10) || 0;
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    }
  }

  // Case B: Pure digits without colon
  const digits = str.replace(/\D/g, '');
  if (!digits) return '';

  if (digits.length <= 2) {
    const s = parseInt(digits, 10);
    if (s < 60) {
      return `00:${String(s).padStart(2, '0')}`;
    } else {
      const m = Math.floor(s / 60);
      const rem = s % 60;
      return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
    }
  } else if (digits.length === 3) {
    const m = parseInt(digits.slice(0, 1), 10);
    const s = parseInt(digits.slice(1), 10);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  } else if (digits.length === 4) {
    const m = parseInt(digits.slice(0, 2), 10);
    const s = parseInt(digits.slice(2), 10);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  } else if (digits.length === 5) {
    const h = parseInt(digits.slice(0, 1), 10);
    const m = parseInt(digits.slice(1, 3), 10);
    const s = parseInt(digits.slice(3), 10);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  } else if (digits.length >= 6) {
    const h = parseInt(digits.slice(0, 2), 10);
    const m = parseInt(digits.slice(2, 4), 10);
    const s = parseInt(digits.slice(4, 6), 10);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  return str;
}

module.exports = {
  parseAnimeTitleAndEpisode,
  resolveMalId,
  fetchAnimeSkipTimes,
  buildContiguousChapters,
  generateFfmetadataText,
  formatTimecodeAutocorrect,
  fetchAnimeShowMetadata
};
