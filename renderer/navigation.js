'use strict';

// Window-local history contains only paths that were actually activated.
window.DocumentNavigation = (() => {
  const byId = (id) => document.getElementById(id);
  const dialog = byId('folder-search');
  const field = byId('folder-query');
  const info = byId('folder-info');
  const list = byId('folder-results');
  const trigger = byId('btn-search-folder');
  const words = (zh, en) => document.documentElement.lang === 'en-US' ? en : zh;
  const key = (path) => (path || '').replace(/\\/g, '/').toLowerCase();
  let actions;
  let generation = 0;
  let timer;
  const history = [];
  let position = -1;
  let destination = -1;

  function language() {
    const title = words('在文件夹中查找', 'Find in folder');
    byId('folder-title').textContent = title;
    trigger.title = title + ' (Ctrl+Shift+F)';
    trigger.setAttribute('aria-label', title);
    byId('folder-close').setAttribute('aria-label', words('关闭', 'Close'));
    field.placeholder = words('搜索当前文件夹及子目录中的文档', 'Search this folder and its subfolders');
    field.setAttribute('aria-label', field.placeholder);
  }

  function record(path) {
    if (dialog.open) dialog.close();
    if (!path || key(history[position]) === key(path)) return;
    if (destination >= 0 && key(history[destination]) === key(path)) {
      position = destination;
      return;
    }
    history.splice(position + 1);
    history.push(path);
    if (history.length > 60) history.shift();
    position = history.length - 1;
  }

  async function visit(path, hash = '', hit = null) {
    if (!path) return;
    if (key(actions.getPath()) !== key(path) && !(await actions.open(path))) return;
    if (!hit && !hash) return;
    // Let layout and position restoration finish before explicit navigation.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (key(actions.getPath()) !== key(path)) return;
      if (hash) actions.goToAnchor(hash);
      if (hit) actions.locate(hit.query, hit.line);
    }));
  }

  async function travel(direction) {
    const next = position + direction;
    if (!history[next] || destination !== -1) return;
    destination = next;
    try { await visit(history[next]); }
    finally { destination = -1; }
  }

  function queryFolder() {
    const token = ++generation;
    const query = field.value.trim();
    list.replaceChildren();
    clearTimeout(timer);
    if (!actions.getPath()) {
      info.textContent = words('请先打开或保存文档。', 'Open or save a document first.');
      return;
    }
    if (!query) {
      info.textContent = words('每份文档显示第一处匹配，按 Enter 打开第一项。', 'First match in each file. Enter opens the first result.');
      return;
    }
    info.textContent = words('正在查找…', 'Searching…');
    timer = setTimeout(async () => {
      try {
        const response = await window.api.searchDirectory(query);
        if (token !== generation || !dialog.open || response.canceled) return;
        if (response.error) { info.textContent = response.error; return; }
        const { hits, truncated } = response;
        info.textContent = words('匹配文档 ' + hits.length, 'Matching files · ' + hits.length) +
          (truncated ? words(' · 部分文件未搜索', ' · Some files skipped') : '');
        for (const hit of hits) {
          const button = document.createElement('button');
          const name = document.createElement('strong');
          name.textContent = hit.relativePath + '  ·  ' + hit.line;
          const snippet = document.createElement('span');
          snippet.textContent = hit.text;
          button.append(name, snippet);
          button.onclick = () => {
            dialog.close();
            void visit(hit.filePath, '', { query, line: hit.line });
          };
          list.append(button);
        }
      } catch (_) {
        if (token === generation) info.textContent = words('无法搜索此文件夹。', 'Unable to search this folder.');
      }
    }, 260);
  }

  function setup(callbacks) {
    actions = callbacks;
    trigger.onclick = () => {
      if (document.querySelector('dialog[open]')) return;
      dialog.showModal();
      field.focus();
      field.select();
      queryFolder();
    };
    dialog.addEventListener('close', () => {
      ++generation;
      clearTimeout(timer);
      list.replaceChildren();
      if (actions.getPath()) void window.api.searchDirectory('').catch(() => {});
    });
    field.addEventListener('input', (event) => {
      if (!event.isComposing) queryFolder();
    });
    field.addEventListener('keydown', (event) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Enter') list.firstElementChild?.click();
      if (event.key === 'ArrowDown') list.firstElementChild?.focus();
    });
    list.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown') event.target.nextElementSibling?.focus();
      else if (event.key === 'ArrowUp') (event.target.previousElementSibling || field).focus();
      else return;
      event.preventDefault();
    });
    document.addEventListener('keydown', (event) => {
      if (event.isComposing || event.keyCode === 229 || document.querySelector('dialog[open]')) return;
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.code === 'KeyF') trigger.click();
      else if (event.altKey && !event.shiftKey && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
        void travel(event.key === 'ArrowLeft' ? -1 : 1);
      } else return;
      event.preventDefault();
      event.stopPropagation();
    }, true);
  }
  function clear() {
    history.length = 0;
    position = destination = -1;
    field.value = '';
    dialog.close();
  }
  return { setup, language, record, visit, clear };
})();
