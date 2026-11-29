// src/sidebar-details.js
// Video Details & Embedded Metadata Inspector Card Subsystem for CopyCat Media Player
// Universal Module Definition: Runs in Browser / Electron Renderer and Node.js Test Runner

(() => {
  'use strict';

  function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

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

  function formatTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '0:00';
    const s = Math.floor(sec);
    const m = Math.floor(s / 60);
    const h = Math.floor(m / 60);
    const remSec = s % 60;
    const remMin = m % 60;
    const secStr = remSec < 10 ? '0' + remSec : String(remSec);
    if (h > 0) {
      const minStr = remMin < 10 ? '0' + remMin : String(remMin);
      return `${h}:${minStr}:${secStr}`;
    }
    return `${remMin}:${secStr}`;
  }

  /**
   * Extracts embedded show / movie information and tags from ffprobe metadata
   * Retains full fallback chain for studio resolution and discriminates movies vs series episodes
   * @param {object} tags
   * @param {object} streamTags
   * @param {Function} [resolveStudioFn]
   * @returns {object|null}
   */
  function extractEmbeddedShowInfo(tags, streamTags, resolveStudioFn) {
    const t = { ...(streamTags || {}), ...(tags || {}) };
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

    const studioResolver = resolveStudioFn
      || (typeof resolveStudioTag === 'function' ? resolveStudioTag : null)
      || (typeof window !== 'undefined' && window.CopyCatRendererHelpers && window.CopyCatRendererHelpers.resolveStudioTag)
      || (typeof require === 'function' ? (() => { try { return require('./renderer-helpers').resolveStudioTag; } catch(e) { return null; } })() : null);

    const studio = (studioResolver ? studioResolver(t) : null)
      || getTag('studio', 'network', 'publisher', 'organization', 'copyright', 'artist', 'author');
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
    const isMovie = Boolean(!isSeries || (mediaType && mediaType.toLowerCase() === 'movie'));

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
   * Generates the complete HTML string for the Video Details inspector pane
   * @param {object|null} item Currently playing item
   * @param {object|null} probe Probed metadata
   * @param {object} [options]
   * @returns {string}
   */
  function generateVideoDetailsHtml(item, probe = {}, options = {}) {
    const esc = options.escapeHtml || escapeHtml;
    const timeFn = options.formatTime || formatTime;

    if (!item) {
      return `
        <div class="meta-empty">
          <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" style="color:var(--text-muted);opacity:0.65;">
            <rect x="2" y="2" width="20" height="20" rx="2.18" ry="2.18"></rect>
            <line x1="7" y1="2" x2="7" y2="22"></line>
            <line x1="17" y1="2" x2="17" y2="22"></line>
            <line x1="2" y1="12" x2="22" y2="12"></line>
            <line x1="2" y1="7" x2="7" y2="7"></line>
            <line x1="2" y1="17" x2="7" y2="17"></line>
            <line x1="17" y1="17" x2="22" y2="17"></line>
            <line x1="17" y1="7" x2="22" y2="7"></line>
          </svg>
          <div style="font-weight:600;color:var(--text-secondary);font-size:12px;">No Media Loaded</div>
          <div>Play or drop a media file to inspect embedded video, audio, and subtitle metadata.</div>
        </div>
      `;
    }

    const pr = probe || {};
    const filePath = item.filePath || '';
    const fileName = item.name || item.title || (filePath ? filePath.split(/[\\/]/).pop() : 'Stream Media');
    const fileSize = pr.size ? formatFileSize(pr.size) : (item.size ? formatFileSize(item.size) : '');
    const durationSec = pr.duration || item.duration || (options.getDuration ? options.getDuration() : 0);
    const durationFormatted = timeFn(durationSec);
    const formatName = (pr.formatLongName || pr.formatName || (item.isHls ? 'HLS Stream' : item.isNetworkStream ? 'Network Stream' : 'Media Container')).trim();
    const overallBitrate = formatBitrate(pr.bitRate);

    // Video stream details
    const vCodec = (pr.videoCodec || item.videoCodec || '').toUpperCase();
    const vProfile = pr.videoProfile || '';
    const width = pr.width || (options.videoEl ? options.videoEl.videoWidth : 0) || 0;
    const height = pr.height || (options.videoEl ? options.videoEl.videoHeight : 0) || 0;
    const resString = (width > 0 && height > 0) ? `${width} × ${height}` : '';
    const fpsVal = parseFpsValue(pr.videoFps);
    const pixFmt = pr.videoPixFmt || '';
    const videoBitrate = formatBitrate(pr.videoBitRate);

    // Audio tracks
    const audioTracks = pr.audioTracks || options.audioTracks || [];
    const activeAudioIdx = options.activeAudioIdx !== undefined ? options.activeAudioIdx : -1;

    // Subtitle tracks
    const subTracks = pr.subtitleTracks || options.subTracks || [];

    // Chapters
    const chapters = (options.chapters && options.chapters.length > 0) ? options.chapters : (pr.chapters || []);

    // Summary Badges
    let badgesHtml = '';
    if (height >= 2160) badgesHtml += '<span class="meta-badge">4K UHD</span>';
    else if (height >= 1440) badgesHtml += '<span class="meta-badge">1440p QHD</span>';
    else if (height >= 1080) badgesHtml += '<span class="meta-badge">1080p FHD</span>';
    else if (height >= 720) badgesHtml += '<span class="meta-badge">720p HD</span>';
    else if (height > 0) badgesHtml += `<span class="meta-badge">${height}p</span>`;

    if (vCodec) badgesHtml += `<span class="meta-badge">${esc(vCodec)}</span>`;
    if (fpsVal) badgesHtml += `<span class="meta-badge muted">${fpsVal} fps</span>`;
    if (audioTracks.length > 0) {
      badgesHtml += `<span class="meta-badge muted">${audioTracks.length} Audio${audioTracks.length > 1 ? 's' : ''}</span>`;
    }
    if (subTracks.length > 0) {
      badgesHtml += `<span class="meta-badge muted">${subTracks.length} Sub${subTracks.length > 1 ? 's' : ''}</span>`;
    }

    // Optional Embedded Metadata Card (Movie Details vs Series & Episode)
    const showInfo = pr.embeddedShowInfo || extractEmbeddedShowInfo(pr.tags, null, options.resolveStudioTag);
    let showCardHtml = '';
    if (showInfo && showInfo.hasEmbeddedShowTags) {
      const yearVal = showInfo.year || '-';
      const studioVal = showInfo.studio || '-';
      const genreVal = showInfo.genre || '-';
      const synopsisVal = showInfo.synopsis || '';

      if (showInfo.isMovie) {
        // MOVIE DETAILS CARD: Strict rule - No redundant Series, Season, or Episode tags
        const movieName = showInfo.movieTitle
          || (item.name || item.title || fileName).replace(/\.(mp4|mkv|webm|avi|ts|mov)$/i, '').replace(/\s*\([^)]*\)/g, '').trim();

        showCardHtml = `
          <!-- Movie Details Card (Second Block - Embedded Metadata) -->
          <div class="meta-card">
            <div class="meta-card-header">
              <span class="meta-card-title">Movie Details</span>
            </div>
            <div class="meta-table">
              <div class="meta-row">
                <span class="meta-key">Movie Name</span>
                <span class="meta-val" title="${esc(movieName)}">${esc(movieName)}</span>
              </div>
              <div class="meta-row">
                <span class="meta-key">Year</span>
                <span class="meta-val">${esc(yearVal)}</span>
              </div>
              <div class="meta-row">
                <span class="meta-key">Studio</span>
                <span class="meta-val" title="${esc(studioVal)}">${esc(studioVal)}</span>
              </div>
              <div class="meta-row">
                <span class="meta-key">Genre</span>
                <span class="meta-val" title="${esc(genreVal)}">${esc(genreVal)}</span>
              </div>
            </div>
            ${synopsisVal ? `
              <div class="meta-synopsis-box">
                <div class="meta-synopsis-label">Synopsis</div>
                <div class="meta-synopsis-text">${esc(synopsisVal)}</div>
              </div>
            ` : ''}
          </div>
        `;
      } else {
        // SERIES & EPISODE CARD
        const seriesVal = showInfo.series || '-';
        const seasonVal = showInfo.season ? (String(showInfo.season).toLowerCase().startsWith('season') ? showInfo.season : `Season ${showInfo.season}`) : '-';
        const episodeVal = showInfo.episode ? (String(showInfo.episode).toLowerCase().startsWith('episode') ? showInfo.episode : `Episode ${String(showInfo.episode).padStart(2, '0')}`) : '-';
        const epNameVal = showInfo.episodeTitle || '-';

        showCardHtml = `
          <!-- Series & Episode Card (Second Block - Embedded Metadata) -->
          <div class="meta-card">
            <div class="meta-card-header">
              <span class="meta-card-title">Series &amp; Episode</span>
            </div>
            <div class="meta-table">
              <div class="meta-row">
                <span class="meta-key">Series</span>
                <span class="meta-val" title="${esc(seriesVal)}">${esc(seriesVal)}</span>
              </div>
              <div class="meta-row">
                <span class="meta-key">Season</span>
                <span class="meta-val">${esc(seasonVal)}</span>
              </div>
              <div class="meta-row">
                <span class="meta-key">Episode</span>
                <span class="meta-val">${esc(episodeVal)}</span>
              </div>
              <div class="meta-row">
                <span class="meta-key">Episode Name</span>
                <span class="meta-val" title="${esc(epNameVal)}">${esc(epNameVal)}</span>
              </div>
              <div class="meta-row">
                <span class="meta-key">Year</span>
                <span class="meta-val">${esc(yearVal)}</span>
              </div>
              <div class="meta-row">
                <span class="meta-key">Studio</span>
                <span class="meta-val" title="${esc(studioVal)}">${esc(studioVal)}</span>
              </div>
              <div class="meta-row">
                <span class="meta-key">Genre</span>
                <span class="meta-val" title="${esc(genreVal)}">${esc(genreVal)}</span>
              </div>
            </div>
            ${synopsisVal ? `
              <div class="meta-synopsis-box">
                <div class="meta-synopsis-label">Synopsis</div>
                <div class="meta-synopsis-text">${esc(synopsisVal)}</div>
              </div>
            ` : ''}
          </div>
        `;
      }
    }

    return `
      <!-- Header Summary Card -->
      <div class="meta-card">
        <div style="font-weight:600;font-size:12px;color:var(--text-primary);line-height:1.35;word-break:break-word;">
          ${esc(fileName)}
        </div>
        <div class="meta-badges-row">
          ${badgesHtml}
        </div>
        ${filePath ? `
          <div class="meta-actions">
            <button class="meta-btn" id="btn-meta-copy-path" title="Copy absolute file path to clipboard">Copy Path</button>
            <button class="meta-btn" id="btn-meta-reveal" title="Show file in Windows Explorer">Reveal File</button>
          </div>
        ` : ''}
      </div>

      ${showCardHtml}

      <!-- Container & File Information Card -->
      <div class="meta-card">
        <div class="meta-card-header">
          <span class="meta-card-title">File &amp; Container</span>
        </div>
        <div class="meta-table">
          <div class="meta-row">
            <span class="meta-key">Container Format</span>
            <span class="meta-val" title="${esc(formatName)}">${esc(formatName || 'Unknown')}</span>
          </div>
          ${fileSize ? `
            <div class="meta-row">
              <span class="meta-key">File Size</span>
              <span class="meta-val">${esc(fileSize)}</span>
            </div>
          ` : ''}
          <div class="meta-row">
            <span class="meta-key">Duration</span>
            <span class="meta-val">${esc(durationFormatted)}</span>
          </div>
          ${overallBitrate ? `
            <div class="meta-row">
              <span class="meta-key">Overall Bitrate</span>
              <span class="meta-val">${esc(overallBitrate)}</span>
            </div>
          ` : ''}
          ${pr.tags && (pr.tags.encoder || pr.tags.ENCODER) ? `
            <div class="meta-row">
              <span class="meta-key">Encoder</span>
              <span class="meta-val" title="${esc(pr.tags.encoder || pr.tags.ENCODER)}">${esc(pr.tags.encoder || pr.tags.ENCODER)}</span>
            </div>
          ` : ''}
          ${pr.tags && (pr.tags.creation_time || pr.tags.CREATION_TIME) ? `
            <div class="meta-row">
              <span class="meta-key">Encoded Date</span>
              <span class="meta-val">${esc((pr.tags.creation_time || pr.tags.CREATION_TIME).split('T')[0])}</span>
            </div>
          ` : ''}
        </div>
      </div>

      <!-- Video Stream Card -->
      <div class="meta-card">
        <div class="meta-card-header">
          <span class="meta-card-title">Video Stream</span>
        </div>
        <div class="meta-table">
          <div class="meta-row">
            <span class="meta-key">Codec</span>
            <span class="meta-val">${esc(vCodec || 'Unknown')}${vProfile ? ` (${esc(vProfile)})` : ''}</span>
          </div>
          ${resString ? `
            <div class="meta-row">
              <span class="meta-key">Resolution</span>
              <span class="meta-val">${esc(resString)}</span>
            </div>
          ` : ''}
          ${fpsVal ? `
            <div class="meta-row">
              <span class="meta-key">Frame Rate</span>
              <span class="meta-val">${esc(fpsVal)} fps</span>
            </div>
          ` : ''}
          ${pixFmt ? `
            <div class="meta-row">
              <span class="meta-key">Pixel Format</span>
              <span class="meta-val">${esc(pixFmt)}</span>
            </div>
          ` : ''}
          ${videoBitrate ? `
            <div class="meta-row">
              <span class="meta-key">Video Bitrate</span>
              <span class="meta-val">${esc(videoBitrate)}</span>
            </div>
          ` : ''}
        </div>
      </div>

      <!-- Audio Streams Card -->
      <div class="meta-card">
        <div class="meta-card-header">
          <span class="meta-card-title">Audio Streams (${audioTracks.length})</span>
        </div>
        ${audioTracks.length === 0 ? `
          <div style="font-size:11px;color:var(--text-muted);padding:4px 0;">No audio streams detected</div>
        ` : audioTracks.map((t, idx) => {
          const isActive = idx === activeAudioIdx;
          const codecStr = (t.codec || t.codec_name || 'audio').toUpperCase();
          const channelStr = t.channels ? (t.channels === 6 ? '5.1' : t.channels === 2 ? 'Stereo' : `${t.channels} ch`) : (t.channelLayout || '');
          const sampleStr = t.sampleRate ? `${Math.round(t.sampleRate / 1000)} kHz` : '';
          const specs = [codecStr, channelStr, sampleStr].filter(Boolean).join(' • ');
          return `
            <div class="meta-track-item ${isActive ? 'active' : ''}">
              <div class="meta-track-header">
                <span style="color:${isActive ? 'var(--accent)' : 'var(--text-primary)'};">${esc(t.name || `Audio Track ${idx + 1}`)}</span>
                ${isActive ? '<span class="meta-badge" style="margin:0;font-size:9.5px;">Active</span>' : ''}
              </div>
              <div class="meta-track-specs">${esc(specs || 'Embedded audio stream')}</div>
            </div>
          `;
        }).join('')}
      </div>

      <!-- Subtitle Streams Card -->
      <div class="meta-card">
        <div class="meta-card-header">
          <span class="meta-card-title">Subtitle Streams (${subTracks.length})</span>
        </div>
        ${subTracks.length === 0 ? `
          <div style="font-size:11px;color:var(--text-muted);padding:4px 0;">No embedded subtitle tracks</div>
        ` : subTracks.map((st, idx) => {
          const codecStr = (st.codec || st.codec_name || 'Subtitles').toUpperCase();
          const forcedBadge = st.isForced ? '<span class="meta-badge" style="margin:0 0 0 4px;font-size:9.5px;">Forced/Signs</span>' : '';
          return `
            <div class="meta-track-item">
              <div class="meta-track-header">
                <span>${esc(st.name || `Track ${idx + 1}`)}</span>
                ${forcedBadge}
              </div>
              <div class="meta-track-specs">${esc(codecStr)}${st.lang ? ` • [${esc(st.lang.toUpperCase())}]` : ''}</div>
            </div>
          `;
        }).join('')}
      </div>

      <!-- Embedded Chapters Card -->
      ${chapters.length > 0 ? `
        <div class="meta-card">
          <div class="meta-card-header">
            <span class="meta-card-title">Chapters (${chapters.length})</span>
          </div>
          <div class="meta-table">
            ${chapters.map((c) => `
              <div class="meta-chapter-row" data-seek-time="${c.start}" title="Seek to ${esc(c.title || 'Chapter')} (${timeFn(c.start)})">
                <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-right:6px;">${esc(c.title || 'Chapter')}</span>
                <span class="meta-chapter-time">${timeFn(c.start)}</span>
              </div>
            `).join('')}
          </div>
        </div>
      ` : ''}
    `;
  }

  /**
   * Binds click and action listeners for the rendered Video Details cards
   * @param {HTMLElement} container
   * @param {object} callbacks
   * @param {string} [filePath]
   */
  function bindVideoDetailsActions(container, callbacks = {}, filePath = '') {
    if (!container) return;

    const btnCopy = container.querySelector('#btn-meta-copy-path');
    if (btnCopy && callbacks.onCopyPath) {
      btnCopy.addEventListener('click', () => callbacks.onCopyPath(filePath));
    }

    const btnReveal = container.querySelector('#btn-meta-reveal');
    if (btnReveal && callbacks.onRevealFile) {
      btnReveal.addEventListener('click', () => callbacks.onRevealFile(filePath));
    }

    container.querySelectorAll('.meta-chapter-row[data-seek-time]').forEach((row) => {
      row.addEventListener('click', () => {
        const t = parseFloat(row.dataset.seekTime);
        if (Number.isFinite(t) && callbacks.onSeekChapter) {
          callbacks.onSeekChapter(t);
        }
      });
    });
  }

  /**
   * Main entry point to render Video Details view into the sidebar
   * @param {object} context
   */
  function renderVideoDetailsView(context = {}) {
    const container = context.container || (typeof el !== 'undefined' ? el.metaDetailsBody : null);
    if (!container) return;

    const item = context.item !== undefined ? context.item : (typeof getCurrentItem === 'function' ? getCurrentItem() : null);
    const probe = context.probe !== undefined ? context.probe : (typeof state !== 'undefined' ? state.currentMediaProbe : {});
    const options = context.options || {};
    const callbacks = context.callbacks || {};

    const html = generateVideoDetailsHtml(item, probe, options);
    container.innerHTML = html;

    const filePath = item?.filePath || '';
    bindVideoDetailsActions(container, callbacks, filePath);
  }

  const CopyCatSidebarDetails = {
    escapeHtml,
    formatBitrate,
    formatFileSize,
    parseFpsValue,
    formatTime,
    extractEmbeddedShowInfo,
    generateVideoDetailsHtml,
    bindVideoDetailsActions,
    renderVideoDetailsView
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = CopyCatSidebarDetails;
  }
  if (typeof window !== 'undefined') {
    window.CopyCatSidebarDetails = CopyCatSidebarDetails;
  }
})();
