// src/main/media-resolver.js
// Media Detection, Header-Byte Sniffing, Codec Probing and File Indexing for VLCopyCat

const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { pathToFileURL } = require('url');
const { Readable } = require('stream');
const { createLogger } = require('./logger');

const logger = createLogger('MediaResolver');

// Recognized media file extensions
const MEDIA_EXTENSIONS = new Set([
  '.mp4', '.mkv', '.webm', '.mov', '.avi', '.m4v', '.ogv',
  '.ts', '.m2ts', '.flv', '.wmv', '.mpg', '.mpeg', '.vob', '.3gp',
  '.mp3', '.flac', '.wav', '.ogg', '.m4a', '.aac', '.opus'
]);

// Dedicated audio formats
const AUDIO_EXTENSIONS = new Set([
  '.mp3', '.flac', '.wav', '.ogg', '.m4a', '.aac', '.opus'
]);

// Supported subtitle file formats
const SUB_EXTENSIONS = ['.srt', '.vtt', '.ass', '.ssa'];

// Known ISO Base Media File Format box / atom types
const ISO_BMFF_ATOMS = new Set([
  'ftyp', 'moov', 'mdat', 'free', 'wide', 'skip', 'pnot', 'styp'
]);

const toolCache = new Map();

/**
 * Locate FFmpeg & FFprobe binaries in package, local bin or system PATH
 * Uses in-memory PATH scanning to completely eliminate synchronous child-process stalls.
 * @param {string} toolName 'ffmpeg' or 'ffprobe'
 * @returns {string|null} Resolved executable path or null
 */
function resolveMediaTool(toolName) {
  if (toolCache.has(toolName)) {
    return toolCache.get(toolName);
  }

  const exe = process.platform === 'win32' ? `${toolName}.exe` : toolName;
  const candidates = [
    path.join(process.resourcesPath || '', 'bin', exe),
    path.join(__dirname, '..', '..', 'bin', exe),
    path.join(process.resourcesPath || '', exe)
  ];

  for (const c of candidates) {
    if (c && fs.existsSync(c)) {
      toolCache.set(toolName, c);
      return c;
    }
  }

  // Fast in-memory PATH lookup without spawning child processes (avoids startup event-loop stalls)
  const pathDirs = (process.env.PATH || '').split(path.delimiter);
  for (const dir of pathDirs) {
    if (!dir) continue;
    try {
      const candidatePath = path.join(dir, exe);
      if (fs.existsSync(candidatePath)) {
        toolCache.set(toolName, candidatePath);
        return candidatePath;
      }
    } catch (_) {}
  }

  toolCache.set(toolName, null);
  return null;
}

/**
 * Parse an HTTP Range header (RFC 7233) against total file size
 * @param {string|null} rangeHeader
 * @param {number} totalSize
 * @returns {{ isRange: boolean, start: number, end: number, chunkSize: number, total: number }}
 */
function parseByteRange(rangeHeader, totalSize) {
  const total = Math.max(0, totalSize || 0);
  let start = 0;
  let end = Math.max(0, total - 1);
  let isRange = false;

  if (rangeHeader && typeof rangeHeader === 'string') {
    const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
    if (match) {
      isRange = true;
      const s = match[1] ? parseInt(match[1], 10) : NaN;
      const e = match[2] ? parseInt(match[2], 10) : NaN;
      if (!Number.isNaN(s) && !Number.isNaN(e)) {
        start = Math.max(0, Math.min(s, total - 1));
        end = Math.max(start, Math.min(e, total - 1));
      } else if (!Number.isNaN(s)) {
        start = Math.max(0, Math.min(s, total - 1));
        end = Math.max(start, total - 1);
      } else if (!Number.isNaN(e)) {
        start = Math.max(0, total - e);
        end = Math.max(start, total - 1);
      }
    }
  }

  const chunkSize = total === 0 ? 0 : Math.max(0, end - start + 1);
  return { isRange, start, end, chunkSize, total };
}

const FFMPEG_PATH = resolveMediaTool('ffmpeg');
const FFPROBE_PATH = resolveMediaTool('ffprobe');

function hasFfmpeg() {
  return Boolean(FFMPEG_PATH);
}

function hasFfprobe() {
  return Boolean(FFPROBE_PATH);
}

/**
 * Asynchronously checks if media file requires FFmpeg live remux / transcoding
 * @param {string} filePath Absolute path to media file
 * @param {string} ext Lowercase extension (.mp4, .mkv, etc.)
 * @returns {Promise<boolean>} True if FFmpeg transcoding/remux stream is required
 */
async function detectNeedsStreamAsync(filePath, ext) {
  if (!FFMPEG_PATH) return false;
  if (AUDIO_EXTENSIONS.has(ext)) return false;

  if (['.ts', '.m2ts', '.avi', '.flv', '.wmv', '.mpg', '.mpeg', '.vob'].includes(ext)) {
    return true;
  }

  let fh = null;
  try {
    fh = await fs.promises.open(filePath, 'r');
    const buf = Buffer.alloc(196);
    const { bytesRead } = await fh.read(buf, 0, 196, 0);
    if (bytesRead < 12) return false;

    // MPEG-TS sync byte 0x47 at offset 0 and offset 188 / 192
    if (buf[0] === 0x47 && (bytesRead < 189 || buf[188] === 0x47 || buf[192] === 0x47)) {
      logger.info(`Detected MPEG-TS stream disguised as "${path.extname(filePath)}" via byte sniffer`);
      return true;
    }

    // AVI ('RIFF'), FLV ('FLV')
    const head3 = buf.subarray(0, 3).toString('ascii');
    const head4 = buf.subarray(0, 4).toString('ascii');
    if (head4 === 'RIFF' || head3 === 'FLV') {
      return true;
    }

    // Verify ISO Base Media File Format atom for .mp4 / .m4v / .mov / .3gp
    if (['.mp4', '.m4v', '.mov', '.3gp'].includes(ext)) {
      const atom = buf.subarray(4, 8).toString('ascii');
      if (!ISO_BMFF_ATOMS.has(atom)) {
        return true;
      }
    }
    return false;
  } catch (err) {
    logger.debug(`detectNeedsStreamAsync error on "${filePath}":`, err.message);
    return false;
  } finally {
    if (fh) {
      try { await fh.close(); } catch {}
    }
  }
}

/**
 * Fast 0.05ms header byte sniffer to catch MPEG-TS disguised as .mp4 and non-Chromium containers
 * @param {string} filePath Absolute path to media file
 * @param {string} ext Lowercase extension (.mp4, .mkv, etc.)
 * @returns {boolean} True if FFmpeg transcoding/remux stream is required
 */
function detectNeedsStream(filePath, ext) {
  if (!FFMPEG_PATH) return false;
  if (AUDIO_EXTENSIONS.has(ext)) return false;

  // Formats known to require remuxing/transcoding for Chromium video tag
  if (['.ts', '.m2ts', '.avi', '.flv', '.wmv', '.mpg', '.mpeg', '.vob'].includes(ext)) {
    return true;
  }

  let fd = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(196);
    const bytesRead = fs.readSync(fd, buf, 0, 196, 0);
    if (bytesRead < 12) return false;

    // MPEG-TS sync byte 0x47 at offset 0 and offset 188 (common in HLS downloads saved as .mp4)
    if (buf[0] === 0x47 && (bytesRead < 189 || buf[188] === 0x47)) {
      return true;
    }

    // AVI ('RIFF'), FLV ('FLV')
    const head3 = buf.subarray(0, 3).toString('ascii');
    const head4 = buf.subarray(0, 4).toString('ascii');
    if (head4 === 'RIFF' || head3 === 'FLV') {
      return true;
    }

    // Verify ISO Base Media File Format atom for .mp4 / .m4v / .mov
    if (['.mp4', '.m4v', '.mov', '.3gp'].includes(ext)) {
      const atom = buf.subarray(4, 8).toString('ascii');
      if (!ISO_BMFF_ATOMS.has(atom)) {
        return true;
      }
    }
  } catch (err) {
    logger.debug(`detectNeedsStream error on "${filePath}":`, err.message);
    return false;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {}
    }
  }

  return false;
}

/**
 * Extract embedded show, season, episode, studio, genre, and synopsis tags
 * Only returns an object if these tags are actually embedded in the media file.
 */
function extractEmbeddedShowInfo(formatTags = {}, streamTags = {}) {
  const t = { ...streamTags, ...formatTags };
  if (!t || typeof t !== 'object') return null;

  const getTag = (...keys) => {
    for (const k of keys) {
      if (t[k] !== undefined && String(t[k]).trim()) return String(t[k]).trim();
      const lower = k.toLowerCase();
      for (const [tk, tv] of Object.entries(t)) {
        if (tk.toLowerCase() === lower && tv !== undefined && String(tv).trim()) {
          return String(tv).trim();
        }
      }
    }
    return '';
  };

  const series = getTag('show', 'series', 'tvshow', 'tv_show', 'album', 'album_artist');
  const season = getTag('season_number', 'season', 'disc', 'part_number');
  const episode = getTag('episode_sort', 'episode_id', 'tvepisode', 'tv_episode', 'episode', 'track');
  const rawTitle = getTag('title');
  const mediaType = getTag('media_type', 'mediatype', 'content_type');

  let episodeTitle = getTag('episode_name', 'episode_title');
  if (!episodeTitle) {
    if (rawTitle && series && rawTitle.toLowerCase() !== series.toLowerCase()) {
      episodeTitle = rawTitle;
    }
  }

  let year = getTag('year', 'date', 'release_date', 'original_date');
  if (year && year.includes('-')) {
    const yMatch = year.match(/\b(19\d\d|20\d\d)\b/);
    if (yMatch) year = yMatch[1];
  }

  const studio = getTag('studio', 'network', 'publisher', 'organization', 'copyright', 'artist', 'author');
  const genre = getTag('genre');
  const synopsis = getTag('synopsis', 'description', 'comment', 'summary', 'long_description');

  const hasEmbedded = Boolean(
    series || season || episode || episodeTitle || studio || genre || synopsis || (rawTitle && (year || genre || synopsis))
  );

  if (!hasEmbedded) {
    return null;
  }

  // Determine if file is a series episode vs a standalone movie
  const isSeries = Boolean(
    season || episode || getTag('episode_name', 'episode_title', 'tvepisode', 'tv_episode', 'tvshow', 'tv_show')
    || (series && rawTitle && rawTitle.toLowerCase() !== series.toLowerCase())
  );
  const isMovie = !isSeries || mediaType.toLowerCase() === 'movie';

  const movieTitle = isMovie ? (rawTitle || series || '') : '';

  return {
    hasEmbeddedShowTags: true,
    isMovie,
    movieTitle,
    series: isMovie ? '' : series,
    season: isMovie ? '' : season,
    episode: isMovie ? '' : episode,
    episodeTitle: isMovie ? '' : episodeTitle,
    year,
    studio,
    genre,
    synopsis
  };
}

/**
 * Heuristic subtitle language detector from WebVTT/SRT text samples
 * Supports Asian/Middle Eastern scripts and common Latin-script languages
 */
function detectSubtitleLanguage(text) {
  if (!text || typeof text !== 'string') return null;
  const clean = text
    .replace(/^WEBVTT[^\r\n]*\r?\n+/i, '')
    .replace(/\d\d:\d\d(?::\d\d)?(?:\.\d+)?\s*-->\s*\d\d:\d\d(?::\d\d)?(?:\.\d+)?/g, '')
    .replace(/<[^>]+>/g, '')
    .slice(0, 15000);

  if (/[\u0e00-\u0e7f]/.test(clean)) return { name: 'Thai', lang: 'tha' };
  if (/[\u3040-\u30ff]/.test(clean)) return { name: 'Japanese', lang: 'jpn' };
  if (/[\uac00-\ud7af]/.test(clean)) return { name: 'Korean', lang: 'kor' };
  if (/[\u0400-\u04ff]/.test(clean)) return { name: 'Russian', lang: 'rus' };
  if (/[\u0600-\u06ff]/.test(clean)) return { name: 'Arabic', lang: 'ara' };
  if (/[\u4e00-\u9fa5]/.test(clean)) return { name: 'Chinese', lang: 'chi' };

  const huMatches = (clean.match(/\b(hogy|nem|egy|van|volt|lesz|mert|csak|még|már|vagy|mint|kell|tudom|lehet|ebben|abban|akkor|most|mindig|nagyon|után|senki|semmi|köszönöm|szépen|itt|ott|igen|miért|mikor|hogyan|velük|velem|nekem|neked|jó|rossz)\b/gi) || []).length;
  const idMatches = (clean.match(/\b(yang|dan|di|ini|itu|tidak|ada|dari|untuk|kamu|aku|dia|kita|mereka|bisa|sudah|dengan|akan|apa|pada|saya|kau|kami|jangan|bukan)\b/gi) || []).length;
  const deMatches = (clean.match(/\b(und|der|die|das|ich|nicht|sie|ein|eine|ist|wir|haben|mit|dem|den|aber|wie|dass|sich|oder|wenn)\b/gi) || []).length;
  const esMatches = (clean.match(/\b(que|de|no|el|la|es|un|una|los|las|por|con|para|yo|pero|está|como|más|este|esta)\b/gi) || []).length;
  const frMatches = (clean.match(/\b(que|de|ne|pas|le|la|les|un|une|est|et|des|en|du|pour|avec|dans|mais|elle|nous)\b/gi) || []).length;
  const itMatches = (clean.match(/\b(che|di|non|il|la|un|una|per|con|sono|ma|questo|questa|come|cosa|tutto|anche)\b/gi) || []).length;
  const ptMatches = (clean.match(/\b(que|não|os|as|um|uma|com|para|por|em|este|esta|você|isso|mas|então|muito)\b/gi) || []).length;
  const plMatches = (clean.match(/\b(nie|to|że|się|na|jest|jak|co|tak|ale|tylko|czy|już|mnie|bardzo|kiedy)\b/gi) || []).length;
  const trMatches = (clean.match(/\b(bir|ve|bu|için|değil|ama|çok|ne|var|ben|sen|gibi|daha|bana|sana|olan)\b/gi) || []).length;
  const nlMatches = (clean.match(/\b(het|een|van|dat|niet|ik|je|en|op|voor|met|zijn|maar|wat|als|naar|heb)\b/gi) || []).length;
  const enMatches = (clean.match(/\b(the|and|you|that|was|for|are|with|his|they|this|have|from|one|had|not|but|what|all|were|when|your|can|there|out|about)\b/gi) || []).length;

  const scores = [
    { name: 'Hungarian', lang: 'hun', score: huMatches },
    { name: 'English', lang: 'eng', score: enMatches },
    { name: 'Indonesian', lang: 'ind', score: idMatches },
    { name: 'German', lang: 'ger', score: deMatches },
    { name: 'Spanish', lang: 'spa', score: esMatches },
    { name: 'French', lang: 'fra', score: frMatches },
    { name: 'Italian', lang: 'ita', score: itMatches },
    { name: 'Portuguese', lang: 'por', score: ptMatches },
    { name: 'Polish', lang: 'pol', score: plMatches },
    { name: 'Turkish', lang: 'tur', score: trMatches },
    { name: 'Dutch', lang: 'nld', score: nlMatches }
  ].sort((a, b) => b.score - a.score);

  if (scores[0] && scores[0].score >= 2) {
    return { name: scores[0].name, lang: scores[0].lang };
  }
  return null;
}

// Process termination, stderr draining and quit-time cleanup live in process-utils.js,
// shared with stream-manager.js.
const { terminateProcessTree, drainStderr, trackProcess } = require('./process-utils');

const TECHNICAL_SUB_HANDLER_REGEX = /^(SubtitleHandler|Timed Text Media Handler|GPAC Streaming Text Handler|MPEG-4 Timed Text|Text|Subtitles|handler|und)$/i;
const FORCED_SUB_REGEX = /\b(inserts?|forced)\b|signs\s*(?:&|and)\s*songs|\bsigns\b/i;

function resolveSubtitleLanguageName(lang) {
  if (!lang) return '';
  if (/^(?:jpn|ja)\b/i.test(lang)) return 'Japanese';
  if (/^(?:eng|en)\b/i.test(lang)) return 'English';
  if (/^(?:hun|hu)\b/i.test(lang)) return 'Hungarian';
  if (/^(?:ger|deu|de)\b/i.test(lang)) return 'German';
  if (/^(?:spa|es)\b/i.test(lang)) return 'Spanish';
  if (/^(?:fre|fra|fr)\b/i.test(lang)) return 'French';
  if (/^(?:ita|it)\b/i.test(lang)) return 'Italian';
  if (/^(?:rus|ru)\b/i.test(lang)) return 'Russian';
  if (/^(?:chi|zho|zht|zh)\b/i.test(lang)) return 'Chinese';
  if (/^(?:kor|ko)\b/i.test(lang)) return 'Korean';
  if (/^(?:ind|in|id)\b/i.test(lang)) return 'Indonesian';
  if (/^(?:tha|th)\b/i.test(lang)) return 'Thai';
  if (/^(?:ara|ar)\b/i.test(lang)) return 'Arabic';
  if (/^(?:por|pob|pt)\b/i.test(lang)) return 'Portuguese';
  if (/^(?:vie|vi)\b/i.test(lang)) return 'Vietnamese';
  if (/^(?:pol|pl)\b/i.test(lang)) return 'Polish';
  if (/^(?:tur|tr)\b/i.test(lang)) return 'Turkish';
  if (/^(?:hin|hi)\b/i.test(lang)) return 'Hindi';
  if (/^(?:nld|dut|nl)\b/i.test(lang)) return 'Dutch';
  if (/^(?:cze|ces|cs)\b/i.test(lang)) return 'Czech';
  if (/^(?:rum|ron|ro)\b/i.test(lang)) return 'Romanian';
  if (/^(?:ell|gre|el)\b/i.test(lang)) return 'Greek';
  if (/^(?:swe|sv)\b/i.test(lang)) return 'Swedish';
  if (/^(?:ukr|uk)\b/i.test(lang)) return 'Ukrainian';
  return '';
}

/**
 * Classify and normalize an ffprobe subtitle stream entry (matching FetchCat naming).
 * In FFmpeg MP4 (mov_text / tx3g) files, forced tracks ALWAYS carry both disposition.forced = 1
 * AND disposition.default = 1; disposition.default must never override disposition.forced.
 */
function classifySubtitleStream(s, idx = 0) {
  const rawTitle = String((s?.tags && (s.tags.title || s.tags.TITLE || s.tags.Title)) || '').trim();
  const rawHandler = String((s?.tags && (s.tags.handler_name || s.tags.HANDLER_NAME)) || '').trim();
  const cleanTitle = TECHNICAL_SUB_HANDLER_REGEX.test(rawTitle) ? '' : rawTitle;
  const cleanHandler = TECHNICAL_SUB_HANDLER_REGEX.test(rawHandler) ? '' : rawHandler;

  let name = cleanTitle || cleanHandler || '';
  let lang = String((s?.tags && (s.tags.language || s.tags.LANGUAGE)) || '').trim();
  if (lang.toLowerCase() === 'und') lang = '';

  // Infer ISO language code from clean name if missing
  if (!lang && name) {
    if (/japanese|ja-jp|\bjpn\b/i.test(name)) lang = 'jpn';
    else if (/english|en-us|\beng\b/i.test(name)) lang = 'eng';
    else if (/hungarian|magyar|\bhun\b/i.test(name)) lang = 'hun';
    else if (/german|deutsch|\bger\b|\bdeu\b/i.test(name)) lang = 'deu';
    else if (/spanish|español|\bspa\b/i.test(name)) lang = 'spa';
    else if (/french|français|\bfre\b|\bfra\b/i.test(name)) lang = 'fra';
    else if (/italian|italiano|\bita\b/i.test(name)) lang = 'ita';
    else if (/russian|\brus\b/i.test(name)) lang = 'rus';
    else if (/chinese|\bzho\b|\bchi\b/i.test(name)) lang = 'chi';
    else if (/korean|\bkor\b/i.test(name)) lang = 'kor';
    else if (/indonesian|\bind\b/i.test(name)) lang = 'ind';
    else if (/thai|\btha\b/i.test(name)) lang = 'tha';
    else if (/arabic|\bara\b/i.test(name)) lang = 'ara';
    else if (/portuguese|\bpor\b/i.test(name)) lang = 'por';
    else if (/vietnamese|\bvie\b/i.test(name)) lang = 'vie';
    else if (/polish|\bpol\b/i.test(name)) lang = 'pol';
    else if (/turkish|\btur\b/i.test(name)) lang = 'tur';
  }

  // Never append or preserve "(Original)" on subtitle labels
  name = name.replace(/\s*\(\s*original\s*\)\s*/gi, ' ').replace(/\s{2,}/g, ' ').trim();

  if (!name) {
    const langDisplay = resolveSubtitleLanguageName(lang);
    name = langDisplay || `Subtitle Track ${idx + 1}${lang ? ` [${lang.toUpperCase()}]` : ''}`;
  }

  const isForced = Boolean(
    Number(s?.disposition?.forced) === 1 ||
    FORCED_SUB_REGEX.test(name) ||
    FORCED_SUB_REGEX.test(rawTitle) ||
    FORCED_SUB_REGEX.test(rawHandler)
  );

  // Normalize FetchCat-style label for Inserts / Forced tracks
  if (isForced) {
    if (/\(\s*forced\s*\)|\[\s*forced\s*\]/i.test(name)) {
      name = name.replace(/\(\s*forced\s*\)|\[\s*forced\s*\]/gi, '(Inserts)').trim();
    } else if (!/\(\s*inserts?\s*\)|\[\s*inserts?\s*\]|signs/i.test(name)) {
      name = `${name} (Inserts)`;
    }
  }

  return {
    index: idx,
    streamIndex: s?.index,
    codec: s?.codec_name,
    codecLongName: s?.codec_long_name || '',
    name,
    lang,
    isForced
  };
}

/**
 * Deep media probe using ffprobe
 * Extracts video/audio codec, container duration, dimensions, and chapter marks
 * @param {string} filePath
 * @returns {Promise<Object>}
 */
function probeMediaFile(filePath) {
  return new Promise((resolve) => {
    if (!FFPROBE_PATH || !filePath) {
      return resolve({ ok: false, duration: 0, videoCodec: null, audioCodec: null, chapters: [] });
    }

    fs.promises.access(filePath, fs.constants.F_OK).then(() => {
      let finished = false;
      let proc = null;

      const timer = setTimeout(() => {
        if (!finished) {
          finished = true;
          terminateProcessTree(proc);
          logger.warn(`ffprobe probe timed out after 8000ms for "${filePath}"`);
          resolve({ ok: false, duration: 0, videoCodec: null, audioCodec: null, chapters: [] });
        }
      }, 8000);
      if (typeof timer.unref === 'function') {
        timer.unref();
      }

      const args = [
        '-v', 'error',
        '-show_entries', 'format=format_name,format_long_name,duration,size,bit_rate:format_tags:stream=index,codec_type,codec_name,codec_long_name,profile,width,height,r_frame_rate,avg_frame_rate,pix_fmt,sample_rate,channels,channel_layout,bit_rate:stream_tags:stream_disposition',
        '-show_chapters',
        '-of', 'json',
        filePath
      ];

      proc = trackProcess(spawn(FFPROBE_PATH, args, { windowsHide: true }));
      const getStderr = drainStderr(proc); // keeps the pipe from filling up and blocking ffprobe
      let out = '';

      // Decode as one UTF-8 stream so multi-byte characters split across
      // chunk boundaries (Japanese titles, umlauts) are not turned into U+FFFD.
      proc.stdout.setEncoding('utf8');
      proc.stdout.on('data', (chunk) => {
        out += chunk;
      });

      proc.on('error', (err) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        logger.warn(`ffprobe execution error for "${filePath}":`, err.message);
        resolve({ ok: false, duration: 0, videoCodec: null, audioCodec: null, chapters: [] });
      });

      proc.on('close', async (code) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        if (code !== 0) {
          logger.warn(`ffprobe exited with code ${code} for "${filePath}"${getStderr() ? `: ${getStderr()}` : ''}`);
        }
      try {
        const parsed = JSON.parse(out || '{}');
        const streams = parsed.streams || [];
        const vStream = streams.find((s) => s.codec_type === 'video');
        const aStream = streams.find((s) => s.codec_type === 'audio');
        const aStreams = streams.filter((s) => s.codec_type === 'audio');
        const animeResolver = require('./anime-skip-resolver');
        const animeParsed = animeResolver.parseAnimeTitleAndEpisode(path.basename(filePath));
        const isAnime = Boolean(animeParsed);
        const isDub = isAnime && /\b(dub|dubbed|english dub)\b/i.test(path.basename(filePath));

        const audioTracks = aStreams.map((s, idx) => {
          let name = (s.tags && (s.tags.title || s.tags.TITLE || s.tags.handler_name)) || '';
          let lang = (s.tags && (s.tags.language || s.tags.LANGUAGE)) || '';
          if (lang === 'und') lang = '';

          // Infer language code from name / handler if missing or undefined
          if (!lang && name) {
            if (/japanese|\bja-jp\b|\bjpn\b/i.test(name)) lang = 'ja';
            else if (/english|\ben-us\b|\beng\b/i.test(name)) lang = 'en';
            else if (/hungarian|magyar|\bhun\b/i.test(name)) lang = 'hu';
            else if (/german|deutsch|\b(?:ger|deu|de)\b/i.test(name)) lang = 'de';
            else if (/spanish|español|\b(?:spa|es)\b/i.test(name)) lang = 'es';
            else if (/french|français|\b(?:fre|fra|fr)\b/i.test(name)) lang = 'fr';
            else if (/italian|italiano|\b(?:ita|it)\b/i.test(name)) lang = 'it';
            else if (/russian|\b(?:rus|ru)\b/i.test(name)) lang = 'ru';
            else if (/portuguese|\b(?:por|pt)\b/i.test(name)) lang = 'pt';
            else if (/polish|\b(?:pol|pl)\b/i.test(name)) lang = 'pl';
            else if (/turkish|\b(?:tur|tr)\b/i.test(name)) lang = 'tr';
            else if (/chinese|\b(?:zho|chi|zh)\b/i.test(name)) lang = 'zh';
            else if (/korean|\b(?:kor|ko)\b/i.test(name)) lang = 'ko';
          }

          if (!name || name === 'SoundHandler' || /^Audio Track/i.test(name) || /^Default/i.test(name) || /^(Japanese|English|Hungarian|German|Spanish|French|Italian|Russian|Portuguese|Polish|Turkish)$/i.test(name.trim())) {
            if (/^(?:jpn|ja)\b/i.test(lang)) {
              name = 'Japanese (Original)';
              if (!lang) lang = 'ja';
            } else if (/^(?:eng|en)\b/i.test(lang)) {
              name = isAnime ? 'English (Dub)' : (isDub ? 'English (Dub)' : 'English');
              if (!lang) lang = 'en';
            } else if (/^(?:hun|hu)\b/i.test(lang)) {
              name = 'Hungarian';
              if (!lang) lang = 'hu';
            } else if (/^(?:ger|deu|de)\b/i.test(lang)) {
              name = 'German';
              if (!lang) lang = 'de';
            } else if (/^(?:spa|es)\b/i.test(lang)) {
              name = 'Spanish';
              if (!lang) lang = 'es';
            } else if (/^(?:fre|fra|fr)\b/i.test(lang)) {
              name = 'French';
              if (!lang) lang = 'fr';
            } else if (/^(?:ita|it)\b/i.test(lang)) {
              name = 'Italian';
              if (!lang) lang = 'it';
            } else if (/^(?:por|pob|pt)\b/i.test(lang)) {
              name = 'Portuguese';
              if (!lang) lang = 'pt';
            } else if (/^(?:rus|ru)\b/i.test(lang)) {
              name = 'Russian';
              if (!lang) lang = 'ru';
            } else if (/^(?:pol|pl)\b/i.test(lang)) {
              name = 'Polish';
              if (!lang) lang = 'pl';
            } else if (/^(?:tur|tr)\b/i.test(lang)) {
              name = 'Turkish';
              if (!lang) lang = 'tr';
            } else if (isAnime && aStreams.length === 2) {
              name = idx === 0 ? (isDub ? 'English (Dub)' : 'Japanese (Original)') : (isDub ? 'Japanese (Original)' : 'English (Dub)');
              if (!lang) lang = idx === 0 ? (isDub ? 'en' : 'ja') : (isDub ? 'ja' : 'en');
            } else if (isAnime && aStreams.length === 1) {
              if (/^(?:eng|en)\b/i.test(lang) || /english/i.test(name)) {
                name = 'English (Dub)';
                if (!lang) lang = 'en';
              } else {
                name = isDub ? 'English (Dub)' : 'Japanese (Original)';
                if (!lang) lang = isDub ? 'en' : 'ja';
              }
            } else {
              name = `Audio Track ${idx + 1}${lang ? ` [${lang.toUpperCase()}]` : ''}`;
            }
          }
          return {
            index: idx,
            streamIndex: s.index,
            codec: s.codec_name,
            codecLongName: s.codec_long_name || '',
            profile: s.profile || '',
            sampleRate: s.sample_rate ? Number(s.sample_rate) : null,
            channels: s.channels ? Number(s.channels) : null,
            channelLayout: s.channel_layout || '',
            bitRate: s.bit_rate ? Number(s.bit_rate) : null,
            name,
            lang
          };
        });
        const duration = Number(parsed.format?.duration) || 0;
        const rawChapters = Array.isArray(parsed.chapters) ? parsed.chapters : [];
        let chapters = rawChapters.map((c, idx) => ({
          index: idx,
          start: Math.max(0, Number(c.start_time) || (Number(c.start) / 1000) || 0),
          end: Math.max(0, Number(c.end_time) || (Number(c.end) / 1000) || 0),
          title: (c.tags && (c.tags.title || c.tags.TITLE || c.tags.Title)) || ''
        })).filter((c) => c.end > c.start);

        const subStreams = streams.filter((s) => s.codec_type === 'subtitle');
        const subtitleTracks = subStreams.map((s, idx) => classifySubtitleStream(s, idx));

        // If any subtitle track still has a generic name and unknown language, sample it to detect language
        for (const st of subtitleTracks) {
          if ((!st.name || st.name.startsWith('Subtitle Track')) && (!st.lang || st.lang === 'und')) {
            try {
              const sample = await extractEmbeddedSubtitleVtt(filePath, st.index);
              if (sample && sample.ok && sample.content) {
                const detected = detectSubtitleLanguage(sample.content);
                if (detected) {
                  st.name = st.isForced && !/\(\s*inserts?\s*\)|signs/i.test(detected.name)
                    ? `${detected.name} (Inserts)`
                    : detected.name;
                  st.lang = detected.lang;
                  if (!st.isForced && FORCED_SUB_REGEX.test(detected.name)) {
                    st.isForced = true;
                  }
                }
              }
            } catch (err) {
              logger.debug(`Subtitle language detection failed for track ${st.index}:`, err.message);
            }
          }
        }

        const embeddedShowInfo = extractEmbeddedShowInfo(parsed.format?.tags || {}, vStream?.tags || {});

        resolve({
          ok: true,
          formatName: parsed.format?.format_name || '',
          formatLongName: parsed.format?.format_long_name || '',
          size: Number(parsed.format?.size) || 0,
          bitRate: Number(parsed.format?.bit_rate) || 0,
          tags: parsed.format?.tags || {},
          embeddedShowInfo,
          duration,
          videoCodec: vStream?.codec_name || null,
          videoCodecLongName: vStream?.codec_long_name || null,
          videoProfile: vStream?.profile || null,
          videoPixFmt: vStream?.pix_fmt || null,
          videoFps: vStream?.r_frame_rate || vStream?.avg_frame_rate || null,
          videoBitRate: Number(vStream?.bit_rate) || 0,
          audioCodec: aStream?.codec_name || null,
          width: vStream?.width || 0,
          height: vStream?.height || 0,
          audioTracks,
          subtitleTracks,
          chapters
        });
      } catch (parseErr) {
        logger.warn(`ffprobe output JSON parse error:`, parseErr.message);
        resolve({ ok: false, duration: 0, videoCodec: null, audioCodec: null, chapters: [] });
      }
    });
    }).catch(() => {
      resolve({ ok: false, duration: 0, videoCodec: null, audioCodec: null, chapters: [] });
    });
  });
}

/**
 * Natural alphabetical + numeric sorting comparison
 */
function naturalCompare(a, b) {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

/**
 * Automatically locate matching subtitle file in directory
 * @param {string} mediaFilePath
 * @param {Array|null} directoryEntries
 * @returns {string|null}
 */
function findAutoSubtitle(mediaFilePath, directoryEntries = null) {
  try {
    const dir = path.dirname(mediaFilePath);
    const base = path.basename(mediaFilePath, path.extname(mediaFilePath));

    if (Array.isArray(directoryEntries)) {
      // A folder scan already has the listing: match against it instead of one
      // synchronous existsSync per subtitle extension per file (slow on network shares).
      const byLowerName = new Map();
      for (const f of directoryEntries) {
        const name = typeof f === 'string' ? f : f?.name;
        if (name) byLowerName.set(name.toLowerCase(), name);
      }
      for (const ext of SUB_EXTENSIONS) {
        const hit = byLowerName.get((base + ext).toLowerCase());
        if (hit) return path.join(dir, hit);
      }
    } else {
      for (const ext of SUB_EXTENSIONS) {
        const candidate = path.join(dir, base + ext);
        if (fs.existsSync(candidate)) {
          return candidate;
        }
      }
    }

    const entries = Array.isArray(directoryEntries) ? directoryEntries : fs.readdirSync(dir);
    const baseLower = base.toLowerCase() + '.';
    const match = entries.find((f) => {
      const name = typeof f === 'string' ? f : f?.name;
      if (!name) return false;
      const lower = name.toLowerCase();
      return (
        lower.startsWith(baseLower) &&
        SUB_EXTENSIONS.some((ext) => lower.endsWith(ext))
      );
    });

    if (match) {
      const matchName = typeof match === 'string' ? match : match.name;
      return path.join(dir, matchName);
    }
    return null;
  } catch (err) {
    logger.debug(`findAutoSubtitle error:`, err.message);
    return null;
  }
}

/**
 * Generate privileged media:// custom protocol URL
 * Uses canonical Chromium URL parser for zero-loss encoding of +, %, #, spaces
 * @param {string} filePath
 * @returns {string}
 */
function toMediaUrl(filePath) {
  if (!filePath) return '';
  const resolved = path.resolve(filePath);
  return pathToFileURL(resolved).href.replace(/^file:\/\//i, 'media://');
}

/** Strip Win32 namespace prefixes (\\?\C:\..., \\.\C:\...) so they cannot dodge the rules. */
function stripWin32NamespacePrefix(p) {
  return p.replace(/^[\\/]{2}[?.][\\/]/, '');
}

/**
 * The actual blocklist rules, applied to one spelling of a path.
 * @param {string} resolved absolute path
 * @param {string} raw the path as given (used for drive-root checks on non-Windows test hosts)
 */
function matchesSensitiveRules(resolved, raw) {
  const normalized = path.normalize(resolved).toLowerCase();
  const rawNormalized = String(raw || '').replace(/\//g, '\\').toLowerCase();

  // 1. Windows directory and System directories (C:\Windows, System32, SysWOW64, WinSxS)
  const winDir = (process.env.WINDIR || process.env.SystemRoot || 'C:\\Windows').toLowerCase();
  if (normalized === winDir || normalized.startsWith(winDir + path.sep)) {
    return true;
  }
  // A Windows folder at the root of any drive (other installs). Only at the root:
  // D:\Videos\Windows\clip.mp4 is an ordinary media folder.
  const driveRootWindows = /^[a-z]:\\windows(\\|$)/;
  if (driveRootWindows.test(normalized) || driveRootWindows.test(rawNormalized)) {
    return true;
  }

  // 2. Sensitive credential stores, SSH keys, cloud tokens and this app's own data
  const userProfile = (process.env.USERPROFILE || '').toLowerCase();
  const appData = (process.env.APPDATA || '').toLowerCase();
  const localAppData = (process.env.LOCALAPPDATA || '').toLowerCase();

  const sensitiveDirs = [
    userProfile ? path.join(userProfile, '.ssh').toLowerCase() : '',
    userProfile ? path.join(userProfile, '.aws').toLowerCase() : '',
    userProfile ? path.join(userProfile, '.gnupg').toLowerCase() : '',
    userProfile ? path.join(userProfile, '.azure').toLowerCase() : '',
    userProfile ? path.join(userProfile, '.docker').toLowerCase() : '',
    userProfile ? path.join(userProfile, '.kube').toLowerCase() : '',
    appData ? path.join(appData, 'microsoft', 'credentials').toLowerCase() : '',
    appData ? path.join(appData, 'microsoft', 'vault').toLowerCase() : '',
    appData ? path.join(appData, 'microsoft', 'protect').toLowerCase() : '',
    localAppData ? path.join(localAppData, 'microsoft', 'credentials').toLowerCase() : '',
    localAppData ? path.join(localAppData, 'microsoft', 'vault').toLowerCase() : '',
    // CopyCat's own userData (session, settings, logs)
    appData ? path.join(appData, 'copycat media player').toLowerCase() : '',
    appData ? path.join(appData, 'copycat-media-player').toLowerCase() : ''
  ].filter(Boolean);

  for (const sDir of sensitiveDirs) {
    if (normalized === sDir || normalized.startsWith(sDir + path.sep)) {
      return true;
    }
  }

  // 3. Pattern-based catch regardless of drive or user name
  if (
    /[\\/]\.(ssh|aws|gnupg|azure|docker|kube)([\\/]|$)/i.test(normalized) ||
    /[\\/]microsoft[\\/](credentials|vault|protect)([\\/]|$)/i.test(normalized) ||
    // Browser profiles: cookies, saved passwords, session tokens
    /[\\/](google[\\/]chrome|microsoft[\\/]edge|bravesoftware[\\/]brave-browser|vivaldi|chromium)[\\/]user data([\\/]|$)/i.test(normalized) ||
    /[\\/]opera software([\\/]|$)/i.test(normalized) ||
    /[\\/](mozilla[\\/]firefox|thunderbird)[\\/]profiles([\\/]|$)/i.test(normalized)
  ) {
    return true;
  }

  // 4. NTFS Alternate Data Streams (e.g. C:\Videos\movie.mp4:hidden.exe).
  //    Only meaningful on Windows; on other systems ':' is an ordinary file-name character.
  const withoutDrive = resolved.replace(/^[a-zA-Z]:/, '');
  if (process.platform === 'win32' && withoutDrive.includes(':')) {
    return true;
  }

  // 5. Windows Reserved Device Names (CON, PRN, AUX, NUL, COM1-9, LPT1-9)
  const baseName = path.basename(normalized);
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(baseName)) {
    return true;
  }

  return false;
}

/**
 * Check if a path points to or traverses into a sensitive system directory or credential store.
 * The rules are applied to the path as given and to its real location, so junctions,
 * symlinks and 8.3 short names (USERDA~1, "Lokale Einstellungen" -> AppData\Local) cannot
 * be used to reach a blocked folder.
 * @param {string} targetPath
 * @returns {boolean}
 */
function isSensitivePath(targetPath) {
  if (!targetPath || typeof targetPath !== 'string') return true;
  const raw = stripWin32NamespacePrefix(targetPath);
  const resolved = path.resolve(raw);
  if (matchesSensitiveRules(resolved, raw)) return true;

  let real = null;
  try {
    real = fs.realpathSync.native(resolved);
  } catch {
    real = null; // missing paths have nothing to read; the open will fail anyway
  }
  if (real && real.toLowerCase() !== resolved.toLowerCase() && matchesSensitiveRules(real, real)) {
    return true;
  }
  return false;
}

/**
 * Validates and decodes media:// URL or filesystem path.
 * Enforces extension allowlist (MEDIA_EXTENSIONS, SUB_EXTENSIONS) and blocks sensitive paths.
 * @param {string} urlOrPath
 * @returns {{ allowed: boolean, status: number, reason?: string, filePath?: string }}
 */
function validateMediaProtocolUrl(urlOrPath) {
  if (!urlOrPath || typeof urlOrPath !== 'string') {
    return { allowed: false, status: 400, reason: 'Invalid or empty URL/path' };
  }

  let rawPath = urlOrPath;
  if (/^media:\/\//i.test(urlOrPath)) {
    try {
      const parsed = new URL(urlOrPath);
      if (process.platform === 'win32' && /^[a-zA-Z]$/.test(parsed.host)) {
        rawPath = parsed.host.toUpperCase() + ':' + decodeURIComponent(parsed.pathname);
      } else {
        let p = decodeURIComponent(parsed.pathname);
        if (process.platform === 'win32' && /^\/[a-zA-Z]:/.test(p)) {
          p = p.slice(1);
        }
        rawPath = p;
      }
    } catch {
      return { allowed: false, status: 400, reason: 'Malformed media:// URL' };
    }
  }

  // Reject null bytes and newline control characters
  if (/[\0\r\n]/.test(rawPath)) {
    return { allowed: false, status: 403, reason: 'Control characters in path forbidden' };
  }

  const resolved = path.resolve(rawPath);
  const ext = path.extname(resolved).toLowerCase();

  // 1. Validate file extension against allowed media and subtitle formats
  const isAllowedExt = MEDIA_EXTENSIONS.has(ext) || SUB_EXTENSIONS.includes(ext);
  if (!isAllowedExt) {
    return {
      allowed: false,
      status: 403,
      reason: `Forbidden file type (${ext || 'no extension'}). Only media and subtitle files are allowed.`
    };
  }

  // 2. Validate path against sensitive directories and traversal
  if (isSensitivePath(resolved)) {
    return {
      allowed: false,
      status: 403,
      reason: 'Access to sensitive system or credential directory forbidden.'
    };
  }

  return { allowed: true, status: 200, filePath: resolved };
}

/**
 * Handle incoming Electron protocol request for the media:// custom scheme
 * @param {Object|string} request Electron Request or string URL
 * @param {Object} deps Dependency overrides for testing/DI
 * @returns {Promise<Response>}
 */
async function handleMediaProtocolRequest(request, deps = {}) {
  const _fs = deps.fs || fs;
  const _Readable = deps.Readable || Readable;
  const _logger = deps.logger || logger;
  const _validate = deps.validateMediaProtocolUrl || validateMediaProtocolUrl;
  const _parseByteRange = deps.parseByteRange || parseByteRange;

  try {
    const url = typeof request === 'string' ? request : (request?.url || '');
    const validation = _validate(url);
    if (!validation.allowed) {
      if (_logger && _logger.warn) {
        _logger.warn(`Blocked media protocol request: ${url} - ${validation.reason}`);
      }
      return new Response(validation.reason, { status: validation.status || 403 });
    }
    const filePath = validation.filePath;

    let stat;
    try {
      stat = await _fs.promises.stat(filePath);
    } catch {
      return new Response('Media file not found', { status: 404 });
    }
    if (!stat.isFile()) {
      return new Response('Target is not a regular file', { status: 400 });
    }

    const rangeHeader = request?.headers?.get ? request.headers.get('range') : (request?.headers?.range || null);
    const { isRange, start, end, chunkSize, total } = _parseByteRange(rangeHeader, stat.size);

    const ext = path.extname(filePath).toLowerCase();
    const mime = (ext === '.mp4' || ext === '.m4v') ? 'video/mp4' :
                 (ext === '.webm') ? 'video/webm' :
                 (ext === '.mkv') ? 'video/x-matroska' :
                 (ext === '.mov') ? 'video/quicktime' :
                 (ext === '.avi') ? 'video/x-msvideo' :
                 (ext === '.ts' || ext === '.m2ts') ? 'video/mp2t' :
                 (ext === '.mp3') ? 'audio/mpeg' :
                 (ext === '.wav') ? 'audio/wav' :
                 (ext === '.flac') ? 'audio/flac' :
                 (ext === '.ogg' || ext === '.ogv') ? 'audio/ogg' :
                 (ext === '.aac') ? 'audio/aac' :
                 (ext === '.opus') ? 'audio/opus' :
                 (ext === '.vtt') ? 'text/vtt; charset=utf-8' :
                 (ext === '.srt') ? 'text/plain; charset=utf-8' : 'application/octet-stream';

    const stream = _fs.createReadStream(filePath, { start, end, highWaterMark: 2 * 1024 * 1024 });
    const webStream = _Readable && _Readable.toWeb ? _Readable.toWeb(stream) : stream;

    if (isRange) {
      return new Response(webStream, {
        status: 206,
        headers: {
          'Content-Type': mime,
          'Accept-Ranges': 'bytes',
          'Content-Range': `bytes ${start}-${end}/${total}`,
          'Content-Length': String(chunkSize)
        }
      });
    }

    return new Response(webStream, {
      status: 200,
      headers: {
        'Content-Type': mime,
        'Accept-Ranges': 'bytes',
        'Content-Length': String(total)
      }
    });
  } catch (err) {
    if (_logger && _logger.warn) {
      _logger.warn('Media protocol error:', err.message);
    }
    return new Response('Media protocol error', { status: 500 });
  }
}

/**
 * Construct fully resolved media item descriptor
 * @param {string} filePath
 * @param {Array|null} directoryEntries
 * @returns {Object}
 */
function buildMediaItem(filePath, directoryEntries = null) {
  const resolved = path.resolve(filePath);
  const ext = path.extname(resolved).toLowerCase();
  const isAudio = AUDIO_EXTENSIONS.has(ext);
  const folderPath = path.dirname(resolved);
  const autoSubPath = findAutoSubtitle(resolved, directoryEntries);
  const needsStream = detectNeedsStream(resolved, ext);

  return {
    filePath: resolved,
    fileUrl: toMediaUrl(resolved),
    rawFileUrl: pathToFileURL(resolved).href,
    name: path.basename(resolved),
    title: path.basename(resolved, path.extname(resolved)),
    ext,
    isAudio,
    needsStream,
    folderPath,
    folderName: path.basename(folderPath) || folderPath,
    autoSubPath
  };
}

/**
 * Asynchronously build media item descriptor with non-blocking byte sniffing
 * @param {string} filePath
 * @param {Array|null} directoryEntries
 * @returns {Promise<Object>}
 */
async function buildMediaItemAsync(filePath, directoryEntries = null) {
  const resolved = path.resolve(filePath);
  const ext = path.extname(resolved).toLowerCase();
  const isAudio = AUDIO_EXTENSIONS.has(ext);
  const folderPath = path.dirname(resolved);
  const autoSubPath = findAutoSubtitle(resolved, directoryEntries);
  const needsStream = await detectNeedsStreamAsync(resolved, ext);

  return {
    filePath: resolved,
    fileUrl: toMediaUrl(resolved),
    rawFileUrl: pathToFileURL(resolved).href,
    name: path.basename(resolved),
    title: path.basename(resolved, path.extname(resolved)),
    ext,
    isAudio,
    needsStream,
    folderPath,
    folderName: path.basename(folderPath) || folderPath,
    autoSubPath
  };
}

/**
 * Scan directory recursively for media items and subdirectories
 * @param {string} folderPath
 * @returns {Object}
 */
function scanMediaFolder(folderPath) {
  try {
    const resolvedDir = path.resolve(folderPath);
    const entries = fs.readdirSync(resolvedDir, { withFileTypes: true });

    const subfolders = entries
      .filter((d) => d.isDirectory() && !d.name.startsWith('.') && !d.name.startsWith('$'))
      .map((d) => d.name)
      .sort(naturalCompare)
      .map((name) => ({
        name,
        folderPath: path.join(resolvedDir, name)
      }));

    const files = entries
      .filter((d) => d.isFile() && MEDIA_EXTENSIONS.has(path.extname(d.name).toLowerCase()))
      .map((d) => d.name)
      .sort(naturalCompare)
      .map((name) => buildMediaItem(path.join(resolvedDir, name), entries));

    const parentDir = path.dirname(resolvedDir);

    return {
      folderPath: resolvedDir,
      parentPath: parentDir !== resolvedDir ? parentDir : null,
      folderName: path.basename(resolvedDir) || resolvedDir,
      subfolders,
      items: files
    };
  } catch (err) {
    logger.warn(`Failed to scan media folder "${folderPath}":`, err.message);
    return {
      folderPath,
      parentPath: null,
      folderName: path.basename(folderPath || ''),
      subfolders: [],
      items: [],
      error: err.message
    };
  }
}

/**
 * Asynchronously scan directory for media items and subdirectories.
 * Uses non-blocking fs.promises.readdir and chunked asynchronous media item inspection
 * to completely eliminate Electron Main process UI freezing.
 * @param {string} folderPath
 * @returns {Promise<Object>}
 */
async function scanMediaFolderAsync(folderPath) {
  try {
    const resolvedDir = path.resolve(folderPath);
    const entries = await fs.promises.readdir(resolvedDir, { withFileTypes: true });

    const subfolders = entries
      .filter((d) => d.isDirectory() && !d.name.startsWith('.') && !d.name.startsWith('$'))
      .map((d) => d.name)
      .sort(naturalCompare)
      .map((name) => ({
        name,
        folderPath: path.join(resolvedDir, name)
      }));

    const fileEntries = entries
      .filter((d) => d.isFile() && MEDIA_EXTENSIONS.has(path.extname(d.name).toLowerCase()))
      .map((d) => d.name)
      .sort(naturalCompare);

    // Chunked batching (20 files at a time) to prevent file-descriptor exhaustion while remaining non-blocking
    const chunkSize = 20;
    const items = [];
    for (let i = 0; i < fileEntries.length; i += chunkSize) {
      const chunk = fileEntries.slice(i, i + chunkSize);
      const chunkItems = await Promise.all(
        chunk.map((name) => buildMediaItemAsync(path.join(resolvedDir, name), entries))
      );
      items.push(...chunkItems);
    }

    const parentDir = path.dirname(resolvedDir);

    return {
      folderPath: resolvedDir,
      parentPath: parentDir !== resolvedDir ? parentDir : null,
      folderName: path.basename(resolvedDir) || resolvedDir,
      subfolders,
      items
    };
  } catch (err) {
    logger.warn(`Failed to scan media folder async "${folderPath}":`, err.message);
    return {
      folderPath,
      parentPath: null,
      folderName: path.basename(folderPath || ''),
      subfolders: [],
      items: [],
      error: err.message
    };
  }
}

/**
 * Extract media item and sibling folder from command line arguments
 * @param {Array} argv
 * @returns {Object|null}
 */
function resolveCliMediaFile(argv) {
  if (!Array.isArray(argv)) return null;
  for (let i = 1; i < argv.length; i++) {
    const raw = argv[i];
    if (!raw || typeof raw !== 'string') continue;
    const clean = raw.replace(/^["']|["']$/g, '').trim();
    if (!clean || clean.startsWith('-') || clean === '.') continue;
    const resolved = path.resolve(clean);
    const ext = path.extname(clean).toLowerCase() || path.extname(resolved).toLowerCase();
    if (MEDIA_EXTENSIONS.has(ext) && (fs.existsSync(clean) || fs.existsSync(resolved))) {
      const canonicalPath = fs.existsSync(resolved) ? resolved : clean;
      const item = buildMediaItem(canonicalPath);
      const sibling = scanMediaFolder(item.folderPath);
      return { item, folder: sibling };
    }
  }
  return null;
}

async function pathExists(p) {
  try {
    await fs.promises.access(p, fs.constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Non-blocking variant of resolveCliMediaFile, used at startup and for second-instance opens
 * so double-clicking a file in a large (network) folder does not freeze the main process.
 * @param {Array} argv
 * @returns {Promise<Object|null>} { item, folder } or null
 */
async function resolveCliMediaFileAsync(argv) {
  if (!Array.isArray(argv)) return null;
  for (let i = 1; i < argv.length; i++) {
    const raw = argv[i];
    if (!raw || typeof raw !== 'string') continue;
    const clean = raw.replace(/^["']|["']$/g, '').trim();
    if (!clean || clean.startsWith('-') || clean === '.') continue;
    const resolved = path.resolve(clean);
    const ext = path.extname(clean).toLowerCase() || path.extname(resolved).toLowerCase();
    if (!MEDIA_EXTENSIONS.has(ext)) continue;
    const canonicalPath = (await pathExists(resolved)) ? resolved : ((await pathExists(clean)) ? clean : null);
    if (!canonicalPath) continue;
    const folder = await scanMediaFolderAsync(path.dirname(path.resolve(canonicalPath)));
    const wanted = path.resolve(canonicalPath).toLowerCase();
    const item = (folder.items || []).find((it) => it.filePath.toLowerCase() === wanted)
      || await buildMediaItemAsync(canonicalPath);
    return { item, folder };
  }
  return null;
}

/**
 * Extract embedded subtitle stream from a media file directly to WebVTT string
 * Includes safety timeout to prevent hanging the media probe chain on corrupt files.
 */
function extractEmbeddedSubtitleVtt(filePath, trackIndex = 0, timeoutMs = 8000) {
  return new Promise((resolve) => {
    if (!filePath || !hasFfmpeg()) {
      return resolve({ ok: false, content: null });
    }

    fs.promises.access(filePath, fs.constants.F_OK).then(() => {
      let finished = false;
      let proc = null;
      const timer = setTimeout(() => {
        if (!finished) {
          finished = true;
          terminateProcessTree(proc);
          logger.warn(`Embedded subtitle extraction timed out after ${timeoutMs}ms: ${filePath}`);
          resolve({ ok: false, content: null });
        }
      }, timeoutMs);
      if (typeof timer.unref === 'function') {
        timer.unref();
      }

      proc = trackProcess(spawn(FFMPEG_PATH, [
        '-nostdin',
        '-v', 'error',
        '-i', filePath,
        '-map', `0:s:${trackIndex}`,
        '-f', 'webvtt',
        '-'
      ], { windowsHide: true }));
      const getStderr = drainStderr(proc);

      let vtt = '';
      proc.stdout.setEncoding('utf8'); // keep multi-byte cue text intact across chunks
      proc.stdout.on('data', (d) => { vtt += d; });
      proc.on('close', (code) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        if (code === 0 && vtt.trim().length > 0) {
          resolve({ ok: true, content: vtt });
        } else {
          logger.warn(`Embedded subtitle extraction failed (code ${code}) for "${filePath}"${getStderr() ? `: ${getStderr()}` : ''}`);
          resolve({ ok: false, content: null });
        }
      });
      proc.on('error', (err) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        logger.debug('Embedded subtitle extraction error:', err.message);
        resolve({ ok: false, content: null });
      });
    }).catch(() => {
      resolve({ ok: false, content: null });
    });
  });
}

/**
 * Asynchronously query AniList and AniSkip in the background for anime episodes
 * without blocking local media probing or video startup.
 * @param {string} filePath
 * @param {number} duration
 * @returns {Promise<Array>}
 */
async function resolveAnimeChapters(filePath, duration = 0) {
  if (!filePath || typeof filePath !== 'string' || duration < 60) return [];
  try {
    const animeResolver = require('./anime-skip-resolver');
    const animeInfo = animeResolver.parseAnimeTitleAndEpisode(path.basename(filePath));
    if (!animeInfo) return [];
    const malId = await animeResolver.resolveMalId(animeInfo.title);
    if (!malId) return [];
    const skipData = await animeResolver.fetchAnimeSkipTimes(malId, animeInfo.episode, duration);
    if (skipData && (skipData.op || skipData.ed)) {
      const genChapters = animeResolver.buildContiguousChapters(skipData, duration);
      return genChapters.map((gc, i) => ({
        index: i,
        start: gc.start,
        end: gc.end,
        title: gc.title
      }));
    }
  } catch (err) {
    logger.debug('Background anime chapter resolution notice:', err.message);
  }
  return [];
}

module.exports = {
  MEDIA_EXTENSIONS,
  AUDIO_EXTENSIONS,
  SUB_EXTENSIONS,
  ISO_BMFF_ATOMS,
  FFMPEG_PATH,
  FFPROBE_PATH,
  hasFfmpeg,
  hasFfprobe,
  resolveMediaTool,
  parseByteRange,
  detectNeedsStream,
  detectNeedsStreamAsync,
  probeMediaFile,
  classifySubtitleStream,
  extractEmbeddedShowInfo,
  resolveAnimeChapters,
  detectSubtitleLanguage,
  naturalCompare,
  findAutoSubtitle,
  extractEmbeddedSubtitleVtt,
  terminateProcessTree,
  resolveCliMediaFileAsync,
  toMediaUrl,
  buildMediaItem,
  buildMediaItemAsync,
  scanMediaFolder,
  scanMediaFolderAsync,
  resolveCliMediaFile,
  isSensitivePath,
  validateMediaProtocolUrl,
  handleMediaProtocolRequest
};
