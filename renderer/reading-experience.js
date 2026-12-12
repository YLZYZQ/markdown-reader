'use strict';

// 阅读辅助：专注模式、打字机滚动、阅读进度、CJK 感知字数与阅读时长。
// 只消费编辑器的渲染结果，不改写 Markdown，也不向文档插入导航标记。
// 偏好通过主进程 preferences.json 持久化（与字号/字体同一事实源）。
window.ReadingExperience = (() => {
  const byId = (id) => document.getElementById(id);
  const language = () => (document.documentElement.lang === 'en-US' ? 'en-US' : 'zh-CN');
  const tr = (key, values) => window.AppI18n.t(language(), key, values);

  // 同步计算 FNV-1a 标识，避免在进度表中额外存储明文路径。此标识只用于索引。
  function positionId(filePath) {
    if (!filePath) return '';
    const normalized = filePath.replace(/\\/g, '/').toLowerCase();
    let hash = 0xcbf29ce484222325n;
    for (const byte of new TextEncoder().encode(normalized)) {
      hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
    }
    return hash.toString(16);
  }

  // 写入前重读列表以保留其他窗口的新记录。
  function createPositionHistory(editorElement, scrollContainers) {
    const storageKey = 'md-reader.reading-positions.v1';
    let key = '';
    let owner;
    let pendingRatio;
    let saveTimer;
    let restoreFrame;

    function read() {
      try {
        const records = JSON.parse(localStorage.getItem(storageKey));
        return Array.isArray(records) ? records.filter((item) =>
          typeof item?.id === 'string' && Number.isFinite(item.ratio) &&
          item.ratio >= 0 && item.ratio <= 1) : [];
      } catch (_) { return []; }
    }

    function flush() {
      clearTimeout(saveTimer);
      saveTimer = null;
      if (!key || pendingRatio == null) return;
      const records = read().filter((item) => item.id !== key);
      records.unshift({ id: key, ratio: pendingRatio });
      pendingRatio = null;
      try {
        localStorage.setItem(storageKey, JSON.stringify(records.slice(0, 30)));
      } catch (_) { /* 禁用本地存储时仍可正常阅读 */ }
    }

    function cancelRestore() {
      cancelAnimationFrame(restoreFrame);
      restoreFrame = null;
    }

    function rememberPath(filePath) {
      const next = positionId(filePath);
      if (owner === window.editor && next === key) return;
      cancelRestore();
      flush();
      key = next;
      owner = window.editor;
    }

    function restorePosition(filePath) {
      rememberPath(filePath);
      if (!key) return;
      cancelRestore();
      const ratio = read().find((item) => item.id === key)?.ratio || 0;
      if (!ratio) return;
      // 等视图完成布局。只要用户开始浏览，就不再用旧进度覆盖当前位置。
      const deadline = performance.now() + 500;
      const restore = () => {
        restoreFrame = null;
        if (owner !== window.editor) return;
        const scrollers = scrollContainers().filter((el) => el.scrollHeight > el.clientHeight + 4);
        if (scrollers.length) {
          for (const el of scrollers) el.scrollTop = ratio * (el.scrollHeight - el.clientHeight);
        } else if (performance.now() < deadline) {
          restoreFrame = requestAnimationFrame(restore);
        }
      };
      // 第一帧由编辑器把初始光标滚到视口内，第二帧再恢复阅读位置。
      restoreFrame = requestAnimationFrame(() => { restoreFrame = requestAnimationFrame(restore); });
    }

    for (const type of ['wheel', 'pointerdown', 'keydown']) {
      document.addEventListener(type, cancelRestore, { capture: true, passive: true });
    }
    editorElement.addEventListener('scroll', (event) => {
      const el = event.target;
      if (!key || owner !== window.editor || !el.isConnected || el.offsetParent === null ||
          !el.matches('.ProseMirror, .toastui-editor-md-preview, .toastui-editor-ww-container, .toastui-editor-md-container')) return;
      const extent = el.scrollHeight - el.clientHeight;
      if (extent <= 4 || restoreFrame != null) return;
      pendingRatio = Math.min(1, Math.max(0, el.scrollTop / extent));
      if (!saveTimer) saveTimer = setTimeout(flush, 250);
    }, true);
    window.addEventListener('pagehide', flush);
    // 清除最近文档时，各窗口一起取消待写任务，避免旧进度重新写回。
    function cancelPending() {
      cancelRestore();
      clearTimeout(saveTimer);
      saveTimer = null;
      pendingRatio = null;
    }
    window.addEventListener('storage', (event) => {
      if (event.key === storageKey && event.newValue === null) cancelPending();
    });
    function clearPositions() {
      cancelPending();
      try { localStorage.removeItem(storageKey); } catch (_) { /* 存储不可用 */ }
    }
    return { rememberPath, restorePosition, clearPositions };
  }

  // 查看器位于编辑器外部。Mermaid 也始终通过 img 显示，不把 SVG 插回活动文档。
  function attachImageViewer(editorElement) {
    const words = {
      'zh-CN': {
        title: '图片预览', close: '关闭预览 (Esc)', zoomIn: '放大 (+)', zoomOut: '缩小 (-)',
        fit: '适应窗口 (0)', error: '无法显示图片，请检查图片路径或文件。'
      },
      'en-US': {
        title: 'Image preview', close: 'Close preview (Esc)', zoomIn: 'Zoom in (+)', zoomOut: 'Zoom out (-)',
        fit: 'Fit to window (0)', error: 'Cannot display the image. Check its location or file.'
      }
    };
    const dialog = document.createElement('dialog');
    dialog.id = 'image-viewer';
    const bar = document.createElement('header');
    const title = document.createElement('strong');
    const stage = document.createElement('div');
    stage.className = 'image-stage';
    stage.tabIndex = 0;
    const failure = document.createElement('p');
    failure.setAttribute('role', 'alert');
    const image = new Image();
    image.draggable = false;
    image.referrerPolicy = 'no-referrer';
    let blobUrl;
    let zoom = 1;
    let ready = false;

    function button(text, action) {
      const el = document.createElement('button');
      el.type = 'button';
      el.textContent = text;
      el.addEventListener('click', action);
      return el;
    }
    const smaller = button('−', () => resize(zoom / 1.25));
    const fit = button('100%', () => resize(1, true));
    const larger = button('+', () => resize(zoom * 1.25));
    const close = button('×', () => dialog.close());
    bar.append(title, smaller, fit, larger, close);
    stage.append(image, failure);
    dialog.append(bar, stage);
    document.body.appendChild(dialog);

    function resize(value, center = false, point) {
      if (!ready || !dialog.open) return;
      const bounds = stage.getBoundingClientRect();
      const x = point ? point.clientX - bounds.left : bounds.width / 2;
      const y = point ? point.clientY - bounds.top : bounds.height / 2;
      const old = image.getBoundingClientRect();
      const fractionX = (bounds.left + x - old.left) / old.width;
      const fractionY = (bounds.top + y - old.top) / old.height;
      zoom = Math.min(8, Math.max(0.25, value));
      const scale = Math.min((bounds.width - 32) / image.naturalWidth, (bounds.height - 32) / image.naturalHeight);
      image.style.width = Math.max(1, image.naturalWidth * scale * zoom) + 'px';
      fit.textContent = Math.round(zoom * 100) + '%';
      smaller.disabled = zoom <= 0.25;
      larger.disabled = zoom >= 8;
      stage.scrollLeft = center ? 0 : fractionX * image.offsetWidth - x;
      stage.scrollTop = center ? 0 : fractionY * image.offsetHeight - y;
    }

    function updateLabels() {
      const labels = words[language()];
      dialog.setAttribute('aria-label', labels.title);
      title.textContent = image.alt || labels.title;
      failure.textContent = labels.error;
      for (const [el, label] of [[smaller, labels.zoomOut], [larger, labels.zoomIn], [fit, labels.fit], [close, labels.close]]) {
        el.title = label;
        el.setAttribute('aria-label', label);
      }
    }

    function failed() {
      if (!dialog.open) return;
      image.hidden = true;
      failure.hidden = false;
    }
    image.addEventListener('error', failed);
    image.addEventListener('load', () => {
      if (!dialog.open) return;
      if (!image.naturalWidth || !image.naturalHeight) { failed(); return; }
      ready = true;
      image.hidden = false;
      fit.disabled = false;
      resize(1, true);
    });
    function releaseImage() {
      ready = false;
      image.removeAttribute('src');
      if (blobUrl) URL.revokeObjectURL(blobUrl);
      blobUrl = null;
    }
    dialog.addEventListener('close', () => {
      if (!dialog.open) releaseImage();
    });
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog || event.target === stage) dialog.close();
    });
    dialog.addEventListener('keydown', (event) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Escape') dialog.close();
      else if (event.key === '+' || event.key === '=') resize(zoom * 1.25);
      else if (event.key === '-') resize(zoom / 1.25);
      else if (event.key === '0') resize(1, true);
      else return;
      event.preventDefault();
      event.stopPropagation();
    });
    stage.addEventListener('wheel', (event) => {
      if (!event.deltaY) return;
      event.preventDefault();
      resize(zoom * (event.deltaY < 0 ? 1.15 : 1 / 1.15), false, event);
    }, { passive: false });
    window.addEventListener('resize', () => resize(zoom));
    editorElement.addEventListener('dblclick', (event) => {
      if (dialog.open || !event.target.closest('.toastui-editor-contents')) return;
      const diagram = event.target.closest('.mermaid-wysiwyg-preview, .mermaid-diagram')?.querySelector('svg');
      const source = event.target.closest('img[src]:not(.ProseMirror-separator)');
      if (!diagram && !source) return;
      event.preventDefault();
      event.stopPropagation();
      releaseImage();
      image.hidden = failure.hidden = true;
      fit.textContent = '100%';
      smaller.disabled = fit.disabled = larger.disabled = true;
      image.alt = diagram ? tr('messages.mermaidDiagram') : source.alt;
      updateLabels();
      dialog.showModal();
      if (diagram) {
        const svg = new XMLSerializer().serializeToString(diagram);
        blobUrl = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
        image.src = blobUrl;
      } else if (!source.getAttribute('src') || (source.complete && !source.naturalWidth)) {
        failed();
      } else {
        image.src = source.currentSrc || source.src;
      }
    }, true);
    return {
      close() { if (dialog.open) dialog.close(); },
      refresh() { if (dialog.open) updateLabels(); }
    };
  }

  // 编辑器实例可能因文档替换而重建，一律通过 window.editor 动态取用。
  function create({
    onSetFontSize,      // (px:number) => void —— 接入 editorFontSize 偏好
    onSetLineWidth,     // (px:640|780|960) => void
    onSetTypewriter,    // (enabled:boolean) => void
    onSetTheme,         // ('system'|'light'|'dark') => void
    getFontSize,        // () => number 当前字号（用于同步下拉框）
    getTheme,           // () => 'system'|'light'|'dark'
  }) {
    const editorElement = byId('editor');
    const currentEditor = () => window.editor;
    const settings = byId('reading-settings');
    const settingsButton = byId('btn-reading-settings');
    const focusStyle = document.createElement('style');
    document.head.appendChild(focusStyle);
    let refreshTimer;
    let scrollFrame;
    let focusFrame;
    let focusMode = false;

    // ---------- 排版设置弹出层 ----------
    function syncSettingsControls() {
      const sizes = byId('font-size');
      const current = String(getFontSize());
      if (![...sizes.options].some((option) => option.value === current)) {
        const extra = document.createElement('option');
        extra.value = current;
        extra.textContent = `${current} px`;
        sizes.appendChild(extra);
      }
      sizes.value = current;
      byId('line-width').value = String(document.documentElement.style.getPropertyValue('--reading-width').replace(/px.*/, '').trim() || '780');
      byId('theme-select').value = getTheme();
      byId('typewriter-toggle').checked = document.body.classList.contains('typewriter-mode');
    }

    byId('font-size').addEventListener('change', () => onSetFontSize(Number(byId('font-size').value)));
    byId('line-width').addEventListener('change', () => onSetLineWidth(Number(byId('line-width').value)));
    byId('typewriter-toggle').addEventListener('change', () => onSetTypewriter(byId('typewriter-toggle').checked));
    byId('theme-select').addEventListener('change', () => onSetTheme(byId('theme-select').value));

    function closeSettings(restoreFocus = false) {
      settings.hidden = true;
      settingsButton.setAttribute('aria-expanded', 'false');
      if (restoreFocus) settingsButton.focus();
    }
    settingsButton.addEventListener('click', () => {
      if (settings.hidden) {
        syncSettingsControls();
        settings.hidden = false;
        settingsButton.setAttribute('aria-expanded', 'true');
        byId('font-size').focus();
      } else {
        closeSettings();
      }
    });
    document.addEventListener('pointerdown', (event) => {
      if (!settings.hidden && !settings.contains(event.target) && !settingsButton.contains(event.target)) closeSettings();
    });
    document.addEventListener('focusin', (event) => {
      if (!settings.hidden && !settings.contains(event.target) && !settingsButton.contains(event.target)) closeSettings();
    });

    // ---------- 滚动容器 ----------
    // 滚动可能发生在 ww 的 .ProseMirror、源码模式编辑器或预览列上；
    // 向上查找真正带滚动条的祖先，与 app.js 的查找滚动逻辑保持一致。
    function scrollContainers() {
      const roots = Array.from(editorElement.querySelectorAll('.ProseMirror, .toastui-editor-md-preview'))
        .filter((el) => el.offsetParent !== null);
      const scrollers = new Set();
      for (const root of roots) {
        let node = root;
        while (node && node !== document.body) {
          if (node.scrollHeight > node.clientHeight + 4 &&
              /(auto|scroll)/.test(getComputedStyle(node).overflowY)) {
            scrollers.add(node);
            break;
          }
          node = node.parentElement;
        }
        if (node === document.body || !node) scrollers.add(root);
      }
      return [...scrollers];
    }

    // ---------- 阅读进度 ----------
    function updatePosition() {
      const containers = scrollContainers();
      let progress = 100;
      for (const scroller of containers) {
        const extent = scroller.scrollHeight - scroller.clientHeight;
        const current = extent > 1 ? Math.round(scroller.scrollTop / extent * 100) : 100;
        progress = Math.min(progress, Math.max(0, current));
      }
      const el = byId('reading-progress');
      if (el) {
        el.textContent = `${Math.min(100, progress)}%`;
        el.title = tr('status.readingTitle');
      }
    }
    editorElement.addEventListener('scroll', () => {
      cancelAnimationFrame(scrollFrame);
      scrollFrame = requestAnimationFrame(updatePosition);
    }, true);
    window.addEventListener('resize', updatePosition);
    const positionHistory = createPositionHistory(editorElement, scrollContainers);
    const imageViewer = attachImageViewer(editorElement);

    // ---------- 专注模式 ----------
    function contentRoot() {
      return editorElement.querySelector(currentEditor().isMarkdownMode()
        ? '.toastui-editor-md-container .ProseMirror'
        : '.toastui-editor-ww-container .ProseMirror');
    }

    function toggleFocus(force) {
      focusMode = typeof force === 'boolean' ? force : !focusMode;
      if (!focusMode) { focusStyle.textContent = ''; delete editorElement.dataset.focusedBlock; }
      document.body.classList.toggle('focus-mode', focusMode);
      const sidebar = byId('file-sidebar');
      if (sidebar) sidebar.inert = focusMode || byId('workspace').classList.contains('sidebar-collapsed');
      const button = byId('btn-focus');
      if (button) {
        button.setAttribute('aria-pressed', String(focusMode));
        button.classList.toggle('active', focusMode);
        button.title = focusMode ? tr('toolbar.exitFocus') : tr('toolbar.focusTitle');
        button.setAttribute('aria-label', focusMode ? tr('toolbar.exitFocus') : tr('toolbar.focusAria'));
      }
      updateFocusedBlock(false);
      requestAnimationFrame(updatePosition);
    }
    byId('btn-focus')?.addEventListener('click', () => toggleFocus());
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229 ||
          event.defaultPrevented || event.target.closest?.('.toastui-editor-popup, dialog')) return;
      if (!settings.hidden) { closeSettings(true); event.preventDefault(); }
      else if (focusMode && byId('find-panel').hidden && !document.querySelector('.ctx-menu')) toggleFocus(false);
    });

    function updateFocusedBlock(center) {
      const root = contentRoot();
      if (!root) return;
      let node = window.getSelection()?.anchorNode;
      if (node?.nodeType === Node.TEXT_NODE) node = node.parentElement;
      if (!node || !root.contains(node)) return;
      while (node.parentElement && node.parentElement !== root) node = node.parentElement;
      if (node === root) return;
      // 不改 ProseMirror 子节点属性：其 DOMObserver 会回滚属性，甚至生成文档事务。
      if (focusMode) {
        const index = Array.from(root.children).indexOf(node) + 1;
        editorElement.dataset.focusedBlock = String(index);
        const modeClass = currentEditor().isMarkdownMode() ? 'md' : 'ww';
        const selector = `body.focus-mode #editor .toastui-editor-${modeClass}-container .ProseMirror > :not(:nth-child(${index}))`;
        const rule = `${selector} { opacity: 0.32; }`;
        if (focusStyle.textContent !== rule) focusStyle.textContent = rule;
      }
      if (center && document.body.classList.contains('typewriter-mode') && root.contains(document.activeElement)) {
        const selection = window.getSelection();
        const range = selection.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
        if (range) {
          range.collapse(false);
          const rect = range.getClientRects()[0] || node.getBoundingClientRect();
          const scroller = scrollContainers()[0];
          if (scroller) {
            const bounds = scroller.getBoundingClientRect();
            scroller.scrollTop += rect.top + rect.height / 2 - bounds.top - scroller.clientHeight / 2;
          }
        }
      }
    }
    document.addEventListener('selectionchange', () => {
      cancelAnimationFrame(focusFrame);
      focusFrame = requestAnimationFrame(() => updateFocusedBlock(true));
    });
    editorElement.addEventListener('keyup', () => updateFocusedBlock(true));

    // ---------- 字数统计与阅读时长（基于渲染正文） ----------
    function refresh() {
      imageViewer.refresh();
      const active = currentEditor();
      if (!active) return;
      // Count model text without serializing and reparsing the entire HTML,
      // including highlighter nodes and large Mermaid diagrams, on each edit.
      const doc = active.wwEditor.view.state.doc;
      const text = active.isMarkdownMode()
        ? editorElement.querySelector('.toastui-editor-md-preview .toastui-editor-contents')?.innerText || ''
        : doc.textBetween(0, doc.content.size, '\n');
      const characters = Array.from(text.replace(/\s/g, '')).length;
      const cjk = (text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu) || []).length;
      const words = (text.replace(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu, ' ')
        .match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) || []).length;
      byId('word-count').textContent = tr('status.characters', {
        count: characters.toLocaleString(language())
      });
      byId('word-count').title = tr('status.wordCountTitle', { cjk, words });
      byId('reading-time').textContent = tr('status.minutes', {
        count: characters ? Math.max(1, Math.ceil(cjk / 400 + words / 200)) : 0
      });
      byId('reading-time').title = tr('status.readingTimeEstimate');
      const focusButton = byId('btn-focus');
      if (focusButton) {
        focusButton.title = focusMode ? tr('toolbar.exitFocus') : tr('toolbar.focusTitle');
        focusButton.setAttribute('aria-label', focusMode ? tr('toolbar.exitFocus') : tr('toolbar.focusAria'));
      }
      updatePosition();
      updateFocusedBlock(false);
    }
    function scheduleRefresh() {
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(refresh, 180);
    }
    editorElement.addEventListener('load', updatePosition, true);

    refresh();
    return {
      toggleFocus,
      clearPositions: positionHistory.clearPositions,
      rememberPath: positionHistory.rememberPath,
      restorePosition(filePath) {
        imageViewer.close();
        positionHistory.restorePosition(filePath);
      },
      refresh: scheduleRefresh,
      refreshNow: refresh,
      syncSettingsControls,
    };
  }
  return { create };
})();
