'use strict';

window.PersonalFiles = (() => {
  const words = (zh, en) => document.documentElement.lang === 'en-US' ? en : zh;
  const bytes = (size) => size < 1024 ? size + ' B' : size < 1048576
    ? (size / 1024).toFixed(1) + ' KB' : (size / 1048576).toFixed(1) + ' MB';
  const normalize = (text) => text.replace(/\r\n?/g, '\n');
  const stale = () => words('文档已变化，请重新打开此面板。', 'The document changed. Reopen this panel.');
  function element(tag, style, text) {
    const node = document.createElement(tag);
    if (style) node.className = style;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function button(text, action, style) {
    const node = element('button', style, text);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  }
  async function invoke(request) {
    const response = await request;
    if (response.error) throw new Error(response.error);
    return response.result;
  }

  function panel(title, name) {
    const instance = window.editor;
    const file = currentFilePath;
    const initial = instance.sourceState.snapshot().text;
    const dialog = element('dialog', 'personal-panel');
    dialog.id = 'personal-' + name;
    dialog.setAttribute('aria-label', title);
    const header = element('header');
    const close = button('×', () => dialog.close(), 'pf-close');
    close.setAttribute('aria-label', words('关闭', 'Close'));
    header.append(element('h2', '', title), element('span', 'pf-ellipsis', file && baseName(file)), close);
    const message = element('div', 'pf-info', words('正在读取…', 'Loading…'));
    message.setAttribute('role', 'status');
    const body = element('section', 'pf-body');
    const list = element('div', 'pf-list');
    const detail = element('div', 'pf-detail');
    const footer = element('footer');
    body.append(list, detail);
    dialog.append(header, message, body, footer);
    document.body.append(dialog);
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    dialog.addEventListener('keydown', (event) => event.stopPropagation());
    dialog.showModal();
    const check = () => {
      if (!dialog.open || currentFilePath !== file || window.editor !== instance ||
          instance.sourceState.snapshot().text !== initial || documentTransitionInFlight || saveInFlight) {
        throw new Error(stale());
      }
    };
    const fail = (error) => {
      message.textContent = error.message;
      message.classList.add('pf-error');
    };
    const apply = (next, restore) => {
      check();
      if (documentTools.readOnly) throw new Error(words('退出只读模式后再试。', 'Leave read-only mode first.'));
      // Apply the raw text in source mode. Keep the replacement separate from
      // both the last keystroke and the next one in the ProseMirror history.
      if (!instance.isMarkdownMode()) instance.changeMode('markdown');
      const view = instance.mdEditor.view;
      const boundary = () => view.dispatch(view.state.tr.setMeta('closeHistory$', true));
      boundary();
      instance.setMarkdown(next, false);
      boundary();
      if (restore) {
        instance.restoredVersion = true;
        clearTimeout(autoSaveTimer);
        autoSaveTimer = null;
      }
      dialog.close();
      instance.focus();
      setStatus(restore
        ? words('历史版本已载入编辑区，保存后生效。Ctrl+Z 可撤销。', 'Version loaded into the editor. Save to keep it or press Ctrl+Z to undo.')
        : words('已更新图片引用，原图仍保留。Ctrl+Z 可撤销。', 'Image references updated. Original kept. Press Ctrl+Z to undo.'));
    };
    return { file, initial, dialog, list, detail, footer, message, check, fail, apply };
  }

  // Highlight only the changed interval, with surrounding context. A bounded
  // preview keeps huge documents from creating a DOM element for every line.
  function diff(detail, oldText, currentText) {
    const previous = oldText.split('\n');
    const current = currentText.split('\n');
    let first = 0;
    while (first < previous.length && previous[first] === current[first]) first++;
    let a = previous.length;
    let b = current.length;
    while (a > first && b > first && previous[a - 1] === current[b - 1]) { a--; b--; }
    const changed = a !== first || b !== first;
    const pair = element('div', 'pf-pair');
    const sections = [];
    for (const [lines, end, title] of [
      [previous, a, words('历史版本', 'Saved version')],
      [current, b, words('当前编辑', 'Working copy')]
    ]) {
      const side = element('div', 'pf-side');
      const code = element('pre');
      const from = changed ? Math.max(0, first - 4) : 0;
      const to = Math.min(lines.length, from + 300);
      if (from) code.append('…\n');
      for (let i = from; i < to; i++) {
        const line = lines[i];
        const snippet = line.length > 2000 ? line.slice(0, 2000) + '…' : line;
        const row = element('span', i >= first && i < end ? 'pf-edited' : '');
        row.append(element('small', '', i + 1), document.createTextNode(snippet || '↵'));
        code.append(row);
      }
      if (to < lines.length) code.append('…');
      side.append(element('strong', '', title), code);
      pair.append(side);
      sections.push(code);
    }
    for (const code of sections) {
      code.onscroll = () => {
        const other = sections.find((entry) => entry !== code);
        const limit = other.scrollHeight - other.clientHeight;
        if (code.scrollTop <= limit && other.scrollTop !== code.scrollTop) other.scrollTop = code.scrollTop;
      };
    }
    const hint = changed
      ? words('预览从首处差异附近开始，恢复时载入完整原文。', 'Preview starts near the first difference. Restore loads the full source.')
      : words('这个版本与当前编辑内容相同。', 'This version matches the working copy.');
    detail.replaceChildren(pair, element('p', 'pf-note', hint));
    return changed;
  }

  async function history() {
    if (document.querySelector('dialog[open]')) return;
    const ui = panel(words('本地版本历史', 'Local history'), 'history');
    const restore = button(words('恢复到编辑区', 'Restore into editor'), () => {
      try { ui.apply(selected, true); } catch (error) { ui.fail(error); }
    }, 'pf-primary');
    const clearDocument = button(words('清除此文档', 'Clear this document'), () => confirmClear(false));
    const clearAll = button(words('清除全部历史', 'Clear all history'), () => confirmClear(true));
    let selected = null;
    let revision = 0;
    const resetFooter = () => ui.footer.replaceChildren(clearDocument, clearAll, restore);
    async function refresh() {
      restore.disabled = true;
      const { total, count, versions } = await invoke(window.api.listVersions(ui.file));
      let disabled = false;
      try { disabled = localStorage.getItem('md-reader.history') === 'off'; } catch (_) {}
      ui.message.textContent = words(
        '此文档 ' + versions.length + ' 个版本  ·  全部 ' + bytes(total) + (disabled ? '  ·  已暂停记录' : '  ·  每篇最多保留 30 个保存前版本'),
        versions.length + (versions.length === 1 ? ' version' : ' versions') + '  ·  ' + bytes(total) + ' total' +
          (disabled ? '  ·  Recording paused' : '  ·  Up to 30 pre-save versions per file'));
      if (documentTools.readOnly) ui.message.textContent += words('  ·  退出只读后可恢复', '  ·  Leave read-only mode to restore');
      clearDocument.disabled = !versions.length;
      clearAll.disabled = !count;
      ui.list.replaceChildren();
      if (!versions.length) ui.detail.replaceChildren(element('p', 'pf-empty', words(
        '暂无历史版本。修改并保存已有文件后，旧内容会出现在这里。', 'No history yet. Edit and save an existing document to keep a previous version.')));
      for (const version of versions) {
        const date = new Date(version.savedAt);
        const item = button(date.toLocaleString(document.documentElement.lang, { hour12: false }), async () => {
          const token = ++revision;
          restore.disabled = true;
          for (const entry of ui.list.children) entry.setAttribute('aria-pressed', String(entry === item));
          try {
            const source = await invoke(window.api.readVersion(ui.file, version.id));
            if (token !== revision || !ui.dialog.open) return;
            selected = normalize(source);
            restore.disabled = !diff(ui.detail, selected, ui.initial) || documentTools.readOnly;
          } catch (error) { ui.fail(error); }
        });
        item.append(element('small', '', bytes(version.size)));
        ui.list.append(item);
      }
      ui.list.firstElementChild?.click();
      resetFooter();
    }
    function confirmClear(all) {
      const prompt = all ? words('清除所有文档的历史版本？', 'Clear history for all documents?')
        : words('清除本文档的历史版本？', 'Clear history for this document?');
      const confirm = button(words('确认清除', 'Confirm clear'), async () => {
        try {
          ui.check();
          ++revision;
          confirm.disabled = true;
          await invoke(window.api.clearVersions(ui.file, all));
          await refresh();
        } catch (error) { resetFooter(); ui.fail(error); }
      }, 'pf-danger');
      ui.footer.replaceChildren(element('span', '', prompt), button(words('取消', 'Cancel'), resetFooter), confirm);
    }
    try { await refresh(); } catch (error) { ui.fail(error); }
  }

  // Use the Markdown parser for structure, never search/replace across code
  // examples. Only the URL spans are changed, leaving alt text and titles intact.
  function imageReferences(text) {
    const references = new Map();
    const register = (src, from, raw) => {
      if (!src || /^(?:https?:|data:|blob:|\/\/)/i.test(src)) return;
      if (!references.has(src)) references.set(src, []);
      if (raw && text.slice(from, from + raw.length) === raw) {
        references.get(src).push({ from, to: from + raw.length, suffix: raw.match(/[?#].*$/)?.[0] || '' });
      }
    };
    const positions = [0];
    for (let i = 0; i < text.length; i++) if (text[i] === '\n') positions.push(i + 1);
    const headerLines = window.yamlHeaderLength?.(text.split('\n')) || 0;
    const parser = new window.editor.toastMark.constructor(text, {
      referenceDefinition: true, disallowedHtmlBlockTags: ['br', 'img']
    });
    const walker = parser.getRootNode().walker();
    const definitions = new Map();
    const referencesByLabel = new Set();
    let step;
    while ((step = walker.next())) {
      const { node, entering } = step;
      if (!entering || !node.sourcepos || !['image', 'refDef', 'htmlInline', 'htmlBlock'].includes(node.type)) continue;
      const [[line, col], [end, last]] = node.sourcepos;
      if (line <= headerLines) continue;
      const start = positions[line - 1] + col - 1;
      const raw = text.slice(start, positions[end - 1] + last);
      if (node.type === 'htmlInline' || node.type === 'htmlBlock') {
        for (const tag of raw.matchAll(/<img\b[^>]*?\ssrc\s*=\s*(["'])([^"']+)\1/gi)) {
          register(tag[2], start + tag.index + tag[0].length - tag[2].length - 1, tag[2]);
        }
        continue;
      }
      const definition = node.type === 'refDef';
      const prefix = definition ? raw.match(/^\s*\[[^\]]+\]:\s*/) : raw.match(/^!\[(?:\\.|[^\]])*\]\(\s*/);
      const src = definition ? node.dest : node.destination;
      if (!prefix) {
        if (!definition) {
          register(src);
          const match = raw.match(/^!\[(.*?)\](?:\[(.*?)\])?$/);
          if (match) referencesByLabel.add((match[2] || match[1]).trim().replace(/\s+/g, ' ').toUpperCase());
        }
        continue;
      }
      const index = prefix[0].length;
      const angle = raw[index] === '<';
      const url = raw.slice(index + (angle ? 1 : 0)).match(angle ? /^[^>]+/ : /^(?:\\.|[^\s])+/)?.[0];
      const target = !angle && !definition && url?.endsWith(')') ? url.slice(0, -1) : url;
      const args = [src, start + index + (angle ? 1 : 0), target];
      if (!definition) register(...args);
      else if (!definitions.has(node.label)) definitions.set(node.label, args);
    }
    for (const label of referencesByLabel) if (definitions.has(label)) register(...definitions.get(label));
    return references;
  }

  async function assets() {
    if (document.querySelector('dialog[open]')) return;
    if (!currentFilePath) { toast(words('请先保存或打开文档。', 'Save or open a document first.')); return; }
    const ui = panel(words('图片资源', 'Image assets'), 'assets');
    try {
      const refs = imageReferences(ui.initial);
      const { managed, items, truncated } = await invoke(window.api.listAssets(ui.file, [...refs.keys()]));
      const names = {
        used: words('已引用', 'Referenced'), missing: words('失效', 'Missing'),
        unused: words('未引用', 'Unused'), blocked: words('未检查', 'Unchecked')
      };
      ui.message.textContent = Object.entries(names).map(([state, title]) =>
        title + ' ' + items.filter((item) => item.state === state).length).join('  ·  ') +
        (truncated ? words('  ·  部分未检查', '  ·  Partial scan') : '');
      if (documentTools.readOnly) ui.message.textContent += words('  ·  退出只读后可重命名', '  ·  Leave read-only mode to rename');
      ui.footer.append(element('span', 'pf-ellipsis', words('新图片保存到 ', 'New images go to ') + managed +
        words('。未引用只统计此文件夹与 images 中的图片。', '. Unused images are checked here and in images.')));
      if (!items.length) ui.detail.append(element('p', 'pf-empty', words('还没有本地图片。', 'No local images yet.')));
      for (const item of items) {
        const entry = button('', () => {
          for (const row of ui.list.children) row.setAttribute('aria-pressed', String(row === entry));
          ui.detail.replaceChildren();
          const stage = element('div', 'pf-image');
          if (item.url) {
            const image = element('img');
            image.alt = item.name;
            image.onerror = () => { stage.textContent = words('图片无法解码。', 'Image could not be decoded.'); };
            image.src = item.url;
            stage.append(image);
          } else stage.textContent = item.state === 'missing' ? words('未找到图片文件。', 'Image file not found.')
            : words('只检查文档目录内的相对路径。', 'Only relative paths within the document folder are checked.');
          ui.detail.append(stage, element('p', 'pf-name', item.relative));
          const ranges = item.sources.flatMap((src) => refs.get(src) || []);
          if (item.state !== 'used' || !ranges.length || documentTools.readOnly) return;
          const controls = element('form', 'pf-rename');
          const name = element('input');
          name.type = 'text';
          name.value = item.name;
          name.setAttribute('aria-label', words('图片文件名', 'Image file name'));
          const submit = element('button', 'pf-primary', words('重命名并更新引用', 'Rename and update links'));
          submit.type = 'submit';
          controls.append(name, submit);
          controls.onsubmit = async (event) => {
            event.preventDefault();
            if (submit.disabled || name.value === item.name) return;
            submit.disabled = true;
            try {
              ui.check();
              const url = await invoke(window.api.renameAsset(ui.file, item.sources[0], name.value));
              let result = ui.initial;
              for (const { from, to, suffix } of ranges.sort((a, b) => b.from - a.from)) {
                result = result.slice(0, from) + url + suffix + result.slice(to);
              }
              ui.apply(result, false);
            } catch (error) { ui.fail(error); submit.disabled = false; }
          };
          ui.detail.append(controls, element('p', 'pf-note', words(
            '原图保留，便于撤销、查看历史版本或供其他文档使用。', 'The original stays available for Undo, history and other documents.')));
        });
        entry.title = item.relative;
        entry.append(element('span', 'pf-ellipsis', item.name || item.relative),
          element('small', '', names[item.state] + (item.size ? ' · ' + bytes(item.size) : '')));
        ui.list.append(entry);
      }
      ui.list.firstElementChild?.click();
    } catch (error) { ui.fail(error); }
  }
  return { history, assets };
})();
