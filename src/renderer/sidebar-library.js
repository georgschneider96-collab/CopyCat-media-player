// src/renderer/sidebar-library.js
// Folder Library Sidebar, Shortcut Tabs, Scroller & Navigation for CopyCat Media Player
// Universal Module Definition: Runs in Browser / Electron Renderer and Node.js Test Runner

(() => {
  'use strict';

  // Shared helpers (src/renderer-helpers.js): loaded before this file in the renderer, required in Node tests.
  const SHARED = (typeof window !== 'undefined' && window.CopyCatHelpers)
    || (typeof require === 'function' ? require('./renderer-helpers') : {});

  function escapeHtml(str) {
    return SHARED.escapeHtml(str);
  }

  function pathsMatch(a, b) {
    if (!a || !b) return false;
    const normA = a.replace(/[\\/]+$/, '').toLowerCase().replace(/\\/g, '/');
    const normB = b.replace(/[\\/]+$/, '').toLowerCase().replace(/\\/g, '/');
    return normA === normB;
  }

  /**
   * Sets up smooth marquee scrolling on hover for items with long text
   * @param {HTMLElement} rowEl
   * @param {HTMLElement} nameEl
   * @param {string} textString
   * @param {Function} [escapeFn]
   */
  function setupLibItemScroller(rowEl, nameEl, textString, escapeFn = escapeHtml) {
    if (!rowEl || !nameEl) return;
    nameEl.innerHTML = `<span class="lib-item-name-text">${escapeFn(textString)}</span>`;
    rowEl.addEventListener('mouseenter', () => {
      const textEl = nameEl.querySelector('.lib-item-name-text');
      if (!textEl) return;
      const diff = textEl.scrollWidth - nameEl.clientWidth;
      if (diff > 4) {
        const dur = Math.max(2.6, Math.min(10, diff / 36));
        textEl.style.setProperty('--marquee-x', `-${diff + 6}px`);
        textEl.style.setProperty('--marquee-dur', `${dur}s`);
        rowEl.classList.add('is-scrolling');
      }
    });
    rowEl.addEventListener('mouseleave', () => {
      rowEl.classList.remove('is-scrolling');
    });
  }

  /**
   * Updates folder crumb and label text across UI headers
   * @param {object} folder
   * @param {object} elements
   */
  function updateFolderCrumb(folder, elements = {}) {
    if (!folder) return;
    const name = folder.folderName || folder.name || 'Folder';
    const path = folder.folderPath || folder.path || '';
    if (elements.folderCrumbText) elements.folderCrumbText.textContent = name;
    if (elements.btnFolderCrumb) {
      elements.btnFolderCrumb.title = path;
      if (elements.btnFolderCrumb.dataset) {
        elements.btnFolderCrumb.dataset.folderPath = path;
      }
    }
    if (elements.libFolderLabel) {
      elements.libFolderLabel.textContent = name;
      elements.libFolderLabel.title = path;
    }
  }

  /**
   * Renders quick shortcut pills in the sidebar header
   * @param {object} context
   */
  function renderSidebarShortcuts(context = {}) {
    const container = context.container || (typeof el !== 'undefined' ? el.libQuickTabs : null);
    if (!container) return;
    container.innerHTML = '';
    const list = context.shortcuts || (typeof state !== 'undefined' ? state.sidebarShortcuts : []) || [];
    const activePath = (context.activePath || (typeof state !== 'undefined' ? state.libraryFolder?.folderPath : '') || '').toLowerCase();

    list.forEach((sc, idx) => {
      const pill = document.createElement('div');
      const isMatch = activePath && sc.path && activePath === sc.path.toLowerCase();
      pill.className = 'lib-tab-pill' + (isMatch ? ' active' : '');
      pill.title = `${sc.path}\n(Click to open • Click × to remove)`;

      const lbl = document.createElement('span');
      lbl.className = 'lib-tab-pill-label';
      lbl.textContent = sc.label;

      const rm = document.createElement('span');
      rm.className = 'lib-tab-pill-remove';
      rm.textContent = '×';
      rm.title = `Remove "${sc.label}" shortcut`;
      rm.addEventListener('click', (e) => {
        e.stopPropagation();
        if (context.onRemove) {
          context.onRemove(sc, idx);
        } else if (typeof state !== 'undefined' && state.sidebarShortcuts) {
          state.sidebarShortcuts.splice(idx, 1);
          if (typeof savePreferences === 'function') savePreferences();
          renderSidebarShortcuts(context);
          if (typeof showToast === 'function') showToast(`Removed shortcut: ${sc.label}`);
        }
      });

      pill.appendChild(lbl);
      pill.appendChild(rm);
      pill.addEventListener('click', () => {
        if (context.onNavigate) {
          context.onNavigate(sc.path);
        } else if (typeof navigateLibraryToFolder === 'function') {
          navigateLibraryToFolder(sc.path, false, { scrollToTop: true });
        }
      });
      container.appendChild(pill);
    });
  }

  /**
   * Renders the folder library list items (parent, subfolders, media items, search results)
   * @param {object} options
   * @param {object} context
   */
  function renderLibraryList(options = {}, context = {}) {
    const elements = context.elements || (typeof el !== 'undefined' ? el : {});
    const st = context.state || (typeof state !== 'undefined' ? state : {});
    const helpers = context.helpers || {};
    const guardFn = helpers.shouldRenderLibraryList
      || (typeof shouldRenderLibraryList === 'function' ? shouldRenderLibraryList : ((collapsed, opts) => ({ shouldRender: !collapsed || opts?.force, markDirty: collapsed && !opts?.force })));
    const matchFn = helpers.pathsMatch || pathsMatch;
    const scrollerFn = helpers.setupLibItemScroller || setupLibItemScroller;
    const escapeFn = helpers.escapeHtml || escapeHtml;

    if (elements.libFolderHeader) {
      elements.libFolderHeader.style.display = st.libraryFolder ? 'flex' : 'none';
    }
    const isCollapsed = elements.librarySidebar ? elements.librarySidebar.classList.contains('collapsed') : false;
    const guard = guardFn(isCollapsed, options);
    if (!guard.shouldRender) {
      st.libraryDirty = guard.markDirty;
      return;
    }
    st.libraryDirty = false;
    if (!elements.libList) return;
    const previousScrollTop = elements.libList.scrollTop;
    elements.libList.innerHTML = '';
    const folderItems = st.libraryFolder?.items || [];
    const subfolders = st.libraryFolder?.subfolders || [];
    const parentPath = st.libraryFolder?.parentPath || null;
    const q = (st.libraryFilter || '').trim().toLowerCase();

    const filteredDirs = q
      ? subfolders.filter((d) => (d.name || '').toLowerCase().includes(q))
      : subfolders;
    const filteredFiles = q
      ? folderItems.filter((it) => (it.name || '').toLowerCase().includes(q))
      : folderItems;

    const frag = document.createDocumentFragment();

    let targetRowToScroll = null;
    const targetFolderToScroll = options.scrollToFolder || null;
    const targetFolderBaseName = targetFolderToScroll
      ? targetFolderToScroll.replace(/[\\/]+$/, '').split(/[\\/]/).pop()?.toLowerCase()
      : null;

    // Parent folder ".." row when browsing a folder
    if (st.libraryFolder && parentPath) {
      const upRow = document.createElement('div');
      upRow.className = 'lib-item lib-parent-row';
      upRow.title = `Parent folder: ${parentPath}`;
      const badge = document.createElement('div');
      badge.className = 'lib-item-badge';
      badge.innerHTML = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="17 11 12 6 7 11"/><line x1="12" y1="6" x2="12" y2="18"/></svg>`;
      const name = document.createElement('div');
      name.className = 'lib-item-name';
      name.style.display = 'flex';
      name.style.alignItems = 'center';
      name.style.gap = '6px';
      name.innerHTML = `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="color:var(--text-muted);flex-shrink:0;"><path d="M3 7C3 5.9 3.9 5 5 5H9.2L11.2 7H19C20.1 7 21 7.9 21 9V17C21 18.1 20.1 19 19 19H5C3.9 19 3 18.1 3 17V7Z"/></svg><span class="lib-parent-dots">..</span>`;
      upRow.appendChild(badge);
      upRow.appendChild(name);
      upRow.addEventListener('click', () => {
        const exitingFolderPath = st.libraryFolder?.folderPath || null;
        if (context.onNavigate) {
          context.onNavigate(parentPath, false, { scrollToFolder: exitingFolderPath });
        } else if (typeof navigateLibraryToFolder === 'function') {
          navigateLibraryToFolder(parentPath, false, { scrollToFolder: exitingFolderPath });
        }
      });
      frag.appendChild(upRow);
    }

    // Subfolder rows so you can step straight into nested directories
    filteredDirs.forEach((dir) => {
      const row = document.createElement('div');
      row.className = 'lib-item';
      row.title = dir.folderPath;

      if (targetFolderToScroll && !targetRowToScroll) {
        const isExactMatch = dir.folderPath && matchFn(dir.folderPath, targetFolderToScroll);
        const isNameMatch = dir.name && targetFolderBaseName && dir.name.toLowerCase() === targetFolderBaseName;
        if (isExactMatch || isNameMatch) {
          targetRowToScroll = row;
        }
      }

      const badge = document.createElement('div');
      badge.className = 'lib-item-badge';
      badge.style.color = 'var(--accent)';
      badge.innerHTML = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 7C3 5.9 3.9 5 5 5H9.2L11.2 7H19C20.1 7 21 7.9 21 9V17C21 18.1 20.1 19 19 19H5C3.9 19 3 18.1 3 17V7Z"/></svg>`;

      const name = document.createElement('div');
      name.className = 'lib-item-name';
      scrollerFn(row, name, dir.name, escapeFn);

      row.appendChild(badge);
      row.appendChild(name);
      row.addEventListener('click', () => {
        if (context.onNavigate) {
          context.onNavigate(dir.folderPath, false, { scrollToTop: true });
        } else if (typeof navigateLibraryToFolder === 'function') {
          navigateLibraryToFolder(dir.folderPath, false, { scrollToTop: true });
        }
      });
      frag.appendChild(row);
    });

    const currentItem = (context.getCurrentItem ? context.getCurrentItem() : (typeof getCurrentItem === 'function' ? getCurrentItem() : null));
    const currentPath = currentItem?.filePath;
    const queue = st.queue || [];
    const queuedPaths = new Set(queue.map((qItem) => qItem.filePath));

    filteredFiles.forEach((item) => {
      const isQueued = queuedPaths.has(item.filePath);
      const row = document.createElement('div');
      row.className = 'lib-item' + (item.filePath === currentPath ? ' playing' : '');
      row.title = `${item.name}\n(Click to play folder from here down • Click + or right-click to add to Queue)`;

      const badge = document.createElement('div');
      badge.className = 'lib-item-badge';
      badge.textContent = (item.ext || '').replace('.', '').slice(0, 4) || 'FILE';

      const name = document.createElement('div');
      name.className = 'lib-item-name';
      scrollerFn(row, name, item.title || item.name, escapeFn);

      const actions = document.createElement('div');
      actions.className = 'row-actions' + (isQueued ? ' has-queued' : '');
      const btnQueue = document.createElement('button');
      btnQueue.type = 'button';
      btnQueue.className = 'row-act-btn' + (isQueued ? ' is-queued' : '');
      btnQueue.textContent = '+';
      btnQueue.title = isQueued ? 'In Queue (click to add again)' : 'Add to Queue';
      btnQueue.addEventListener('click', (e) => {
        e.stopPropagation();
        if (context.onAddToQueue) {
          context.onAddToQueue([item], { playFirstIfIdle: true, toast: true });
        } else if (typeof appendItemsToQueue === 'function') {
          appendItemsToQueue([item], { playFirstIfIdle: true, toast: true });
        }
      });
      actions.appendChild(btnQueue);

      row.appendChild(badge);
      row.appendChild(name);
      row.appendChild(actions);

      row.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        if (context.onAddToQueue) {
          context.onAddToQueue([item], { playFirstIfIdle: true, toast: true });
        } else if (typeof appendItemsToQueue === 'function') {
          appendItemsToQueue([item], { playFirstIfIdle: true, toast: true });
        }
      });

      row.addEventListener('click', () => {
        const idx = folderItems.findIndex((x) => x.filePath === item.filePath);
        if (idx >= 0) {
          if (context.onPlayFolderItem) {
            context.onPlayFolderItem(idx, true, folderItems);
          } else if (typeof loadFolderItemAtIndex === 'function') {
            loadFolderItemAtIndex(idx, true, folderItems);
          }
        } else {
          if (context.onPlayMediaItem) {
            context.onPlayMediaItem(item, { autoPlay: true, source: 'single' });
          } else if (typeof loadMediaItem === 'function') {
            loadMediaItem(item, { autoPlay: true, source: 'single' });
          }
        }
      });

      frag.appendChild(row);
    });

    if (!filteredDirs.length && !filteredFiles.length) {
      const empty = document.createElement('div');
      empty.style.cssText = 'padding:22px 12px;text-align:center;color:var(--text-muted);font-size:12px;';
      if (q) {
        const msg = document.createElement('div');
        msg.textContent = `No matching media or subfolders for "${q}".`;
        const btnClear = document.createElement('button');
        btnClear.type = 'button';
        btnClear.className = 'lib-mini-link';
        btnClear.style.cssText = 'margin-top:8px;cursor:pointer;display:inline-block;';
        btnClear.textContent = 'Clear search';
        btnClear.addEventListener('click', () => {
          st.libraryFilter = '';
          if (elements.libSearchInput) elements.libSearchInput.value = '';
          if (elements.btnLibSearchClear) elements.btnLibSearchClear.style.display = 'none';
          renderLibraryList(options, context);
        });
        empty.appendChild(msg);
        empty.appendChild(btnClear);
      } else {
        empty.textContent = st.libraryFolder
          ? 'No media files or subfolders here.'
          : 'Select a shortcut above or click "+ Folder" to browse.';
      }
      frag.appendChild(empty);
    }

    elements.libList.appendChild(frag);

    if (targetRowToScroll) {
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
          try {
            targetRowToScroll.scrollIntoView({ block: 'center', behavior: 'auto' });
            targetRowToScroll.classList.add('nav-highlight');
            setTimeout(() => {
              targetRowToScroll?.classList.remove('nav-highlight');
            }, 1800);
          } catch {}
        });
      }
    } else if (options.scrollToTop) {
      elements.libList.scrollTop = 0;
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
          elements.libList.scrollTop = 0;
        });
      }
    } else if (options.preserveScroll !== false && previousScrollTop > 0) {
      elements.libList.scrollTop = previousScrollTop;
    }
  }

  const CopyCatSidebarLibrary = {
    escapeHtml,
    pathsMatch,
    setupLibItemScroller,
    updateFolderCrumb,
    renderSidebarShortcuts,
    renderLibraryList
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = CopyCatSidebarLibrary;
  }
  if (typeof window !== 'undefined') {
    window.CopyCatSidebarLibrary = CopyCatSidebarLibrary;
  }
})();
