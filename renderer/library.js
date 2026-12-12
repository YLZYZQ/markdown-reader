'use strict';

// 窗口内的筛选、选中项与搜索请求互相独立。固定目录和收藏由主进程同步。
window.Library = (() => {
  const el = (id) => document.getElementById(id);
  const t = (zh, en) => document.documentElement.lang === 'en-US' ? en : zh;
  const name = (path) => path.split(/[\\/]/).pop() || path;
  const key = (path) => (path || '').replace(/\\/g, '/').toLowerCase();
  const dialog = document.createElement('dialog');
  dialog.id = 'library';
  dialog.setAttribute('aria-labelledby', 'library-title');
  // 静态结构。路径、文件内容与输入值都仅赋给文本节点。
  dialog.innerHTML = `
    <header>
      <h2 id="library-title"></h2>
      <button type="button" id="library-close">×</button>
    </header>
    <section id="library-browser">
      <aside>
        <div id="library-projects"></div>
        <button type="button" id="library-add"></button>
      </aside>
      <div id="library-main">
        <div class="library-toolbar">
          <input id="library-query" type="search" maxlength="256" autocomplete="off"
            autofocus role="combobox" aria-expanded="true" aria-controls="library-results" />
          <select id="library-field"><option value="name"></option><option value="text"></option></select>
        </div>
        <div class="library-tools">
          <button type="button" id="library-resume"></button>
          <select id="library-order"><option value="modified"></option><option value="name"></option></select>
        </div>
        <div id="library-results" role="listbox"></div>
      </div>
    </section>
    <footer>
      <span id="library-message" role="status"></span>
      <span id="library-hint"></span>
      <button type="button" id="library-expand"></button>
    </footer>`;
  document.body.appendChild(dialog);
  const field = el('library-query');
  const mode = el('library-field');
  const order = el('library-order');
  const message = el('library-message');
  const results = el('library-results');
  const resume = el('library-resume');
  let data = { projects: [], favorites: [] };
  let current = null;
  let quick = false;
  let scope = '';
  let files = [];
  let recent = [];
  let rows = [];
  let active = 0;
  let loading = false;
  let truncated = false;
  let request = 0;
  let timer;

  function button(label, title, click) {
    const node = document.createElement('button');
    node.type = 'button';
    node.textContent = label;
    node.title = title;
    node.onclick = click;
    return node;
  }

  function report(text) {
    if (dialog.open) message.textContent = text;
    else window.toast?.(text);
  }

  async function openFile(path, hit) {
    if (dialog.open) dialog.close();
    const opened = await window.PersonalTabs.open(path);
    if (opened && hit?.line) {
      await window.DocumentNavigation.visit(path, '', { line: hit.line, query: field.value.trim() });
    }
  }

  function pins() {
    const favorite = el('btn-favorite');
    if (favorite) {
      const enabled = data.favorites.some(path => key(current) === key(path));
      favorite.setAttribute('aria-pressed', String(enabled));
      const label = enabled ? t('取消收藏', 'Remove favorite') : t('收藏当前文档', 'Favorite this document');
      favorite.title = label + ' (Ctrl+D)';
      favorite.setAttribute('aria-label', label);
    }
    const list = el('library-pins');
    if (!list) return;
    list.hidden = !data.favorites.length || el('tab-outline')?.getAttribute('aria-selected') === 'true';
    list.replaceChildren();
    if (!data.favorites.length) return;
    const summary = document.createElement('summary');
    summary.textContent = t('收藏', 'Favorites') + ' · ' + data.favorites.length;
    const group = document.createElement('details');
    group.open = !sessionStorage.getItem('md-reader.hide-favorites');
    group.ontoggle = () => {
      if (!group.isConnected) return;
      if (group.open) sessionStorage.removeItem('md-reader.hide-favorites');
      else sessionStorage.setItem('md-reader.hide-favorites', '1');
    };
    group.append(summary);
    for (const path of data.favorites) {
      const row = document.createElement('div');
      const open = button(name(path), path, () => openFile(path));
      open.classList.toggle('is-current', key(path) === key(current));
      const remove = button('×', t('取消收藏', 'Remove favorite'), () => favoriteFile(path));
      remove.setAttribute('aria-label', remove.title + ' · ' + name(path));
      row.append(open, remove);
      group.append(row);
    }
    list.append(group);
  }

  function projects() {
    const list = el('library-projects');
    list.replaceChildren();
    function add(label, id, title) {
      const choose = button(label, title || label, () => {
        scope = id;
        if (scope === '*') mode.value = 'name';
        projects();
        load();
        field.focus();
      });
      choose.setAttribute('aria-pressed', String(scope === id));
      const row = document.createElement('div');
      row.append(choose);
      if (title) {
        const remove = button('×', t('从资料库移除，不删除文件', 'Unpin without deleting files'), async () => {
          const result = await window.api.libraryUnpin(id);
          if (result.error) report(result.error);
        });
        remove.setAttribute('aria-label', remove.title + ' · ' + label);
        row.append(remove);
      }
      list.append(row);
    }
    add(t('全部项目', 'All projects'), '');
    add(t('收藏', 'Favorites'), '*');
    for (const project of data.projects) add(name(project.root), project.root, project.root);
    const last = data.projects.find(p => p.root === scope)?.last;
    resume.hidden = !last;
    resume.textContent = last ? t('继续阅读 · ', 'Resume · ') + name(last) : '';
    resume.title = last || '';
    resume.onclick = () => last && openFile(last);
    mode.disabled = scope === '*';
  }

  function language() {
    const title = quick ? t('快速打开', 'Quick open') : t('资料库', 'Library');
    el('library-title').textContent = title;
    el('library-close').setAttribute('aria-label', t('关闭', 'Close'));
    el('library-add').textContent = t('＋ 添加项目', '+ Add folder');
    el('library-expand').textContent = t('资料库', 'Library');
    el('library-hint').textContent = t('↑↓ 选择 · Enter 打开 · Esc 关闭', '↑↓ Select · Enter Open · Esc Close');
    mode.options[0].textContent = t('文件名', 'Name');
    mode.options[1].textContent = t('正文', 'Content');
    order.options[0].textContent = t('最近修改', 'Last modified');
    order.options[1].textContent = t('按名称', 'Name');
    order.setAttribute('aria-label', t('排序', 'Sort by'));
    mode.setAttribute('aria-label', t('搜索范围', 'Search in'));
    field.placeholder = mode.value === 'text' ? t('输入正文关键词', 'Search document text') :
      t('输入文件名或部分路径', 'Type a file name or part of a path');
    field.setAttribute('aria-label', field.placeholder);
    pins();
    if (dialog.open) { projects(); render(); }
  }

  // 完整文件名优先于包含匹配，再允许按字符先后顺序模糊匹配。
  function score(path, query) {
    if (!query) return 0;
    const file = name(path).toLowerCase();
    if (file === query || file.replace(/\.[^.]+$/, '') === query) return 0;
    if (file.startsWith(query)) return 1;
    if (file.includes(query)) return 2;
    const full = key(path);
    if (full.includes(query)) return 3;
    let offset = 0;
    for (const character of query) {
      const index = file.indexOf(character, offset);
      if (index < 0) return -1;
      offset = index + character.length;
    }
    return 4;
  }

  function select(index) {
    if (!rows.length) return;
    results.children[active]?.setAttribute('aria-selected', 'false');
    active = (index + rows.length) % rows.length;
    const row = results.children[active];
    row.setAttribute('aria-selected', 'true');
    row.scrollIntoView({ block: 'nearest' });
    field.setAttribute('aria-activedescendant', row.id);
  }

  function render() {
    if (!dialog.open) return;
    const query = mode.value === 'text' ? '' : key(field.value.trim());
    const list = new Map(files.map(file => [key(file.path), file]));
    if (quick) {
      for (const file of recent) if (!list.has(key(file.path))) list.set(key(file.path), file);
    }
    if (quick || scope === '*') {
      for (const path of data.favorites) if (!list.has(key(path))) list.set(key(path), { path });
    }
    const favorites = new Set(data.favorites.map(key));
    const priority = new Map(recent.map((file, i) => [key(file.path), i]));
    rows = [...list.values()].filter(file => scope !== '*' || favorites.has(key(file.path)))
      .map(file => ({ ...file, score: score(file.path, query), favorite: favorites.has(key(file.path)) }))
      .filter(row => row.score >= 0);
    const byName = (a, b) => name(a.path).localeCompare(name(b.path), 'zh-CN', { numeric: true });
    rows.sort((a, b) => {
      if (a.score !== b.score) return a.score - b.score;
      if (quick) {
        const rank = file => key(file.path) === key(current) ? 999 : priority.get(key(file.path)) ?? (file.favorite ? 20 : 30);
        const delta = rank(a) - rank(b);
        if (delta) return delta;
      }
      if (order.value === 'name') return byName(a, b);
      return (b.modified || 0) - (a.modified || 0) || byName(a, b);
    });
    const total = rows.length;
    rows = rows.slice(0, 200);
    const dates = new Intl.DateTimeFormat(document.documentElement.lang, { month: 'short', day: 'numeric' });
    const fragment = document.createDocumentFragment();
    rows.forEach((file, index) => {
      const node = button('', file.path, () => openFile(file.path, file));
      node.id = 'library-item-' + index;
      node.tabIndex = -1;
      node.setAttribute('role', 'option');
      node.setAttribute('aria-selected', 'false');
      const title = document.createElement('strong');
      title.textContent = (file.favorite ? '★  ' : '') + name(file.path);
      const subtitle = document.createElement('small');
      const relative = file.root ? name(file.root) + file.path.slice(file.root.length) : file.path;
      subtitle.textContent = file.snippet ? relative + ' · ' + file.line + '  ' + file.snippet : relative;
      const date = document.createElement('time');
      date.textContent = file.modified ? dates.format(file.modified) : '';
      node.append(title, subtitle, date);
      fragment.append(node);
    });
    results.replaceChildren(fragment);
    field.removeAttribute('aria-activedescendant');
    if (rows.length) select(0);
    else {
      const empty = document.createElement('p');
      empty.textContent = loading ? t('正在查找…', 'Searching…') : scope === '*' && !data.favorites.length
        ? t('按 Ctrl+D 收藏当前文档', 'Press Ctrl+D to favorite the current document')
        : !data.projects.length && !query ? t('添加项目，或拖入一个文件夹', 'Add a project or drop a folder here')
        : t('没有匹配的文档', 'No matching files');
      results.append(empty);
    }
    message.textContent = loading ? t('正在查找…', 'Searching…') :
      total + t(' 份文档', ' files') + (truncated || total > rows.length ? t(' · 仅显示部分结果', ' · Partial results') : '');
  }

  function load(delay = 0) {
    const token = ++request;
    clearTimeout(timer);
    files = [];
    truncated = false;
    loading = true;
    render();
    timer = setTimeout(async () => {
      try {
        const text = mode.value === 'text' ? field.value.trim() : '';
        const result = await window.api.libraryScan({ root: scope === '*' ? '' : scope, text, quick });
        if (token !== request || !dialog.open) return;
        files = result.files || [];
        truncated = Boolean(result.truncated);
        loading = false;
        render();
        if (result.error) report(result.error);
      } catch (_) {
        if (token !== request || !dialog.open) return;
        loading = false;
        render();
        report(t('暂时无法搜索。', 'Search is unavailable.'));
      }
    }, delay);
  }

  function show(fast, root = '') {
    if (!dialog.open && document.querySelector('dialog[open]')) return;
    quick = fast;
    scope = root;
    field.value = '';
    mode.value = 'name';
    order.value = 'modified';
    recent = [];
    dialog.classList.toggle('is-quick', fast);
    if (!dialog.open) dialog.showModal();
    language();
    field.focus();
    load();
    if (quick) window.api.getRecentDocuments().then(items => {
      if (!dialog.open || !quick) return;
      recent = items;
      render();
    }).catch(() => {});
  }

  async function add(result) {
    if (result.notDirectory) return false;
    if (result.canceled) return true;
    if (result.error) report(result.error);
    else {
      data = result;
      show(false, result.root);
    }
    return true;
  }

  async function favoriteFile(path) {
    if (!path) { report(t('请先打开或保存文档。', 'Open or save a document first.')); return; }
    const result = await window.api.libraryFavorite(path);
    if (result.error) { report(result.error); return; }
    report(result.favorites.some(file => key(file) === key(path))
      ? t('已收藏', 'Added to favorites') : t('已取消收藏', 'Removed from favorites'));
  }
  el('library-add').onclick = async () => add(await window.api.libraryPick());
  el('library-close').onclick = () => dialog.close();
  el('library-expand').onclick = () => show(false);
  mode.onchange = () => { language(); load(); field.focus(); };
  order.onchange = render;
  field.oninput = (event) => {
    if (event.isComposing) return;
    if (mode.value === 'text') load(200);
    else render();
  };
  field.onkeydown = (event) => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'ArrowDown') select(active + 1);
    else if (event.key === 'ArrowUp') select(active - 1);
    else if (event.key === 'Enter' && rows[active]) results.children[active].click();
    else if (event.key === 'Escape') dialog.close();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  dialog.onclose = () => {
    if (dialog.open) return;
    clearTimeout(timer);
    ++request;
    if (loading) void window.api.libraryScan(null).catch(() => {});
    loading = false;
    files = recent = rows = [];
    results.replaceChildren();
  };
  document.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229 || (!event.ctrlKey && !event.metaKey) ||
        event.code !== 'KeyD' || event.shiftKey || event.altKey || document.querySelector('dialog[open]')) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) void favoriteFile(current);
  }, true);
  window.api.onLibraryState((state) => {
    data = state;
    pins();
    if (!dialog.open) return;
    if (scope && scope !== '*' && !data.projects.some(p => p.root === scope)) scope = '';
    projects();
    load();
  });
  window.api.libraryVisit(null);
  return {
    open: () => show(false),
    quick: () => show(true),
    toggleFavorite: () => favoriteFile(current),
    update(path) {
      current = path;
      window.api.libraryVisit(path);
      pins();
    },
    dropFolder: async path => add(await window.api.libraryDrop(path)),
    language
  };
})();
