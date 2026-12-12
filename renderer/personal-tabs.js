'use strict';

// Keep an independent editor, selection and undo stack for each live tab.
// Detached views don't participate in layout, search or keyboard shortcuts.
window.PersonalTabs = (() => {
  const bar = document.getElementById('tab-strip');
  const host = document.getElementById('editor');
  const key = 'md-reader.session.v1';
  let sequence = 0;
  const make = (path = null) => ({ id: ++sequence, path, dirty: false });
  let active = make();
  let tabs = [active];
  let dragged;
  let ready = false;
  let closing = false;
  let sessionOwner = false;
  let suppressSession = false;
  const text = (cn, en) => currentLanguage === 'en-US' ? en : cn;
  const same = (a, b) => a && b && comparablePath(a) === comparablePath(b);

  function render() {
    if (!ready) return;
    bar.hidden = tabs.length < 2;
    bar.replaceChildren();
    if (bar.hidden) return;
    bar.setAttribute('aria-label', text('打开的文档', 'Open documents'));
    for (const tab of tabs) {
      const row = document.createElement('div');
      row.className = 'paper-tab';
      row.classList.toggle('selected', tab === active);
      row.draggable = true;
      const name = document.createElement('button');
      name.className = 'tab-name';
      name.setAttribute('role', 'tab');
      name.setAttribute('aria-selected', String(tab === active));
      name.title = tab.path || tr('untitled');
      name.textContent = (tab.dirty ? '●  ' : '') + (tab.path ? baseName(tab.path) : tr('untitled'));
      name.onclick = () => void select(tab);
      const closeBtn = document.createElement('button');
      closeBtn.className = 'tab-close';
      closeBtn.textContent = '×';
      closeBtn.title = text('关闭', 'Close') + ' ' + name.title + ' (Ctrl+W)';
      closeBtn.setAttribute('aria-label', closeBtn.title);
      closeBtn.onclick = () => void close(tab);
      row.onauxclick = e => {
        if (e.button === 1) { e.preventDefault(); void close(tab); }
      };
      row.ondragstart = e => {
        dragged = tab;
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('application/x-reader-tab', String(tab.id));
      };
      row.ondragend = () => { dragged = null; };
      row.ondragover = e => { if (dragged) e.preventDefault(); };
      row.ondrop = e => {
        if (!dragged || dragged === tab || documentTransitionInFlight) return;
        e.preventDefault();
        const index = tabs.indexOf(tab);
        tabs.splice(tabs.indexOf(dragged), 1);
        tabs.splice(index, 0, dragged);
        dragged = null;
        render();
      };
      row.append(name, closeBtn);
      bar.append(row);
      if (tab === active) row.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }
  bar.addEventListener('wheel', e => {
    if (e.deltaY && bar.scrollWidth > bar.clientWidth) {
      bar.scrollLeft += e.deltaY;
      e.preventDefault();
    }
  }, { passive: false });

  function sync(force = false) {
    if (!ready || !editor) return;
    const changed = force || active.path !== currentFilePath;
    if (changed || active.dirty !== isDirty) {
      if (currentFilePath && active.path !== currentFilePath) suppressSession = false;
      active.path = currentFilePath;
      active.dirty = isDirty;
      render();
      if (changed) window.Library?.update(currentFilePath);
    }
  }

  function pause(next, removing) {
    clearTimeout(backupTimer);
    clearTimeout(autoSaveTimer);
    clearTimeout(outlineRefreshTimer);
    backupTimer = autoSaveTimer = outlineRefreshTimer = null;
    hideContextMenu();
    hideCodeCopyButton();
    editor.eventEmitter.emit('closePopup');
    if (!removing && isDirty) writeWorkingBackup();
    if (!removing) {
      const scroll = Array.from(host.querySelectorAll('.ProseMirror,.toastui-editor-md-preview,.toastui-editor-ww-container,.toastui-editor-md-container'),
        el => [el, el.scrollTop, el.scrollLeft]);
      active.state = {
        editor, surface: host.firstElementChild, currentBaseUrl, lastSavedContent, externalChange, conversionReview,
        mode: currentEditMode, locked: documentTools.readOnly, scroll,
        format: document.getElementById('document-format').textContent, root: fileTreeRootPath,
        outline: [...outlineCollapsedKeys], language: currentLanguage
      };
    } else {
      tabs.splice(tabs.indexOf(active), 1);
      disposeEditor(editor);
    }
    window.api.selectTab(next.id, removing);
    active = next;
    host.replaceChildren();
    editor = window.editor = null;
    isDirty = false;
    currentFilePath = null;
    fileTreeRequestId++;
    findPanelEl.hidden = true;
    CSS.highlights.delete('search-current');
    currentFindMatch = -1;
    lastFindSignature = '';
  }

  function resume(tab) {
    const state = tab.state;
    tab.state = null;
    currentFilePath = tab.path;
    setDocumentBase(state.currentBaseUrl);
    lastSavedContent = state.lastSavedContent;
    externalChange = state.externalChange;
    conversionReview = state.conversionReview;
    editor = window.editor = state.editor;
    host.append(state.surface);
    updateEditMode(state.mode);
    if (state.language !== currentLanguage) refreshEditorLanguage();
    applyTheme(currentTheme, followsSystemTheme);
    documentTools.updateReadOnly(editor, state.locked);
    documentTools.syncFormatText(state.format);
    documentTools.setWarning(externalChange, conversionReview);
    setDirty(tab.dirty);
    sync(true);
    outlineCollapsedKeys.clear();
    for (const item of state.outline) outlineCollapsedKeys.add(item);
    if (!outlinePanelEl.hidden) rebuildOutline();
    if (currentFilePath) void refreshFileTree(currentFilePath, state.root);
    else clearFileTree();
    readingTools?.rememberPath?.(currentFilePath);
    window.DocumentNavigation.record(currentFilePath);
    editor.focus();
    for (const [el, top, left] of state.scroll) {
      el.scrollTop = top;
      el.scrollLeft = left;
    }
    updateWordCount();
    updateCaretStatus();
    scheduleMermaidRender();
    window.EditingComfort?.refresh?.();
    setStatus(currentFilePath ? tr('status.opened', { name: baseName(currentFilePath) }) : tr('status.newBlank'));
    if (isDirty) scheduleSessionBackup();
  }

  async function leave() {
    if (isDirty && autoSaveEnabled && currentFilePath && !conversionReview && !externalChange && !editor.restoredVersion) {
      await saveFile(false, { silent: true, allowTransition: true });
    }
  }

  function loadResult(result, locked) {
    currentEditMode = 'wysiwyg';
    loadContent(result.filePath, result.content, result.baseUrl, result);
    documentTools.updateReadOnly(editor, locked);
    updateEditMode(currentEditMode);
    sync(true);
  }
  function reading(bySystem) {
    const pref = localStorage.getItem('md-reader.openMode');
    return pref === 'read' || (pref !== 'edit' && bySystem);
  }
  async function enter(tab, removing = false) {
    if (tab === active) return true;
    if (!tabs.includes(tab)) return false;
    let result;
    if (!tab.state && tab.path) {
      const before = removing && editor.sourceState.snapshot().text;
      result = await window.api.openPath(tab.path);
      if (removing && before !== editor.sourceState.snapshot().text) return false;
      if (result.error || result.canceled) {
        if (result.error) toast(result.error);
        return false;
      }
    }
    if (!removing && !closing) await leave();
    pause(tab, removing);
    if (tab.state) resume(tab);
    else if (result) loadResult(result, tab.locked ?? reading(true));
    else { resetBlank(); sync(true); }
    return true;
  }
  const select = tab => withDocumentTransition(() => enter(tab));
  const open = (path, bySystem = false) => withDocumentTransition(async () => {
    const existing = path && tabs.find(t => same(t.path, path));
    if (existing) return enter(existing);
    const result = await (path ? window.api.openPath(path) : window.api.openFile());
    if (!result || result.canceled) return false;
    if (result.error) { toast(tr('messages.openFailed', { error: result.error })); return false; }
    const previouslyOpen = tabs.find(t => same(t.path, result.filePath));
    if (previouslyOpen) return enter(previouslyOpen);
    if (currentFilePath || isDirty || tabs.length > 1) {
      await leave();
      const next = make(result.filePath);
      tabs.push(next);
      pause(next, false);
    }
    loadResult(result, reading(bySystem));
    return true;
  });
  const blank = () => withDocumentTransition(async () => {
    const next = make();
    tabs.push(next);
    return enter(next);
  });
  const close = (tab = active) => withDocumentTransition(async () => {
    if (!tabs.includes(tab)) return false;
    if (tab !== active && !tab.dirty) {
      if (tab.state) {
        disposeEditor(tab.state.editor);
        window.api.dropTab(tab.id);
      }
      tabs.splice(tabs.indexOf(tab), 1);
      render();
      return true;
    }
    if (!await enter(tab) || !await confirmBeforeReplace()) return false;
    if (tabs.length === 1) { resetBlank(); sync(true); return true; }
    const next = tabs[tabs.indexOf(tab) + 1] || tabs[tabs.indexOf(tab) - 1];
    // A failed or stale read of an adjacent session tab must leave this
    // buffer intact. The missing entry can be closed as an inactive tab.
    return enter(next, true);
  });
  async function closeWindow() {
    if (closing || documentTransitionInFlight) return;
    closing = true;
    try {
      await withDocumentTransition(async () => {
        const discarded = [];
        for (const tab of [active, ...tabs.filter(t => t !== active)]) {
          if (!tab.dirty) continue;
          if (!await enter(tab) || !await confirmBeforeReplace()) return false;
          if (isDirty) discarded.push(tab.id);
        }
        window.api.finishTabs(discarded);
        return true;
      });
    } finally { closing = false; }
  }
  function clear() {
    suppressSession = true;
    localStorage.removeItem(key);
  }
  function storeSession() {
    if (!ready || !sessionOwner || suppressSession || localStorage.getItem('md-reader.restore') === 'off') return;
    const files = tabs.filter(t => t.path).map(t => ({
      path: t.path, locked: t === active ? documentTools.readOnly : (t.state?.locked ?? t.locked)
    }));
    if (!files.length) { clear(); return; }
    localStorage.setItem(key, JSON.stringify({ files: files.slice(0, 40), current: active.path }));
  }
  async function restore() {
    sessionOwner = true;
    if (localStorage.getItem('md-reader.restore') === 'off') return;
    let data;
    try { data = JSON.parse(localStorage.getItem(key)); } catch (_) { return; }
    if (!Array.isArray(data?.files)) return;
    const saved = data.files.filter(t => typeof t?.path === 'string' && /\.(md|markdown|mdown|txt)$/i.test(t.path))
      .slice(0, 40).map(t => ({ ...make(t.path), locked: t.locked !== false }));
    const chosen = saved.find(t => same(t.path, data.current)) || saved[0];
    if (!chosen || currentFilePath || isDirty) return;
    await withDocumentTransition(async () => {
      const result = await window.api.openPath(chosen.path);
      if (currentFilePath || isDirty) return;
      tabs = saved;
      if (!result || result.canceled || result.error) {
        tabs = tabs.filter(t => t !== chosen);
        tabs.unshift(active);
        render();
        return;
      }
      active = chosen;
      active.id = 1;
      loadResult(result, chosen.locked);
    });
  }
  function setup() {
    ready = true;
    sync(true);
    window.addEventListener('pagehide', storeSession);
    document.addEventListener('keydown', e => {
      if (e.isComposing || e.keyCode === 229 || (!e.ctrlKey && !e.metaKey) ||
          e.altKey || document.querySelector('dialog[open]')) return;
      if (e.key === 'Tab' && tabs.length > 1) {
        void select(tabs[(tabs.indexOf(active) + tabs.length + (e.shiftKey ? -1 : 1)) % tabs.length]);
      } else if (e.code === 'KeyT' && !e.shiftKey) void blank();
      else if (e.code === 'KeyW' && !e.shiftKey) void close();
      else if (e.code === 'KeyP' && !e.shiftKey) window.Library?.quick();
      else if (e.code === 'Comma') window.PersonalUI.settings();
      else return;
      e.preventDefault();
      e.stopPropagation();
    }, true);
  }
  return { setup, sync, open, blank, close, closeWindow, restore, clear, reading, render,
    ownSession() { sessionOwner = true; },
    get id() { return active.id; } };
})();
