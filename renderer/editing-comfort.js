'use strict';

window.EditingComfort = (() => {
  const pairs = new Map(Array.from('([{〈《（【“‘"\'`').map((key, i) => [key, ')]}〉》）】”’"\'`'[i]]));
  const closers = new Set(pairs.values());
  const tr = (zh, en) => document.documentElement.lang === 'en-US' ? en : zh;
  const setting = (key) => {
    try { return localStorage.getItem('md-reader.' + key); } catch (_) { return null; }
  };
  function element(tag, className, label) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (label) el.textContent = label;
    if (tag === 'button') el.type = 'button';
    return el;
  }

  function isComposing(view, event) {
    return event.isComposing || event.keyCode === 229 || view.composing;
  }

  function typePair(view, event, enabled) {
    if (!view.editable || event.ctrlKey || event.metaKey || event.altKey ||
        event.defaultPrevented || isComposing(view, event)) return;
    const key = event.key;
    if (key !== 'Backspace' && (!enabled || (!pairs.has(key) && !closers.has(key)))) return;
    const { selection, tr: change } = view.state;
    const { $from, $to, from, to, empty } = selection;
    if (!$from.sameParent($to) || !$from.parent.isTextblock || selection.node) return;
    const preceding = $from.parent.textBetween(0, $from.parentOffset, '', '\ufffc');
    const left = preceding.slice(preceding.lastIndexOf('\n') + 1);
    const prev = left.slice(-1);
    const next = $to.parent.textBetween($to.parentOffset, Math.min($to.parentOffset + 1, $to.parent.content.size), '', '\ufffc')[0];
    const select = (a, b = a) => change.setSelection(selection.constructor.create(change.doc, a, b));
    if (key === 'Backspace') {
      if (!empty || !left) return;
      if (enabled && next && pairs.get(prev) === next) change.delete(from - 1, from + 1);
      else if (/^ {2,}$/.test(left)) change.delete(from - (left.length % 4 || 4), from);
      else return;
    } else if (empty && closers.has(key) && key === next) {
      select(from + 1);
    } else {
      if (!pairs.has(key) || event.repeat) return;
      // Avoid contractions, escaped delimiters and the third backtick of a fence.
      if (empty && ((next && /[\p{L}\p{N}_]/u.test(next)) || prev === '\\' ||
          (key === "'" && /[a-z\d]/i.test(prev)) || (key === '`' && left.endsWith('``')))) return;
      if (empty) change.insertText(key + pairs.get(key), from);
      else change.insertText(pairs.get(key), to, to).insertText(key, from, from);
      select(from + 1, to + 1);
    }
    event.preventDefault();
    event.stopPropagation();
    view.dispatch(change.scrollIntoView());
  }

  // Excel and similar tools provide a rectangular TSV alongside their HTML.
  // Defer ambiguous or quoted multiline cells to the normal rich paste path.
  function spreadsheet(text, html) {
    if (html && !/<table(?:\s|>)/i.test(html)) return '';
    if (/\b(?:rowspan|colspan)\s*=\s*["']?(?:[2-9]|\d\d)/i.test(html)) return '';
    const rows = text.replace(/\n$/, '').split('\n').map((row) => row.split('\t'));
    if (rows.length < 2 || rows[0].length < 2 || rows.some((row) =>
      row.length !== rows[0].length || row.some((cell) => /^"|"$/.test(cell)))) return '';
    if (!html && rows.every((row) => !row[0].trim())) return ''; // Tab-indented code.
    const escape = (cell) => cell.replace(/[\\|*_`[\]<>]/g, '\\$&');
    const line = (row) => '| ' + row.map(escape).join(' | ') + ' |';
    return [line(rows[0]), line(rows[0].map(() => '---')), ...rows.slice(1).map(line)].join('\n');
  }

  function inCode(view, pos, source) {
    return pos.parent.type.spec.code || (source &&
      view.dom.children[pos.index(0)]?.classList.contains('toastui-editor-md-code-block-line-background'));
  }

  function paste(editor, view, event, mode) {
    if (!view.editable || event.defaultPrevented || !event.clipboardData || view.composing) return;
    const data = event.clipboardData;
    const text = data.getData('text/plain').replace(/\r\n?/g, '\n');
    if (!text) return; // Leave image blobs and file handling to the existing hook.
    const { selection, tr: change } = view.state;
    const { $from, $to } = selection;
    const source = editor.isMarkdownMode();
    const literal = inCode(view, $from, source);
    const nested = !source && ($from.depth > 1 || $to.depth > 1);
    let table = '';
    if (!literal && !nested && mode !== 'plain' && text.includes('\t')) {
      const html = data.getData('text/html');
      table = spreadsheet(text, html);
      if (!table && /<table(?:\s|>)/i.test(html)) return;
    }
    if (mode === 'native' && !table) return;
    if (nested && mode === 'markdown') return;
    let insert;
    if (literal && !source) {
      insert = () => view.dispatch(change.insertText(text).scrollIntoView());
    } else if (source || mode === 'plain') {
      let plain = text;
      if (table) {
        plain = ($from.parentOffset ? '\n\n' : '') + table +
          ($to.parentOffset < $to.parent.content.size ? '\n\n' : '');
      }
      insert = () => editor.replaceSelection(plain);
    } else {
      // Parse only the fragment. Replacing the whole document would lose
      // selections, previous edits and the user's formatting outside the paste.
      const doc = window.LineEditing.parseFragment(editor, table || text);
      const Slice = selection.content().constructor;
      const open = (node) => node?.type.name === 'paragraph' ? 1 : 0;
      const slice = new Slice(doc.content, open(doc.firstChild), open(doc.lastChild));
      change.replaceSelection(slice);
      if (!change.docChanged) return;
      insert = () => view.dispatch(change.setMeta('paste', true).setMeta('uiEvent', 'paste').scrollIntoView());
    }
    event.preventDefault();
    event.stopPropagation();
    insert();
  }

  function formatBar(editor) {
    const bar = element('div', 'ec-format');
    bar.hidden = true;
    bar.setAttribute('role', 'toolbar');
    bar.onmousedown = (event) => event.preventDefault();
    const labels = [
      ['bold', 'B', '粗体', 'Bold'], ['italic', 'I', '斜体', 'Italic'],
      ['strike', 'S', '删除线', 'Strikethrough'], ['code', '<>', '行内代码', 'Inline code']
    ];
    for (const [name, icon] of labels) {
      const button = element('button', 'ec-' + name, icon);
      button.onclick = () => {
        if (editor.getCurrentModeEditor().view.editable) editor.exec(name);
      };
      bar.append(button);
    }
    return {
      bar,
      update(view, enabled) {
        const { selection } = view.state;
        bar.hidden = true;
        if (!enabled || !view.editable || view.composing || !view.hasFocus() || selection.empty ||
            inCode(view, selection.$from, editor.isMarkdownMode()) || !selection.$from.sameParent(selection.$to) ||
            !selection.$from.parent.isTextblock || !editor.getSelectedText().trim()) return;
        const range = window.getSelection();
        if (!range?.rangeCount || range.isCollapsed || !view.dom.contains(range.anchorNode)) return;
        const rect = range.getRangeAt(0).getBoundingClientRect();
        const clip = view.dom.getBoundingClientRect();
        if (rect.bottom < clip.top || rect.top > clip.bottom) return;
        labels.forEach(([, , zh, en], i) => {
          const button = bar.children[i];
          button.title = tr(zh, en);
          button.setAttribute('aria-label', button.title);
        });
        bar.hidden = false;
        const top = rect.top - bar.offsetHeight - 7;
        const y = top >= clip.top ? top : rect.bottom + 7;
        if (y + bar.offsetHeight > clip.bottom || bar.offsetWidth + 12 > clip.width) { bar.hidden = true; return; }
        bar.style.left = Math.max(clip.left + 6, Math.min(clip.right - bar.offsetWidth - 6,
          (rect.left + rect.right - bar.offsetWidth) / 2)) + 'px';
        bar.style.top = y + 'px';
      }
    };
  }

  function languagePicker(editor, host, listen) {
    const view = editor.wwEditor.view;
    const pop = element('dialog', 'ec-languages');
    const field = element('input');
    field.type = 'search';
    field.maxLength = 40;
    field.autocomplete = 'off';
    const choices = element('div', 'ec-choices');
    pop.append(field, choices);
    host.append(pop);
    const popular = ['text', 'javascript', 'typescript', 'python', 'c', 'cpp', 'java', 'bash',
      'json', 'html', 'css', 'markdown', 'yaml', 'sql', 'mermaid'];
    const prism = window.Prism?.languages || {};
    const all = [...new Set([...popular, ...Object.keys(prism).filter((name) => typeof prism[name] === 'object')])];
    let current;
    let index;
    let filtered;
    function commit(name) {
      const target = current;
      pop.close();
      if (!view.editable || !target?.isConnected || editor.isMarkdownMode()) return;
      const pos = view.posAtDOM(target, 0) - 1;
      const block = view.state.doc.nodeAt(pos);
      if (block?.type.name !== 'codeBlock') return;
      const language = name === 'text' ? null : name;
      if ((block.attrs.language || null) !== language) {
        view.dispatch(view.state.tr.setNodeMarkup(pos, null, { ...block.attrs, language }));
      }
      view.focus();
    }
    function highlight(i) {
      index = i;
      Array.from(choices.children).forEach((row, n) => row.classList.toggle('selected', i === n));
      choices.children[i]?.scrollIntoView({ block: 'nearest' });
    }
    function update() {
      const value = field.value.trim().toLowerCase();
      filtered = all.filter((name) => name.includes(value)).sort((a, b) =>
        Number(b.startsWith(value)) - Number(a.startsWith(value)));
      if (/^[\w.+#-]+$/.test(value) && !filtered.includes(value)) filtered.push(value);
      choices.replaceChildren();
      for (const lang of filtered) {
        const row = element('button', '', lang === 'text' ? tr('纯文本', 'Plain text') : lang);
        row.tabIndex = -1;
        row.onmousedown = (e) => e.preventDefault();
        row.onclick = () => commit(lang);
        choices.append(row);
      }
      highlight(0);
    }
    field.oninput = update;
    field.onkeydown = (event) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Enter' && filtered[index]) commit(filtered[index]);
      else if (event.key === 'ArrowDown') highlight(Math.min(index + 1, filtered.length - 1));
      else if (event.key === 'ArrowUp') highlight(Math.max(index - 1, 0));
      else if (event.key === 'Escape') { pop.close(); view.focus(); }
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    listen(document, 'pointerdown', (event) => {
      if (host.isConnected && pop.open && !pop.contains(event.target)) pop.close();
    }, true);
    pop.onfocusout = () => queueMicrotask(() => {
      if (pop.open && !pop.contains(document.activeElement)) pop.close();
    });
    pop.onclose = () => { if (!pop.open) current = null; };
    return {
      close: () => { if (pop.open) pop.close(); },
      dispose: () => pop.remove(),
      open(code, rect) {
        if (!view.editable || !code.isConnected) return;
        current = code;
        field.value = '';
        field.placeholder = tr('搜索语言', 'Filter languages');
        field.setAttribute('aria-label', field.placeholder);
        if (!pop.open) pop.show();
        pop.style.left = Math.max(5, Math.min(innerWidth - pop.offsetWidth - 6, rect.left)) + 'px';
        pop.style.top = Math.max(5, Math.min(innerHeight - pop.offsetHeight - 6, rect.bottom + 3)) + 'px';
        update();
        field.focus();
      }
    };
  }

  // The gutter never touches ProseMirror's editable DOM. With wrapping on,
  // locate each logical line's first glyph instead of numbering visual rows.
  function addNumbers(layer, code, bounds, clip, wrap) {
    const source = code.textContent;
    const lines = source.split('\n');
    if (lines.length > 1 && !lines.at(-1) && code.closest('.toastui-editor-md-preview')) lines.pop();
    const font = getComputedStyle(code);
    const height = parseFloat(font.lineHeight);
    if (!Number.isFinite(height)) return;
    const top = code.getBoundingClientRect().top;
    const gutter = element('div', 'ec-numbers');
    gutter.setAttribute('aria-hidden', 'true');
    Object.assign(gutter.style, {
      left: (bounds.left - clip.left + 4) + 'px', fontSize: font.fontSize,
      lineHeight: font.lineHeight, fontFamily: font.fontFamily
    });
    if (!wrap) {
      const start = Math.max(0, Math.floor((clip.top - top) / height));
      const end = Math.min(lines.length, start + Math.ceil(clip.height / height) + 2);
      gutter.style.top = (top - clip.top + start * height) + 'px';
      gutter.textContent = Array.from({ length: Math.max(0, end - start) }, (_, i) => start + i + 1).join('\n');
    } else {
      const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      let node = walker.nextNode();
      let offset = 0;
      let y = top;
      for (let i = 0; i < lines.length; i++) {
        while (node && offset >= node.length) { offset -= node.length; node = walker.nextNode(); }
        if (node) {
          range.setStart(node, offset);
          range.setEnd(node, offset + 1);
          const r = range.getBoundingClientRect();
          if (r.height) y = Math.max(y, r.top + (r.height - height) / 2);
        }
        if (y > clip.bottom) break;
        if (y + height >= clip.top) {
          const number = element('span', '', String(i + 1));
          number.style.top = (y - clip.top) + 'px';
          gutter.append(number);
        }
        offset += lines[i].length + 1;
        y += height;
      }
    }
    layer.append(gutter);
  }

  function drawCodes(editor, layer, picker, prefs) {
    const source = editor.isMarkdownMode();
    const view = editor.wwEditor.view;
    const container = source ? editor.options.el.querySelector('.toastui-editor-md-preview') : view.dom;
    layer.replaceChildren();
    if (!container || (source && !prefs.numbers)) return;
    const clip = container.getBoundingClientRect();
    Object.assign(layer.style, {
      left: clip.left + 'px', top: clip.top + 'px', width: clip.width + 'px', height: clip.height + 'px'
    });
    const selector = source ? 'pre > code' :
      '.toastui-editor-ww-code-block-highlighting:not(.mermaid-wysiwyg-code-block) > pre > code';
    for (const code of container.querySelectorAll(selector)) {
      const pre = code.parentElement;
      const bounds = pre.getBoundingClientRect();
      if (bounds.bottom < clip.top || bounds.top > clip.bottom || bounds.width === 0) continue;
      if (!source && bounds.top >= clip.top - 3 && !document.body.classList.contains('focus-mode')) {
        const lang = code.dataset.language || tr('纯文本', 'Plain text');
        const button = element('button', 'ec-language', lang);
        button.title = tr('更改代码语言', 'Change code language');
        button.setAttribute('aria-label', button.title + ' ' + lang);
        button.style.left = (bounds.left - clip.left + 10) + 'px';
        button.style.top = (bounds.top - clip.top + 5) + 'px';
        button.disabled = !view.editable;
        button.onmousedown = (e) => e.preventDefault();
        button.onclick = () => picker.open(code, button.getBoundingClientRect());
        layer.append(button);
      }
      if (prefs.numbers) addNumbers(layer, code, bounds, clip, prefs.wrap);
    }
  }

  // Display-only width. A Markdown image has no portable width attribute,
  // so a view preference must not turn it into an HTML tag on disk.
  function imageWidths(host, listen, refresh) {
    const widths = new Map();
    const style = element('style');
    const menu = element('div', 'ec-image-menu');
    menu.hidden = true;
    host.append(menu, style);
    listen(host, 'contextmenu', (event) => {
      const image = event.target.closest('img[src]');
      if (!image?.closest('.toastui-editor-contents') || image.closest('.mermaid-diagram')) return;
      const src = image.getAttribute('src');
      if (!src || src.length > 4096) return;
      event.preventDefault();
      event.stopPropagation();
      menu.replaceChildren(element('span', '', tr('图片宽度 · 仅显示', 'Image width · view only')));
      for (const pct of [25, 50, 75, 100, 0]) {
        const choice = element('button', '', pct ? pct + '%' : tr('原尺寸', 'Original'));
        choice.onclick = () => {
          if (pct) widths.set(src, pct);
          else widths.delete(src);
          style.textContent = [...widths].map(([url, width]) =>
            '#editor .toastui-editor-contents img[src="' + CSS.escape(url) + '"]{width:' + width + '%;height:auto}').join('\n');
          menu.hidden = true;
          refresh();
        };
        menu.append(choice);
      }
      menu.hidden = false;
      menu.style.left = Math.max(5, Math.min(innerWidth - menu.offsetWidth - 6, event.clientX)) + 'px';
      menu.style.top = Math.max(5, Math.min(innerHeight - menu.offsetHeight - 6, event.clientY)) + 'px';
    }, true);
    listen(document, 'pointerdown', (e) => {
      if (host.isConnected && !menu.hidden && !menu.contains(e.target)) menu.hidden = true;
    }, true);
    listen(window, 'keydown', (e) => {
      if (e.key === 'Escape' && !menu.hidden && menu.isConnected) {
        menu.hidden = true;
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);
    return { menu, style };
  }

  const instances = new WeakMap();
  function install(editor) {
    if (instances.has(editor)) return;
    const host = editor.options.el;
    const controller = new AbortController();
    const listen = (target, name, fn, capture = false) =>
      target.addEventListener(name, fn, { capture, signal: controller.signal });
    const layer = element('div', 'ec-codes');
    const format = formatBar(editor);
    host.append(layer, format.bar);
    const picker = languagePicker(editor, host, listen);
    const images = imageWidths(host, listen, schedule);
    let prefs;
    let frame;
    let refreshCode = true;
    function live() {
      return host.isConnected && !controller.signal.aborted && window.editor === editor;
    }
    function schedule(codes = true) {
      if (codes) refreshCode = true;
      if (frame || !host.isConnected || controller.signal.aborted) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        if (!live()) return;
        const view = editor.getCurrentModeEditor().view;
        format.update(view, prefs.floating && !document.body.classList.contains('focus-mode'));
        if (refreshCode) drawCodes(editor, layer, picker, prefs);
        refreshCode = false;
      });
    }
    function refresh() {
      prefs = {
        pairs: setting('pairs') !== 'off', paste: setting('paste') || 'native',
        floating: setting('floating') !== 'off', numbers: setting('lineNumbers') === 'on',
        wrap: setting('wrap') === 'on'
      };
      host.classList.add('ec-active');
      host.classList.toggle('ec-wrap', prefs.wrap);
      host.classList.toggle('ec-numbered', prefs.numbers);
      schedule();
    }
    function hide() {
      picker.close();
      images.menu.hidden = true;
      format.bar.hidden = true;
      layer.replaceChildren();
      schedule();
    }
    function invalidateCodes() {
      // A view can be replaced while requestAnimationFrame is throttled.
      // Retire its controls synchronously so they never cover another block.
      layer.replaceChildren();
      schedule();
    }
    for (const { view } of [editor.mdEditor, editor.wwEditor]) {
      listen(view.dom, 'keydown', (event) => {
        if (live()) typePair(view, event, prefs.pairs);
      }, true);
      listen(view.dom, 'paste', (event) => {
        if (live()) paste(editor, view, event, prefs.paste);
      }, true);
    }
    // Toast UI already provides row, column, alignment and deletion commands.
    // Keep its table menu visible instead of opening a second menu over it.
    const ww = editor.wwEditor.view;
    listen(ww.dom, 'contextmenu', (event) => {
      const cell = event.target.closest('td,th');
      if (!cell || !live() || !ww.editable) return;
      const paragraph = cell.querySelector('p');
      if (paragraph && !ww.state.selection.$anchorCell &&
          !cell.contains(ww.domAtPos(ww.state.selection.from).node)) {
        editor.setSelection(ww.posAtDOM(paragraph, 0));
      }
    }, true);
    listen(ww.dom, 'contextmenu', (event) => {
      if (!event.defaultPrevented || !event.target.closest('td,th')) return;
      event.stopPropagation();
      requestAnimationFrame(() => {
        if (!live()) return;
        const menu = host.querySelector('.toastui-editor-context-menu');
        if (!menu?.offsetHeight) return;
        menu.style.left = Math.max(5, Math.min(innerWidth - menu.offsetWidth - 6, event.clientX)) + 'px';
        menu.style.top = Math.max(5, Math.min(innerHeight - menu.offsetHeight - 6, event.clientY)) + 'px';
      });
    });
    listen(host, 'scroll', (event) => {
      if (!event.target.closest?.('.ec-languages')) hide();
    }, true);
    listen(host, 'load', (event) => { if (event.target.tagName === 'IMG') schedule(); }, true);
    listen(window, 'resize', () => { if (live()) hide(); });
    listen(host, 'focusin', () => schedule(false));
    listen(host, 'focusout', () => schedule(false));
    listen(document, 'selectionchange', () => schedule(false));
    const observer = new ResizeObserver(schedule);
    observer.observe(host);
    const stateObserver = new MutationObserver(schedule);
    stateObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['lang', 'style'] });
    stateObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    stateObserver.observe(host, { attributes: true, attributeFilter: ['data-mermaid-rendered'], subtree: true });
    editor.on('change', invalidateCodes);
    editor.on('changeMode', hide);
    editor.on('closePopup', hide);
    editor.on('afterPreviewRender', schedule);
    editor.on('destroy', () => {
      controller.abort();
      cancelAnimationFrame(frame);
      observer.disconnect();
      stateObserver.disconnect();
      picker.dispose();
      layer.remove();
      format.bar.remove();
      images.menu.remove();
      images.style.remove();
      host.classList.remove('ec-active', 'ec-wrap', 'ec-numbered');
      instances.delete(editor);
    });
    instances.set(editor, { refresh });
    refresh();
  }

  return { install, refresh: () => instances.get(window.editor)?.refresh() };
})();
