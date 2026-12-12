'use strict';

// Use the production renderer. Simulate clipboard events without touching the
// user's system clipboard or settings, and run in a hidden, isolated profile.
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'md-reader-comfort-')));
app.commandLine.appendSwitch('disable-gpu');
ipcMain.handle('theme:getSystem', () => 'light');
ipcMain.handle('prefs:getAll', () => ({ theme: 'light', autoSave: false }));
ipcMain.handle('backup:take', () => null);
ipcMain.handle('recent:get', () => []);
ipcMain.handle('startup:takeDocument', () => ({ canceled: true }));
ipcMain.handle('directory:listForDocument', () => ({ rootPath: 'C:\\fixture', entries: [], truncated: false }));

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const timeout = setTimeout(() => { console.error('Editing comfort timed out'); app.exit(1); }, 45000);
app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false, width: 1100, height: 760,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
      backgroundThrottling: false, offscreen: true
    }
  });
  const wc = win.webContents;
  const errors = [];
  wc.on('console-message', (_event, level, message) => {
    if (level >= 3) errors.push(message);
  });
  await win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  const run = (fn, ...args) => wc.executeJavaScript('(' + fn + ')(...' + JSON.stringify(args) + ')');
  async function until(check) {
    for (let i = 0; i < 100; i++) {
      if (await run(check)) return;
      await wait(30);
    }
    assert.fail(String(check) + ' timed out. ' + errors.join(' '));
  }
  await until(() => !!window.editor && !!document.querySelector('.ec-format'));
  const prefs = (obj) => run((values) => {
    for (const [key, value] of Object.entries(values)) localStorage.setItem('md-reader.' + key, value);
    EditingComfort.refresh();
  }, obj);
  const load = async (text, from = 1, to = from) => {
    await run((s, a, b) => {
      editor.setMarkdown(s, false);
      editor.setSelection(a, b);
      editor.focus();
    }, text, from, to);
    await wait(75);
  };
  const key = (value, composing = false) => run((key, isComposing) => {
    const event = new KeyboardEvent('keydown', { key, isComposing, bubbles: true, cancelable: true });
    editor.getCurrentModeEditor().view.dom.dispatchEvent(event);
    return event.defaultPrevented;
  }, value, composing);
  const paste = (text, html = '') => run((plain, rich) => {
    const data = new DataTransfer();
    data.setData('text/plain', plain);
    if (rich) data.setData('text/html', rich);
    const event = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true });
    editor.getCurrentModeEditor().view.dom.dispatchEvent(event);
  }, text, html);
  const md = () => run(() => editor.getMarkdown());
  const model = () => run(() => editor.getCurrentModeEditor().view.state.doc.textContent);

  const original = '前文\n\n正文\n';
  await run((s) => window.loadContent('C:/fixture/test.md', s, 'file:///C:/fixture/'), original);
  await prefs({ paste: 'markdown' });
  await run(() => { editor.setSelection(3, 3); editor.focus(); });
  await key('[');
  assert.equal(await md(), '前文[]\n\n正文\n');
  await run(() => editor.exec('undo'));
  assert.equal(await md(), original);
  await paste('**新**');
  assert.equal(await md(), '前文**新**\n\n正文\n');
  await run(() => editor.exec('undo'));
  assert.equal(await md(), original);

  await load('');
  assert.equal(await key('(', true), false);
  assert.equal(await key('('), true);
  await key('[');
  assert.equal(await model(), '([])');
  await key('Backspace');
  await key(')');
  assert.deepEqual(await run(() => editor.getSelection()), [3, 3]);
  assert.equal(await model(), '()');
  await prefs({ pairs: 'off' });
  assert.equal(await key('('), false);
  await prefs({ pairs: 'on' });

  for (const [mode, expected] of [['native', '甲**粗体**乙'], ['plain', '甲**粗**乙'], ['markdown', '甲**粗**乙']]) {
    await prefs({ paste: mode });
    await load('甲乙', 2);
    await paste('**粗**', '<b>粗体</b>');
    assert.equal(mode === 'plain' ? await model() : await md(), expected);
  }
  await load('');
  await paste('# 标题\n\n甲  \n乙\n\n\n丙\n');
  assert.equal(await md(), '# 标题\n\n甲  \n乙\n\n\n丙\n');
  await load('');
  await paste('---\ntitle: 甲\n---\n\n正文');
  assert.equal(await md(), '---\ntitle: 甲\n---\n\n正文');
  await load('');
  await paste('\tline1\n\tline2');
  assert.equal(await run(() => editor.wwEditor.view.state.doc.firstChild.type.name), 'codeBlock');
  await load('~~~js\nx\n~~~', 2);
  await paste('**原文**\nA\tB\n1\t2');
  assert.equal(await model(), 'x**原文**\nA\tB\n1\t2');

  await prefs({ paste: 'native' });
  await load('');
  await paste('姓名\t成绩\r\n甲\t80|90\r\n', '<table></table>');
  assert.equal((await md()).trim(), '| 姓名 | 成绩 |\n| --- | --- |\n| 甲 | 80\\|90 |');
  await load('前文\n\n| A | B |\n| --- | --- |\n| C | D |\n\n后文');
  await run(() => {
    editor.wwEditor.view.dom.querySelector('td p').dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true, cancelable: true, clientX: 420, clientY: 380
    }));
  });
  await until(() => !!document.querySelector('.toastui-editor-context-menu .add-row-down')?.offsetHeight);
  await run(() => document.querySelector('.toastui-editor-context-menu .add-row-down').click());
  assert.match(await md(), /\| C \| D \|\n\|  \|  \|/);

  await load('甲乙', 1, 3);
  await until(() => !!document.querySelector('.ec-format:not([hidden])'));
  await run(() => document.querySelector('.ec-bold').click());
  assert.equal(await md(), '**甲乙**');
  await prefs({ floating: 'off', lineNumbers: 'on', wrap: 'on' });
  await until(() => document.querySelector('.ec-format').hidden);
  await load('~~~js\n' + 'word '.repeat(60) + '\n\nlast\n~~~');
  await until(() => document.querySelectorAll('.ec-numbers span').length === 3);
  assert.ok(await run(() => {
    const ys = Array.from(document.querySelectorAll('.ec-numbers span'), (el) => el.getBoundingClientRect().top);
    return ys[1] - ys[0] > 35 && ys[2] - ys[1] > 14;
  }));
  await run(() => {
    document.querySelector('.ec-language').click();
    const input = document.querySelector('.ec-languages[open] input');
    input.value = 'pyth';
    input.dispatchEvent(new Event('input'));
    document.querySelector('.ec-choices button').click();
  });
  assert.match(await md(), /^\x60\x60\x60python\n/);
  await run(() => document.getElementById('read-only').click());
  await until(() => !!document.querySelector('.ec-language:disabled'));
  const before = await md();
  await key('(');
  await paste('changed');
  assert.equal(await md(), before);
  await run(() => document.getElementById('exit-read-only').click());

  // A hidden Mermaid source is not a visible code block. Previous controls
  // must be detached before the next frame, even in a throttled window.
  assert.equal(await run(() => {
    editor.setMarkdown('~~~mermaid\ngraph TD\nA-->B\n~~~', false);
    return document.querySelector('.ec-codes').childElementCount;
  }), 0);
  await until(() => !!document.querySelector('.mermaid-wysiwyg-preview svg'));
  assert.equal(await run(() => document.querySelector('.ec-codes').childElementCount), 0);

  const image = '![logo](../build/icon.png)';
  await load(image);
  assert.ok(await run(() => {
    const img = editor.wwEditor.view.dom.querySelector('img[src]');
    img.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    document.querySelector('.ec-image-menu button:nth-of-type(2)').click();
    return Math.abs(img.offsetWidth - img.parentNode.clientWidth / 2) < 2;
  }));
  assert.equal(await md(), image);
  await load('~~~js\nx\n~~~');
  await until(() => !!document.querySelector('.ec-language'));
  assert.equal(await run(() => {
    editor.changeMode('markdown');
    return document.querySelectorAll('.ec-language').length;
  }), 0);
  await load('甲乙', [1, 1], [1, 3]);
  await key('[');
  assert.equal(await md(), '[甲乙]');
  await load('    abc', [1, 5]);
  await key('Backspace');
  assert.equal(await md(), 'abc');
  await load('', [1, 1]);
  await paste('A\tB\r\n1\t2\r\n');
  assert.equal(await md(), '| A | B |\n| --- | --- |\n| 1 | 2 |');
  await load('~~~js\nx\n~~~', [2, 2]);
  await prefs({ paste: 'markdown' });
  await paste('A\tB\n1\t2');
  assert.equal(await md(), '~~~js\nxA\tB\n1\t2\n~~~');
  await run(() => EditingComfort.install(editor));
  assert.equal(await run(() => document.querySelectorAll('.ec-format').length), 1);
  await run(() => {
    window.oldHost = editor.options.el;
    window.loadContent('C:/fixture/next.md', 'next', 'file:///C:/fixture/');
  });
  await until(() => !window.oldHost.classList.contains('ec-active'));
  assert.equal(await run(() => !!window.oldHost.querySelector('.ec-format')), false);
  assert.equal(await run(() => document.querySelectorAll('.ec-format').length), 1);
  assert.deepEqual(errors, []);
  win.destroy();
  clearTimeout(timeout);
  console.log('Editing comfort OK: pairing, IME guard, paste, tables, selection, code blocks and read only.');
  app.exit(0);
}).catch((error) => { console.error(error); app.exit(1); });
