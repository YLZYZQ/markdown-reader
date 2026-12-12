'use strict';

const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'md-reader-math-')));
app.commandLine.appendSwitch('disable-gpu');
ipcMain.handle('theme:getSystem', () => 'light');
ipcMain.handle('prefs:getAll', () => ({ theme: 'light' }));
ipcMain.handle('backup:take', () => null);
ipcMain.handle('recent:get', () => []);
ipcMain.handle('startup:takeDocument', () => ({ canceled: true }));
ipcMain.handle('directory:listForDocument', () => ({ rootPath: 'C:/t', rootName: 't', entries: [] }));

const source = [
  '```text\n$$\n```',
  '示例 `$$`，公式 $E=mc^2$，还有 $x_1+x_2$。',
  '$$\n\\frac{x_1}{y^2}\n$$',
  '$$a^2+b^2=c^2$$',
  '`$inline$`', '```text\n$code$\n```',
  '$5 and $10', '\\$escaped$', '$\\unknown{bad}$', '$\\href{https://example.org}{link}$'
].join('\n\n');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const timeout = setTimeout(() => { console.error('Math rendering timed out'); app.exit(1); }, 45000);

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false, width: 1100, height: 760,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'), contextIsolation: true,
      nodeIntegration: false, sandbox: true, backgroundThrottling: false, offscreen: true
    }
  });
  const run = (fn, arg) => win.webContents.executeJavaScript('(' + fn.toString() + ')(' + JSON.stringify(arg) + ')');
  const load = name => win.loadFile(path.join(__dirname, '..', 'renderer', name + '.html'));
  const inspect = selector => run(sel => {
    const root = document.querySelector(sel);
    return {
      tex: [...root.querySelectorAll('math annotation')].map(el => el.textContent),
      blocks: root.querySelectorAll('.paper-math-block math').length,
      fractions: root.querySelectorAll('mfrac').length,
      blocked: root.querySelectorAll('code math, pre math, .paper-math a, .paper-math img').length,
      sourceFallback: root.textContent.includes('\\unknown') && root.textContent.includes('\\href'),
      visible: [...root.querySelectorAll('math')].every(el => el.getBoundingClientRect().width > 0)
    };
  }, selector);
  const expected = {
    tex: ['E=mc^2', 'x_1+x_2', '\\frac{x_1}{y^2}', 'a^2+b^2=c^2'],
    blocks: 2, fractions: 1, blocked: 0, sourceFallback: true, visible: true
  };
  await load('index');
  await wait(400);
  await run(text => {
    window.loadContent(null, text, null);
    window.editor.changeMode('wysiwyg');
    window.beforeMath = window.editor.wwEditor.view.state;
    window.DocumentTools.updateReadOnly(window.editor, true);
  }, source);
  await wait(300);
  assert.deepEqual(await inspect('#editor .toastui-editor-ww-container .ProseMirror'), expected, 'read-only');
  assert.equal(await run(() => {
    const state = window.editor.wwEditor.view.state;
    return state.doc === window.beforeMath.doc && state.selection.eq(window.beforeMath.selection)
      && state.history$ === window.beforeMath.history$;
  }), true, 'read-only math must preserve the document, selection and undo history');
  assert.equal(await run(() => window.editor.sourceState.snapshot().text), source);
  await run(() => window.DocumentTools.updateReadOnly(window.editor, false));
  assert.equal(await run(() => document.querySelectorAll('#editor .ProseMirror .paper-math').length), 0);
  await run(() => {
    window.editor.insertText('undo');
    window.editor.exec('undo');
    window.editor.changeMode('markdown');
  });
  await wait(450);
  assert.equal(await run(() => window.editor.getMarkdown()), source, 'undo and switching modes retain original source');
  assert.deepEqual(await inspect('#editor .toastui-editor-md-preview'), expected, 'preview');
  await run(() => window.PaperMath.schedule(window.editor));
  await wait(100);
  assert.deepEqual(await inspect('#editor .toastui-editor-md-preview'), expected, 'repeat rendering');
  await run(() => {
    window.editor.setSelection([1, 1], [1, 1]);
    window.editor.insertText('$ab$ and $a*b$\n\n');
  });
  await wait(500);
  assert.deepEqual((await inspect('#editor .toastui-editor-md-preview')).tex, ['ab', 'a*b', ...expected.tex]);
  assert.equal(await run(() => window.editor.getMarkdown()), '$ab$ and $a*b$\n\n' + source);

  await load('print');
  await run(text => window.setPrintContent(text), source);
  assert.deepEqual(await inspect('.toastui-editor-md-preview'), expected, 'print');
  const html = await run(() => window.buildExportHtmlBody());
  assert.equal((html.match(/<math\b/g) || []).length, 4);
  assert.match(html, /<mfrac>/);
  assert.doesNotMatch(html, /<script|<iframe|<img|<a\b/i);
  assert.ok(html.includes('$inline$') && html.includes('$code$'));
  win.destroy();
  clearTimeout(timeout);
  console.log('Math rendering, source preservation and print/export passed');
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
