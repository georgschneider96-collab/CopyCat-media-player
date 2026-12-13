// src/renderer/drawer-queue.js
// Queue Drawer, History Drawer, Bookmarks & Drag-and-Drop Reordering for CopyCat Media Player
// Universal Module Definition: Runs in Browser / Electron Renderer and Node.js Test Runner

(() => {
  'use strict';

  // Shared helpers (src/renderer-helpers.js): loaded before this file in the renderer, required in Node tests.
  const SHARED = (typeof window !== 'undefined' && window.CopyCatHelpers)
    || (typeof require === 'function' ? require('./renderer-helpers') : {});

  function formatTime(sec) {
    return SHARED.formatTimeCompact(sec);
  }

  /**
   * Pure helper to format history item subtitle (time of day and duration)
   * @param {object} item
   * @param {Function} [formatTimeFn]
   * @returns {string}
   */
  function formatHistorySubtitle(item, formatTimeFn = formatTime) {
    if (!item || typeof item !== 'object') return 'Recent file';
    let subText = '';
    if (item.lastPlayedAt) {
      try {
        const d = new Date(item.lastPlayedAt);
        subText = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      } catch {}
    }
    if (typeof item.duration === 'number' && item.duration > 0) {
      subText += (subText ? ' • ' : '') + formatTimeFn(item.duration);
    }
    return subText || 'Recent file';
  }

  /**
   * Pure reordering function for queue items with active index tracking
   * @param {Array} queue
   * @param {number} fromIdx
   * @param {number} toIdx
   * @param {object} [tracking] { playbackSource, queueIndex, queuedNextIndex }
   * @returns {{ moved: boolean, queue: Array, queueIndex: number, queuedNextIndex: number }}
   */
  function reorderQueueItem(queue, fromIdx, toIdx, tracking = {}) {
    if (
      !Array.isArray(queue) ||
      fromIdx < 0 ||
      fromIdx >= queue.length ||
      toIdx < 0 ||
      toIdx >= queue.length ||
      fromIdx === toIdx
    ) {
      return {
        moved: false,
        queue: Array.isArray(queue) ? queue : [],
        queueIndex: tracking.queueIndex !== undefined ? tracking.queueIndex : -1,
        queuedNextIndex: tracking.queuedNextIndex !== undefined ? tracking.queuedNextIndex : -1
      };
    }

    const nextQueue = [...queue];
    const [movedItem] = nextQueue.splice(fromIdx, 1);
    nextQueue.splice(toIdx, 0, movedItem);

    let nextQueueIndex = tracking.queueIndex !== undefined ? tracking.queueIndex : -1;
    let nextQueuedNextIndex = tracking.queuedNextIndex !== undefined ? tracking.queuedNextIndex : -1;

    if (tracking.playbackSource === 'queue' && nextQueueIndex >= 0) {
      if (nextQueueIndex === fromIdx) {
        nextQueueIndex = toIdx;
      } else if (fromIdx < nextQueueIndex && toIdx >= nextQueueIndex) {
        nextQueueIndex--;
      } else if (fromIdx > nextQueueIndex && toIdx <= nextQueueIndex) {
        nextQueueIndex++;
      }
    }

    if (nextQueuedNextIndex >= 0) {
      if (fromIdx > nextQueuedNextIndex && toIdx <= nextQueuedNextIndex) {
        nextQueuedNextIndex = toIdx;
      } else if (fromIdx === nextQueuedNextIndex && toIdx < fromIdx) {
        nextQueuedNextIndex = toIdx;
      } else if (fromIdx < nextQueuedNextIndex && toIdx >= nextQueuedNextIndex) {
        nextQueuedNextIndex--;
      }
    }

    return {
      moved: true,
      queue: nextQueue,
      queueIndex: nextQueueIndex,
      queuedNextIndex: nextQueuedNextIndex
    };
  }

  /**
   * Calculates the target drop slot index from clientY and bounding rects
   * @param {number} clientY
   * @param {Array<{top: number, height: number, bottom: number}>} rowRects
   * @returns {number}
   */
  function calculateDragSlot(clientY, rowRects) {
    if (!Array.isArray(rowRects) || !rowRects.length) return 0;
    for (let i = 0; i < rowRects.length; i++) {
      const midY = rowRects[i].top + rowRects[i].height / 2;
      if (clientY < midY) {
        return i;
      }
    }
    return rowRects.length;
  }

  /**
   * Attaches pointer drag-and-drop reordering to a queue list row
   * @param {HTMLElement} row
   * @param {object} item
   * @param {number} fromIdx
   * @param {object} context
   */
  function attachQueueRowDrag(row, item, fromIdx, context = {}) {
    if (!row) return;

    row.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('.row-act-btn, .queue-watched-badge, button')) return;
      e.preventDefault();

      const startX = e.clientX;
      const startY = e.clientY;
      const initRect = row.getBoundingClientRect();
      const offsetY = startY - initRect.top;
      const rowWidth = initRect.width;

      let started = false;
      let currentSlot = fromIdx;
      let lastClientX = startX;
      let lastClientY = startY;
      let ghostEl = null;
      let dropLineEl = null;
      let scrollRaf = null;

      const elements = context.elements || (typeof el !== 'undefined' ? el : {});
      const st = context.state || (typeof state !== 'undefined' ? state : {});
      const drawerBody = elements.drawerBody;
      if (!drawerBody) return;

      function updateDropPosition() {
        if (!started || !dropLineEl || !ghostEl) return;

        const drawerRect = drawerBody.getBoundingClientRect();
        ghostEl.style.left = `${Math.round(drawerRect.left + 8)}px`;
        ghostEl.style.top = `${Math.round(lastClientY - offsetY)}px`;

        const rows = Array.from(drawerBody.querySelectorAll('.queue-row'));
        if (!rows.length) return;

        const rowRects = rows.map((r) => r.getBoundingClientRect());
        const slot = calculateDragSlot(lastClientY, rowRects);
        currentSlot = slot;

        let lineTop;
        if (slot === 0) {
          lineTop = rowRects[0].top - 1;
        } else if (slot >= rowRects.length) {
          lineTop = rowRects[rowRects.length - 1].bottom + 1;
        } else {
          const prevBottom = rowRects[slot - 1].bottom;
          const nextTop = rowRects[slot].top;
          lineTop = (prevBottom + nextTop) / 2;
        }

        const clampedTop = Math.max(drawerRect.top + 2, Math.min(drawerRect.bottom - 2, lineTop));
        dropLineEl.style.left = `${Math.round(drawerRect.left + 10)}px`;
        dropLineEl.style.width = `${Math.max(40, Math.round(drawerRect.width - 20))}px`;
        dropLineEl.style.top = `${Math.round(clampedTop)}px`;
        dropLineEl.style.opacity = (slot === fromIdx || slot === fromIdx + 1) ? '0.28' : '1';
      }

      function autoScrollTick() {
        if (!started) return;
        const drawerRect = drawerBody.getBoundingClientRect();
        const edgeZone = 38;
        let delta = 0;

        if (lastClientY < drawerRect.top + edgeZone) {
          delta = -Math.ceil(((drawerRect.top + edgeZone - lastClientY) / edgeZone) * 9);
        } else if (lastClientY > drawerRect.bottom - edgeZone) {
          delta = Math.ceil(((lastClientY - (drawerRect.bottom - edgeZone)) / edgeZone) * 9);
        }

        if (delta !== 0) {
          const prevScroll = drawerBody.scrollTop;
          drawerBody.scrollTop += delta;
          if (drawerBody.scrollTop !== prevScroll) {
            updateDropPosition();
          }
        }
        scrollRaf = requestAnimationFrame(autoScrollTick);
      }

      function onPointerMove(ev) {
        lastClientX = ev.clientX;
        lastClientY = ev.clientY;

        if (!started) {
          const queue = st.queue || [];
          if (queue.length <= 1) return;
          if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 5) return;

          started = true;
          st.draggingQueueItem = true;
          if (elements.app) elements.app.classList.add('queue-sorting');
          row.classList.add('is-dragging');
          if (context.syncSidebarAutoCollapse) context.syncSidebarAutoCollapse();

          ghostEl = document.createElement('div');
          ghostEl.className = 'queue-drag-ghost';
          ghostEl.style.width = `${Math.round(rowWidth)}px`;
          const badgeClone = document.createElement('div');
          badgeClone.className = 'lib-item-badge';
          badgeClone.style.borderColor = 'rgba(var(--accent-rgb), 0.5)';
          badgeClone.style.color = 'var(--accent)';
          badgeClone.textContent = String(fromIdx + 1);
          const titleClone = document.createElement('div');
          titleClone.className = 'queue-drag-ghost-name';
          titleClone.textContent = item.title || item.name;
          ghostEl.appendChild(badgeClone);
          ghostEl.appendChild(titleClone);
          document.body.appendChild(ghostEl);

          dropLineEl = document.createElement('div');
          dropLineEl.className = 'queue-drop-line';
          document.body.appendChild(dropLineEl);

          scrollRaf = requestAnimationFrame(autoScrollTick);
        }

        updateDropPosition();
      }

      function cleanup(commitDrop) {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerCancel);
        // Must match the capture flag used in addEventListener, or the listener is never removed.
        window.removeEventListener('keydown', onEscapeCancel, true);
        if (scrollRaf) cancelAnimationFrame(scrollRaf);

        if (ghostEl) ghostEl.remove();
        if (dropLineEl) dropLineEl.remove();
        row.classList.remove('is-dragging');
        if (elements.app) elements.app.classList.remove('queue-sorting');

        const wasStarted = started;
        started = false;
        st.draggingQueueItem = false;
        if (context.syncSidebarAutoCollapse) context.syncSidebarAutoCollapse();

        if (!wasStarted) {
          const playFn = context.onPlayQueueItem || context.loadQueueItemAtIndex;
          if (commitDrop && typeof playFn === 'function') {
            playFn(fromIdx, true);
          } else if (commitDrop && typeof loadQueueItemAtIndex === 'function') {
            loadQueueItemAtIndex(fromIdx, true);
          }
          return;
        }

        if (commitDrop) {
          const toIdx = currentSlot <= fromIdx ? currentSlot : currentSlot - 1;
          if (toIdx !== fromIdx) {
            if (context.onMoveQueueItem) {
              context.onMoveQueueItem(fromIdx, toIdx);
            } else if (typeof moveQueueItem === 'function') {
              moveQueueItem(fromIdx, toIdx);
            }
          }
        }
      }

      function onPointerUp() {
        cleanup(true);
      }

      function onPointerCancel() {
        cleanup(false);
      }

      function onEscapeCancel(ke) {
        if (ke.key === 'Escape' && started) {
          ke.stopPropagation();
          cleanup(false);
        }
      }

      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerCancel);
      window.addEventListener('keydown', onEscapeCancel, true);
    });
  }

  function syncHistoryBadge(elementsOrTabEl, stateOrHistory) {
    if (!elementsOrTabEl) return;
    const tabEl = elementsOrTabEl.tabDrawerHistory || elementsOrTabEl;
    const list = Array.isArray(stateOrHistory)
      ? stateOrHistory
      : (stateOrHistory && Array.isArray(stateOrHistory.history) ? stateOrHistory.history : []);
    const count = list.length;
    if (tabEl && typeof tabEl === 'object') {
      tabEl.textContent = `History (${count})`;
    }
  }

  /**
   * Main rendering router for the right drawer (Queue, Bookmarks, History tabs)
   * @param {object} context
   */
  function renderRightDrawer(context = {}) {
    const elements = context.elements || (typeof el !== 'undefined' ? el : {});
    const st = context.state || (typeof state !== 'undefined' ? state : {});
    const helpers = context.helpers || {};
    const scrollerFn = helpers.setupLibItemScroller
      || context.setupLibItemScroller
      || (typeof setupLibItemScroller === 'function' ? setupLibItemScroller : null)
      || (typeof window !== 'undefined' && window.CopyCatSidebarLibrary?.setupLibItemScroller);
    const timeFn = helpers.formatTime || context.formatTime || formatTime;
    const playQueueFn = context.onPlayQueueItem || context.loadQueueItemAtIndex;
    const toggleWatchedFn = context.onToggleWatched || context.toggleWatchedQueuePath;
    const removeQueueFn = context.onRemoveQueueItem || context.removeQueueItem;

    const queue = st.queue || [];
    const bookmarks = st.bookmarks || [];
    const history = st.history || [];

    if (elements.tabDrawerQueue) {
      elements.tabDrawerQueue.textContent = `Queue (${queue.length})`;
    }
    if (elements.tabDrawerBookmarks) {
      elements.tabDrawerBookmarks.textContent = `Bookmarks (${bookmarks.length})`;
    }
    syncHistoryBadge(elements, st);

    if (elements.tabDrawerQueue) {
      elements.tabDrawerQueue.classList.toggle('active', st.drawerTab === 'queue');
    }
    if (elements.tabDrawerBookmarks) {
      elements.tabDrawerBookmarks.classList.toggle('active', st.drawerTab === 'bookmarks');
    }
    if (elements.tabDrawerHistory) {
      elements.tabDrawerHistory.classList.toggle('active', st.drawerTab === 'history');
    }

    if (elements.rightDrawer && elements.rightDrawer.classList.contains('collapsed')) {
      st.rightDrawerDirty = true;
      return;
    }
    st.rightDrawerDirty = false;
    if (!elements.drawerBody) return;
    elements.drawerBody.innerHTML = '';

    if (st.drawerTab === 'queue') {
      if (!queue.length) {
        elements.drawerBody.innerHTML = `<div class="queue-empty-msg">Queue is empty.<br/>Drop files here, press <strong>+</strong> next to any file in a folder, or click "+ Add Files".</div>`;
        return;
      }
      const frag = document.createDocumentFragment();

      const armedIdx =
        st.playbackSource !== 'queue' &&
        st.queuedNextIndex >= 0 &&
        st.queuedNextIndex < queue.length
          ? st.queuedNextIndex
          : -1;

      const currentItem = context.getCurrentItem ? context.getCurrentItem() : (typeof getCurrentItem === 'function' ? getCurrentItem() : null);

      if (st.playbackSource !== 'queue' && currentItem) {
        const banner = document.createElement('div');
        banner.className = 'queue-mode-banner' + (armedIdx >= 0 ? ' armed' : '');
        const lbl = document.createElement('span');
        if (armedIdx >= 0) {
          lbl.textContent = `Up next: Queue #${armedIdx + 1}`;
        } else {
          lbl.textContent =
            st.playbackSource === 'folder' ? 'Playing from folder' : 'Playing single file';
        }
        const btnStartQ = document.createElement('button');
        btnStartQ.type = 'button';
        btnStartQ.className = 'lib-add-btn';
        btnStartQ.textContent = armedIdx >= 0 ? 'Play Now' : 'Play Queue';
        btnStartQ.title =
          armedIdx >= 0
            ? `Switch immediately to Queue #${armedIdx + 1}`
            : 'Switch playback to item #1 in Queue';
        btnStartQ.addEventListener('click', () => {
          if (typeof playQueueFn === 'function') {
            playQueueFn(armedIdx >= 0 ? armedIdx : 0, true);
          } else if (typeof loadQueueItemAtIndex === 'function') {
            loadQueueItemAtIndex(armedIdx >= 0 ? armedIdx : 0, true);
          }
        });
        banner.appendChild(lbl);
        banner.appendChild(btnStartQ);
        frag.appendChild(banner);
      }

      queue.forEach((item, idx) => {
        const isQueuePlaying = st.playbackSource === 'queue' && idx === st.queueIndex;
        const isUpNext = !isQueuePlaying && armedIdx === idx;
        const isWatched = Array.isArray(st.watchedQueuePaths) && st.watchedQueuePaths.includes(item.filePath);
        const row = document.createElement('div');
        row.className =
          'lib-item queue-row' +
          (isQueuePlaying ? ' playing' : '') +
          (isUpNext ? ' up-next' : '') +
          (isWatched ? ' watched' : '');
        row.title = `${item.name}\n(Click to play from Queue • Right-click to toggle watched • Drag to reorder)`;
        row.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          if (typeof toggleWatchedFn === 'function') {
            toggleWatchedFn(item.filePath);
          } else if (typeof toggleWatchedQueuePath === 'function') {
            toggleWatchedQueuePath(item.filePath);
          }
        });

        const grip = document.createElement('span');
        grip.className = 'queue-grip';
        grip.innerHTML = `<svg viewBox="0 0 10 16" width="10" height="14" fill="currentColor"><circle cx="3" cy="3" r="1.2"/><circle cx="7" cy="3" r="1.2"/><circle cx="3" cy="8" r="1.2"/><circle cx="7" cy="8" r="1.2"/><circle cx="3" cy="13" r="1.2"/><circle cx="7" cy="13" r="1.2"/></svg>`;

        const badge = document.createElement('div');
        badge.className = 'lib-item-badge';
        badge.textContent = String(idx + 1);

        const name = document.createElement('div');
        name.className = 'lib-item-name';
        if (scrollerFn) {
          scrollerFn(row, name, item.title || item.name);
        } else {
          name.textContent = item.title || item.name;
        }

        row.appendChild(grip);
        row.appendChild(badge);
        row.appendChild(name);

        if (isWatched) {
          const watchedBadge = document.createElement('button');
          watchedBadge.type = 'button';
          watchedBadge.className = 'queue-watched-badge';
          watchedBadge.innerHTML = '<span class="watched-check-icon">✓</span> Watched';
          watchedBadge.title = 'Watched in Queue (Click to mark unwatched)';
          watchedBadge.addEventListener('pointerdown', (e) => e.stopPropagation());
          watchedBadge.addEventListener('pointerup', (e) => e.stopPropagation());
          watchedBadge.addEventListener('click', (e) => {
            e.stopPropagation();
            if (typeof toggleWatchedFn === 'function') {
              toggleWatchedFn(item.filePath);
            } else if (typeof toggleWatchedQueuePath === 'function') {
              toggleWatchedQueuePath(item.filePath);
            }
          });
          row.appendChild(watchedBadge);
        } else {
          const ghostBadge = document.createElement('button');
          ghostBadge.type = 'button';
          ghostBadge.className = 'queue-watched-badge unwatched-ghost';
          ghostBadge.innerHTML = '<span class="watched-check-icon">+</span> Watched';
          ghostBadge.title = 'Click to mark as watched in Queue';
          ghostBadge.addEventListener('pointerdown', (e) => e.stopPropagation());
          ghostBadge.addEventListener('pointerup', (e) => e.stopPropagation());
          ghostBadge.addEventListener('click', (e) => {
            e.stopPropagation();
            if (typeof toggleWatchedFn === 'function') {
              toggleWatchedFn(item.filePath);
            } else if (typeof toggleWatchedQueuePath === 'function') {
              toggleWatchedQueuePath(item.filePath);
            }
          });
          row.appendChild(ghostBadge);
        }

        const actions = document.createElement('div');
        actions.className = 'row-actions';

        const btnRm = document.createElement('button');
        btnRm.type = 'button';
        btnRm.className = 'row-act-btn danger';
        btnRm.textContent = '×';
        btnRm.title = 'Remove from Queue';
        btnRm.addEventListener('pointerdown', (e) => e.stopPropagation());
        btnRm.addEventListener('pointerup', (e) => e.stopPropagation());
        btnRm.addEventListener('click', (e) => {
          e.stopPropagation();
          if (typeof removeQueueFn === 'function') {
            removeQueueFn(idx);
          } else if (typeof removeQueueItem === 'function') {
            removeQueueItem(idx);
          }
        });
        actions.appendChild(btnRm);

        row.appendChild(actions);
        attachQueueRowDrag(row, item, idx, context);
        frag.appendChild(row);
      });
      elements.drawerBody.appendChild(frag);
    } else if (st.drawerTab === 'bookmarks') {
      if (!bookmarks.length) {
        elements.drawerBody.innerHTML = `<div style="padding:24px 12px;text-align:center;color:var(--text-muted);font-size:12px;">Press <strong>Ctrl + B</strong> while watching to save timestamp bookmarks.</div>`;
        return;
      }
      const frag = document.createDocumentFragment();
      bookmarks.forEach((bm) => {
        const row = document.createElement('div');
        row.className = 'lib-item';

        const badge = document.createElement('div');
        badge.className = 'lib-item-badge';
        badge.style.width = '44px';
        badge.textContent = timeFn(bm.time);

        const name = document.createElement('div');
        name.className = 'lib-item-name';
        name.textContent = bm.title;

        row.appendChild(badge);
        row.appendChild(name);
        row.addEventListener('click', async () => {
          if (context.onSelectBookmark) {
            context.onSelectBookmark(bm);
          }
        });
        frag.appendChild(row);
      });
      elements.drawerBody.appendChild(frag);
    } else if (st.drawerTab === 'history') {
      if (!history.length) {
        elements.drawerBody.innerHTML = `<div style="padding:24px 12px;text-align:center;color:var(--text-muted);font-size:12px;">No recently played files yet.<br/>Play any video or audio to see it here.</div>`;
        return;
      }
      const frag = document.createDocumentFragment();
      history.forEach((h, idx) => {
        const row = document.createElement('div');
        row.className = 'history-row';
        row.title = `${h.title || h.name}\n${h.filePath}\nClick to play`;

        const info = document.createElement('div');
        info.className = 'history-info';

        const title = document.createElement('div');
        title.className = 'history-title';
        title.textContent = h.title || h.name;

        const sub = document.createElement('div');
        sub.className = 'history-sub';
        sub.textContent = formatHistorySubtitle(h, timeFn);

        info.appendChild(title);
        info.appendChild(sub);

        const actions = document.createElement('div');
        actions.className = 'row-actions';

        const btnRm = document.createElement('button');
        btnRm.type = 'button';
        btnRm.className = 'row-act-btn danger';
        btnRm.textContent = '×';
        btnRm.title = 'Remove from History';
        btnRm.addEventListener('click', (e) => {
          e.stopPropagation();
          if (context.onRemoveHistoryItem) {
            context.onRemoveHistoryItem(idx);
          }
        });
        actions.appendChild(btnRm);

        row.appendChild(info);
        row.appendChild(actions);

        row.addEventListener('click', async () => {
          if (context.onSelectHistoryItem) {
            context.onSelectHistoryItem(h);
          }
        });

        frag.appendChild(row);
      });
      elements.drawerBody.appendChild(frag);
    }
  }

  const CopyCatDrawerQueue = {
    formatTime,
    formatHistorySubtitle,
    reorderQueueItem,
    calculateDragSlot,
    attachQueueRowDrag,
    syncHistoryBadge,
    renderRightDrawer
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = CopyCatDrawerQueue;
  }
  if (typeof window !== 'undefined') {
    window.CopyCatDrawerQueue = CopyCatDrawerQueue;
  }
})();
