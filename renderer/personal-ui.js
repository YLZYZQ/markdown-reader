'use strict';

window.PersonalUI = (() => {
  const el = id => document.getElementById(id);
  const t = (cn, en) => document.documentElement.lang === 'en-US' ? en : cn;
  const pref = name => localStorage.getItem('md-reader.' + name);
  const store = (name, value) => localStorage.setItem('md-reader.' + name, value);
  const more = el('more-panel');
  const panel = el('preferences');
  let updates = null;

  function showUpdateState(state) {
    if (!state) return;
    updates = state;
    const version = 'v' + state.version;
    const menuVersion = more.querySelector('#menu-check-updates span');
    if (menuVersion) menuVersion.textContent = version;
    const status = el('pref-update-status');
    if (!status) return;
    el('pref-update-version').textContent = t('当前版本 ', 'Current version ') + version;
    el('pref-updateCheckEnabled').checked = state.enabled;
    const time = state.lastCheckAt && new Date(state.lastCheckAt).toLocaleString(document.documentElement.lang, {
      dateStyle: 'medium', timeStyle: 'short'
    });
    const previous = time ? t('上次成功检查 ', 'Last successful check · ') + time : '';
    if (state.checking) status.textContent = t('正在检查更新…', 'Checking for updates…');
    else if (state.failed) status.textContent = [t('检查失败，请稍后重试。', 'Check failed. Try again later.'), previous].filter(Boolean).join(' ');
    else status.textContent = previous || t('尚未检查更新', 'No checks yet');
  }

  const icons = {
    sidebar: 'M4 4h16v16H4z M10 4v16', plus: 'M5 12h14 M12 5v14',
    folder: 'M3 19V5h6l2 3h9v3 M3 19l3-8h16l-3 8H3z',
    save:'M4 4h13l3 3v13H4z M8 4v6h8V4 M8 20v-6h8v6',
    search:'M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0z M15.5 15.5L21 21',
    pages:'M3 4h5q4 0 4 3 0-3 4-3h5v15h-5q-3 0-4 2-1-2-4-2H3z M12 7v14',
    edit:'M4 20l4-1 12-12-3-3L5 16z M14 7l3 3 M12 20h8',
    dots:'M5 12h.5 M12 12h.5 M19 12h.5',
    code:'M7 7l-5 5 5 5 M17 7l5 5-5 5 M14 4l-4 16',
    star:'M12 3l2.9 5.9 6.5 1-4.7 4.6 1.1 6.4L12 18l-5.8 2.9 1.1-6.4-4.7-4.6 6.5-1z',
    library:'M4 4v16M8 4v16M12 6v14M16 4l4 16',
    back:'M5 10l6-6m-6 6 6 6M6 10h9q4 0 4 4v5',
    refresh:'M20 10a8 8 0 1 0-.6 6 M20 5v5h-5',
    hide:'M10 7l-5 5 5 5 M18 7l-5 5 5 5',
    quick:'M4 5h13 M4 10h6 M4 15h3 M18 15a4 4 0 1 0-8 0 4 4 0 1 0 8 0z M17 18l4 4',
    file:'M5 3h9l5 5v13H5z M14 3v5h5 M9 12h6M9 16h4'
  };
  function icon(name) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.classList.add('glyph');
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', icons[name]);
    svg.append(p);
    return svg;
  }
  function button(id, name, title, visibleText = false) {
    const b = el(id);
    if (title) b.title = title;
    if (!b.title) return;
    b.setAttribute('aria-label', b.title);
    b.classList.toggle('glyph-only', !visibleText);
    b.querySelector('.glyph')?.remove();
    if (visibleText) b.textContent = title.split(' (')[0];
    b.prepend(icon(name));
  }
  function syncMode() {
    const read = document.body.classList.contains('reader-locked');
    el('enter-reading').hidden = read;
    button('btn-mode', currentEditMode === 'markdown' ? 'edit' : 'code');
    button('enter-reading', 'pages', t('阅读', 'Read') + ' (F6)', true);
    button('exit-read-only', 'edit', t('编辑', 'Edit') + ' (F6)', true);
    el('btn-mode').setAttribute('aria-pressed', String(currentEditMode === 'markdown'));
    el('btn-save').hidden = read && !isDirty;
  }
  function language() {
    for (const [id, name] of Object.entries({sidebar:'sidebar', new:'plus', open:'folder', save:'save',
      find:'search', favorite:'star', 'tree-up':'back', 'sidebar-refresh':'refresh', 'sidebar-collapse':'hide'})) {
      button('btn-' + id, name);
    }
    button('btn-quick', 'quick', t('快速打开', 'Quick open') + ' (Ctrl+P)');
    button('btn-library', 'library', t('资料库', 'Library') + ' (Ctrl+Shift+L)', true);
    button('btn-more', 'dots', t('更多操作', 'More options'));
    el('splitter').setAttribute('aria-label', t('侧栏宽度', 'Sidebar width'));
    el('drop-overlay').querySelector('.drop-inner div:last-child').textContent =
      t('拖入文档、图片或文件夹', 'Drop documents, images or a folder');
    syncMode();
  }

  function toggleRead() {
    if (!editor || document.querySelector('dialog[open]')) return;
    const read = !documentTools.readOnly;
    if (read && editor.isMarkdownMode()) toggleEditMode();
    documentTools.updateReadOnly(editor, read);
    if (!read) editor.focus();
    setStatus(read ? t('阅读模式', 'Reading') : tr('status.wysiwygMode'));
  }
  function closeMore() {
    more.hidden = true;
    el('btn-more').setAttribute('aria-expanded', 'false');
  }
  function menu() {
    if (!more.hidden) { closeMore(); return; }
    more.replaceChildren();
    const row = (label, shortcut, action) => {
      const b = document.createElement('button');
      const k = document.createElement('span');
      k.textContent = shortcut;
      b.append(label, k);
      b.onclick = () => { closeMore(); action(); };
      more.append(b);
      return b;
    };
    const sep = () => more.append(document.createElement('hr'));
    row(t('快速打开','Quick open'), 'Ctrl+P', window.Library.quick);
    row(t('资料库','Library'), 'Ctrl+Shift+L', window.Library.open);
    row(t('在文件夹中查找','Find in folder'), 'Ctrl+Shift+F', () => el('btn-search-folder').click());
    sep();
    row(t('历史版本','Version history'), '', window.PersonalFiles.history);
    row(t('图片管理','Manage images'), '', window.PersonalFiles.assets);
    row(t('另存为','Save as'), 'Ctrl+Shift+S', () => saveFile(true));
    row(t('导出 PDF','Export PDF'), '', () => exportDocument('pdf'));
    row(t('导出 HTML','Export HTML'), '', () => exportDocument('html'));
    row(t('打印','Print'), 'Ctrl+Shift+P', printDocument);
    sep();
    row(t('专注模式','Focus mode'), 'F8', () => readingTools.toggleFocus());
    row(t('切换主题','Switch theme'), 'Ctrl+Shift+T', toggleTheme);
    row(t('检查更新','Check for updates'), updates ? 'v' + updates.version : '', window.api.checkForUpdates).id = 'menu-check-updates';
    row(t('设置','Settings'), 'Ctrl+,', settings);
    more.hidden = false;
    el('btn-more').setAttribute('aria-expanded', 'true');
    more.firstElementChild.focus();
  }

  function settings() {
    closeMore();
    if (document.querySelector('dialog[open]')) return;
    panel.replaceChildren();
    const head = document.createElement('header');
    const title = document.createElement('h2');
    title.id = 'preferences-title';
    title.textContent = t('设置','Settings');
    const done = document.createElement('button');
    done.textContent = '×';
    done.title = t('关闭','Close') + ' (Esc)';
    done.onclick = () => panel.close();
    head.append(title, done);
    panel.append(head);
    const sections = document.createElement('nav');
    const fields = document.createElement('main');
    panel.append(sections, fields);
    function control(label, name, choices, value, onChange, note) {
      const row = document.createElement('label');
      const caption = document.createElement('span');
      caption.textContent = label;
      if (note) {
        const detail = document.createElement('small');
        detail.textContent = note;
        caption.append(detail);
      }
      const input = document.createElement(choices ? 'select' : 'input');
      input.id = 'pref-' + name;
      if (choices) {
        for (const [k,v] of Object.entries(choices)) input.add(new Option(v, k));
        input.value = value;
      } else { input.type = 'checkbox'; input.checked = value; }
      input.onchange = () => {
        const newValue = choices ? input.value : input.checked;
        if (onChange) onChange(newValue);
        else store(name, choices ? newValue : newValue ? 'on' : 'off');
        window.EditingComfort?.refresh?.();
      };
      row.append(caption, input);
      fields.append(row);
    }
    function section(name, fn) {
      const b = document.createElement('button');
      b.textContent = name;
      b.onclick = () => {
        for (const item of sections.children) item.classList.toggle('active', item === b);
        fields.replaceChildren();
        fn();
        fields.scrollTop = 0;
      };
      sections.append(b);
    }
    const flag = (title, key, on = true) => control(title, key, null, on ? pref(key) !== 'off' : pref(key) === 'on');
    section(t('常规','General'), () => {
      control(t('打开文档','Open documents'), 'openMode',
        { smart:t('智能','Smart'), read:t('优先阅读','Read first'), edit:t('直接编辑','Edit first') },
        pref('openMode') || 'smart', null, t('智能模式下，双击文件先阅读，在应用内打开可直接编辑。','Smart opens external files for reading and in-app files for editing.'));
      control(t('启动时恢复上次标签','Restore tabs at startup'), 'restore', null, pref('restore') !== 'off', enabled => {
        store('restore', enabled ? 'on' : 'off');
        if (!enabled) window.PersonalTabs.clear();
      });
      control(t('自动保存','Auto-save'), 'autoSave', null, autoSaveEnabled, value => {
        setAutoSaveEnabled(value);
        window.api.setPreference({ autoSave: value });
      }, t('停止输入 2 秒或切换标签时保存已有文件。','Save existing files after 2 seconds or when leaving a tab.'));
      control(t('界面语言','Language'), 'language', { 'zh-CN':'简体中文', 'en-US':'English' }, currentLanguage, menuLanguage => {
        window.api.setPreference({ menuLanguage });
        panel.close();
      });
    });
    section(t('阅读','Reading'), () => {
      readingTools.syncSettingsControls();
      function copy(id, title) {
        const source = el(id);
        const choices = Object.fromEntries(Array.from(source.options, o => [o.value, o.textContent]));
        control(title, id, choices, source.value, value => {
          source.value = value;
          source.dispatchEvent(new Event('change'));
        });
      }
      copy('theme-select', t('外观','Appearance'));
      control(t('深色时使用纯黑背景','Pure black in dark mode'), 'black', null, pref('black') === 'on', v => {
        store('black', v ? 'on' : 'off');
        document.body.classList.toggle('black-paper', v);
      });
      control(t('正文字体','Font family'), 'family', {'':t('默认','Default'), sans:t('无衬线','Sans serif'),serif:t('衬线','Serif'),mono:t('等宽','Monospace')},
        editorFontPrefs.family, family => handleEditorCommand('setFontFamily', { family }));
      for (const id of ['font-size','line-width','line-spacing','paragraph-spacing']) copy(id, document.querySelector('label[for="'+id+'"]').textContent);
    });
    section(t('编辑','Editing'), () => {
      control(t('粘贴文本','Paste text'), 'paste',
        {native:t('保留原格式','Keep formatting'), plain:t('纯文本','Plain text'), markdown:'Markdown'}, pref('paste') || 'native');
      flag(t('自动配对括号和引号','Pair brackets and quotes'), 'pairs');
      flag(t('选中文字时显示工具栏','Show selection toolbar'), 'floating');
      flag(t('代码显示行号','Code line numbers'), 'lineNumbers', false);
      flag(t('代码自动折行','Wrap code'), 'wrap', false);
    });
    section(t('存储','Storage'), () => {
      control(t('保存历史版本','Save local versions'), 'history', null, pref('history') !== 'off', null,
        t('保存在本机，每个文件最多保留 30 个版本。','Keep up to 30 versions per document on this device.'));
      control(t('版本总空间上限','Version storage limit'), 'historyLimitMB',
        {50:'50 MB',200:'200 MB',500:'500 MB'}, pref('historyLimitMB') || '200');
      const action = (label, fn) => {
        const b = document.createElement('button');
        b.textContent = label;
        b.onclick = fn;
        fields.append(b);
      };
      action(t('管理历史版本','Manage versions'), () => { panel.close(); window.PersonalFiles.history(); });
      action(t('清除阅读位置和会话','Clear positions and session'), e => {
        readingTools.clearPositions();
        window.PersonalTabs.clear();
        e.currentTarget.textContent = t('已清除','Cleared');
      });
    });
    section(t('更新', 'Updates'), () => {
      const row = document.createElement('div');
      row.className = 'update-version';
      const info = document.createElement('div');
      const version = document.createElement('span');
      version.id = 'pref-update-version';
      const status = document.createElement('small');
      status.id = 'pref-update-status';
      status.setAttribute('role', 'status');
      info.append(version, status);
      const check = document.createElement('button');
      check.id = 'pref-check-updates';
      check.textContent = t('检查更新', 'Check for updates');
      check.onclick = () => window.api.checkForUpdates();
      row.append(info, check);
      fields.append(row);
      control(t('自动检查更新', 'Check automatically for updates'), 'updateCheckEnabled', null,
        updates?.enabled ?? true, enabled => window.api.setPreference({ updateCheckEnabled: enabled }),
        t('每 24 小时检查一次 GitHub 稳定版。发现新版时提醒，不自动下载安装。',
          'Check GitHub for stable releases every 24 hours. Updates are never downloaded or installed automatically.'));
      showUpdateState(updates);
    });
    sections.firstElementChild.click();
    panel.showModal();
  }

  function setup() {
    language();
    window.api.onUpdateState(showUpdateState);
    document.body.classList.toggle('black-paper', pref('black') === 'on');
    el('btn-more').onclick = menu;
    el('btn-library').onclick = window.Library.open;
    el('btn-quick').onclick = window.Library.quick;
    el('btn-favorite').onclick = window.Library.toggleFavorite;
    el('enter-reading').onclick = toggleRead;
    el('exit-read-only').onclick = toggleRead;
    document.addEventListener('pointerdown', e => {
      if (!more.contains(e.target) && !el('btn-more').contains(e.target)) closeMore();
    });
    document.addEventListener('keydown', e => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'F6') { e.preventDefault(); toggleRead(); }
      if (!more.hidden && ['Escape','ArrowDown','ArrowUp'].includes(e.key)) {
        e.preventDefault();
        e.stopPropagation();
        if (e.key === 'Escape') { closeMore(); el('btn-more').focus(); return; }
        const items = [...more.querySelectorAll('button')];
        items[(items.indexOf(document.activeElement) + items.length + (e.key === 'ArrowDown' ? 1 : -1)) % items.length].focus();
      }
    }, true);
    more.onfocusout = () => setTimeout(() => {
      if (!more.contains(document.activeElement) && document.activeElement !== el('btn-more')) closeMore();
    }, 0);
    const split = el('splitter');
    function resize(width) {
      const px = Math.min(Math.max(Math.round(width), 210), Math.min(460, Math.round(innerWidth * .46)));
      document.documentElement.style.setProperty('--sidebar-w', px+'px');
      split.setAttribute('aria-valuenow', px);
    }
    resize(Number(pref('sidebar-width')) || 238);
    split.onpointerdown = e => {
      split.setPointerCapture(e.pointerId);
      document.body.classList.add('resizing');
    };
    split.onpointermove = e => {
      if (split.hasPointerCapture(e.pointerId)) resize(e.clientX);
    };
    split.onlostpointercapture = () => {
      document.body.classList.remove('resizing');
      store('sidebar-width', split.getAttribute('aria-valuenow'));
    };
    split.onkeydown = e => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      resize(Number(split.getAttribute('aria-valuenow')) + (e.key === 'ArrowRight' ? 1 : -1) * 12);
      store('sidebar-width', split.getAttribute('aria-valuenow'));
    };
    split.ondblclick = () => { resize(238); store('sidebar-width', 238); };
    window.addEventListener('resize', () => resize(Number(pref('sidebar-width')) || 238));
  }
  return {setup, language, syncMode, settings, icon};
})();
