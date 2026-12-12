'use strict';

window.DocumentTools = (() => {
  const byId = (id) => document.getElementById(id);
  const labels = {
    'line-spacing': ['正文行距', 'Line spacing'],
    'paragraph-spacing': ['段后间距', 'Paragraph gap'],
    'show-spaces': ['显示空行标记', 'Mark empty lines'],
    'read-only': ['只读模式', 'Read only'],
    'review-changes': ['比较', 'Compare'],
    'reload-document': ['重新加载', 'Reload'],
    'save-copy': ['另存为', 'Save as'],
    'compare-cancel': ['取消', 'Cancel'],
    'compare-save': ['确认覆盖', 'Overwrite file'],
    'compare-right': ['当前编辑', 'Working copy'],
    original: ['转换前的原文', 'Original source'],
    disk: ['磁盘文件', 'On disk'],
    missing: ['文件不可用，请另存为副本。', 'File unavailable. Save a copy instead.'],
    conflict: ['磁盘文件已变化。自动保存已暂停。', 'File changed on disk. Auto-save paused.'],
    conversion: ['格式转换可能改变原文。请先比较，或另存副本。', 'Formatting may change. Compare before saving or save a copy.'],
    unchanged: ['没有需要保存的修改', 'No changes to save'],
    edit: ['退出只读', 'Exit read only'],
    compare: ['检查保存内容', 'Review changes'],
    compareHint: ['从第一处差异开始显示，确认后将替换磁盘文件。', 'Showing the first difference. Confirm to replace the file.']
  };
  const label = (key) => labels[key][document.documentElement.lang === 'en-US' ? 1 : 0];
  let blocked = false;
  let conversion = false;
  let readOnly = false;
  let format = '';
  const handlers = new WeakMap();

  function renderWarning() {
    byId('document-warning').hidden = !(blocked || conversion);
    byId('warning-text').textContent = label(blocked ? 'conflict' : 'conversion');
    byId('reload-document').hidden = !blocked;
  }

  function setWarning(external, review) {
    blocked = Boolean(external);
    conversion = Boolean(review);
    renderWarning();
  }

  function syncFormat(data) {
    if (data) {
      const encoding = data.encoding === 'utf-16be' ? 'UTF-16 BE' : data.encoding === 'utf-16le' ? 'UTF-16 LE' : 'UTF-8';
      const eol = data.eol === '\r\n' ? 'CRLF' : data.eol === '\r' ? 'CR' : 'LF';
      format = encoding + (data.hadBom ? ' BOM' : '') + ' · ' + eol;
    }
    byId('document-format').textContent = format;
    byId('exit-read-only').hidden = !readOnly;
  }

  function language() {
    for (const key of ['line-spacing', 'paragraph-spacing', 'read-only', 'show-spaces']) {
      document.querySelector('label[for="' + key + '"]').textContent = label(key);
    }
    for (const key of ['review-changes', 'reload-document', 'save-copy', 'compare-cancel', 'compare-save', 'compare-right']) {
      byId(key).textContent = label(key);
    }
    byId('exit-read-only').textContent = label('edit');
    renderWarning();
  }

  function updateReadOnly(instance, value = readOnly) {
    readOnly = value;
    byId('read-only').checked = readOnly;
    document.body.classList.toggle('reader-locked', readOnly);
    if (readOnly) byId('find-panel').classList.remove('replace-mode');
    for (const { view } of [instance.wwEditor, instance.mdEditor]) {
      if (readOnly && !handlers.has(view)) {
        const { editable, dispatchTransaction } = view.props;
        handlers.set(view, { editable, dispatchTransaction });
        view.setProps({
          editable: () => false,
          dispatchTransaction(transaction) {
            if (transaction.docChanged && !instance.sourceState?.changing) return;
            if (dispatchTransaction) dispatchTransaction.call(view, transaction);
            else view.updateState(view.state.apply(transaction));
          }
        });
      } else if (!readOnly && handlers.has(view)) {
        view.setProps(handlers.get(view));
        handlers.delete(view);
      }
    }
    syncFormat();
    window.PersonalUI?.syncMode();
    window.PaperMath?.schedule(instance);
  }

  function setup({ review, reload, saveAs }) {
    byId('review-changes').onclick = review;
    byId('reload-document').onclick = reload;
    byId('save-copy').onclick = saveAs;
    byId('read-only').onchange = (event) => updateReadOnly(window.editor, event.target.checked);
    byId('exit-read-only').onclick = () => updateReadOnly(window.editor, false);
    for (const id of ['line-spacing', 'paragraph-spacing', 'show-spaces']) {
      const key = 'md-reader.' + id;
      const el = byId(id);
      const apply = () => {
        if (id === 'show-spaces') document.body.classList.toggle('show-spaces', el.checked);
        else if (id === 'line-spacing') document.documentElement.style.setProperty('--reading-leading', el.value);
        else document.documentElement.style.setProperty('--paragraph-spacing', el.value + 'em');
      };
      try {
        const previous = localStorage.getItem(key);
        if (el.type === 'checkbox') el.checked = previous === 'true';
        else if (Array.from(el.options).some(o => o.value === previous)) el.value = previous;
      } catch (_) { /* unavailable storage */ }
      apply();
      el.onchange = () => {
        apply();
        try { localStorage.setItem(key, el.type === 'checkbox' ? el.checked : el.value); } catch (_) { /* optional */ }
      };
    }
    syncFormat({});
  }

  function compare(before, after, external) {
    const dialog = byId('comparison');
    byId('comparison-title').textContent = label('compare');
    byId('comparison-hint').textContent = label('compareHint');
    byId('compare-left').textContent = label(external ? 'disk' : 'original');
    const oldLines = before.replace(/\r\n?/g, '\n').split('\n');
    const newLines = after.split('\n');
    let index = 0;
    while (index < oldLines.length && oldLines[index] === newLines[index]) index++;
    const render = (id, lines) => {
      const area = byId(id);
      const mark = document.createElement('mark');
      mark.textContent = lines[index] ?? '∅';
      if (!mark.textContent) mark.textContent = '↵';
      area.replaceChildren(lines.slice(0, index).join('\n') + (index ? '\n' : ''), mark,
        '\n' + lines.slice(index + 1).join('\n'));
      area.scrollTop = Math.max(0, mark.offsetTop - 48);
    };
    dialog.returnValue = 'cancel';
    dialog.showModal();
    render('prior-text', oldLines);
    render('working-text', newLines);
    return new Promise((resolve) => dialog.addEventListener('close', () => {
      byId('prior-text').replaceChildren();
      byId('working-text').replaceChildren();
      resolve(dialog.returnValue === 'save');
    }, { once: true }));
  }
  return { setup, language, label, setWarning, syncFormat, syncFormatText(value) { format = value; syncFormat(); }, compare, updateReadOnly,
    get readOnly() { return readOnly; } };
})();
