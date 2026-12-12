'use strict';

// File snapshots, view-only transitions and explicit overwrite with the real renderer.
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'md-reader-source-')));
app.commandLine.appendSwitch('disable-gpu');
ipcMain.handle('theme:getSystem', () => 'light');
ipcMain.handle('prefs:getAll', () => ({ theme: 'system', windowBounds: null, zoomLevel: 0 }));
ipcMain.on('prefs:set', () => {});
ipcMain.handle('backup:take', () => null);
ipcMain.handle('recent:get', () => []);
ipcMain.handle('startup:takeDocument', () => ({ canceled: true }));
ipcMain.handle('directory:listForDocument', () => ({ rootPath: 'C:\\t', rootName: 't', entries: [], truncated: false }));

const saves = [];
let samePathSelected = false;
const disk = { filePath: 'C:\\t\\notes.md', baseUrl: 'file:///C:/t/', content: '外部版本', version: 'disk-v2' };
ipcMain.handle('file:openPath', (_event, filePath) => ({ ...disk, filePath }));
ipcMain.handle('directory:search', (_event, query) => ({
  hits: [{ filePath: 'C:/t/docs/匹配.md', relativePath: 'docs/匹配.md', line: 1, text: '外部版本 ' + query }],
  truncated: false
}));
ipcMain.handle('file:save', (_event, filePath, content, options) => {
  if (!filePath && options.copyOnly) {
    samePathSelected = true;
    return { reviewRequired: true };
  }
  saves.push({ filePath, content, options });
  return { filePath: filePath || 'C:\\t\\copy.md', baseUrl: disk.baseUrl };
});
ipcMain.handle('document:confirmReplace', () => 'discard');
const errors = [];
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const timeout = setTimeout(() => { console.error('Source protection test timed out'); app.exit(1); }, 60000);

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false, width: 1100, height: 760,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
      backgroundThrottling: false, offscreen: true
    }
  });
  win.webContents.setBackgroundThrottling(false);
  win.webContents.on('console-message', (_event, level, message) => {
    if (level >= 2 && !/TextSelection endpoint/.test(message)) errors.push(message);
  });
  await win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  await wait(400);
  const run = (fn) => win.webContents.executeJavaScript(`(${fn.toString()})()`);

  const wc = win.webContents;
  const evaluate = (source) => wc.executeJavaScript(source);
  const load = (content) => evaluate('loadContent("C:/t/notes.md", ' + JSON.stringify(content) + ', "file:///C:/t/")');
  const state = () => run(() => ({ ...editor.sourceState.snapshot(), isDirty, auto: !!autoSaveTimer }));
  await run(() => { setAutoSaveEnabled(true); toggleEditMode(); });
  for (const sample of [
    '第一行  \n第二行\n\n\n\n末尾\n',
    '---\ntitle: 你好\n---\n\n正文\n',
    '\n\n正文\n\n',
    '- [ ] a\n- [x] b\n',
    '甲\n\n    code()\n',
    '# 标题\n正文\n\n\n## 第二段\n'
  ]) {
    await load(sample);
    await run(() => toggleEditMode());
    await wait(90);
    assert.deepEqual(await state(), { text: sample, original: sample, isDirty: false, review: false, auto: false });
    assert.equal(await run(() => saveFile(false)), true);
    await run(() => toggleEditMode());
    assert.equal(await run(() => editor.getMarkdown()), sample);
    assert.equal((await state()).isDirty, false);
  }
  assert.deepEqual(saves, [], 'A clean save should not touch the file');
  for (const mode of ['markdown', 'wysiwyg']) {
    await evaluate('editor.changeMode(' + JSON.stringify(mode) + ')');
    await load('甲乙');
    for (let i = 0; i < 2; i++) {
      await run(() => { editor.insertText('输入'); editor.exec('undo'); });
      assert.equal((await state()).text, '甲乙', 'The first undo must not clear the file');
      await run(() => toggleEditMode());
    }
  }
  await run(() => editor.changeMode('markdown'));
  await run(() => { editor.insertText('本地修改'); });
  const before = await state();
  assert.equal(before.isDirty, true);
  await run(() => { toggleEditMode(); toggleEditMode(); });
  assert.equal((await state()).text, before.text);
  await run(() => { toggleEditMode(); document.getElementById('read-only').click(); });
  const locked = await state();
  await run(() => { editor.insertText('禁止'); editor.exec('bold'); });
  assert.equal((await state()).text, locked.text);
  await run(() => { toggleEditMode(); editor.insertText('禁止'); });
  assert.equal((await state()).text, locked.text);
  await run(() => { document.getElementById('exit-read-only').click(); editor.insertText('允许'); });
  assert.ok((await state()).text.includes('允许'));
  wc.send('file:externalChanged', 'modified');
  await wait(150);
  assert.equal((await state()).auto, false);
  await run(() => { editor.insertText('继续编辑'); });
  await wait(2200);
  assert.equal(saves.length, 0, 'External change must pause automatic saves');
  assert.equal(await run(() => document.getElementById('document-warning').hidden), false);
  for (const action of ['cancel', 'save']) {
    if (action === 'cancel') {
      await run(() => document.getElementById('save-copy').click());
    } else {
      await run(() => document.getElementById('review-changes').click());
    }
    for (let i = 0; i < 60 && !await evaluate('document.getElementById("comparison").open'); i++) await wait(25);
    assert.ok(await evaluate('document.getElementById("comparison").open'));
    assert.ok(samePathSelected, 'Choosing the original path in Save As must require review');
    assert.match(await evaluate('document.getElementById("prior-text").textContent'), /外部版本/);
    await evaluate('document.getElementById("compare-' + action + '").click()');
    await wait(90);
    assert.equal(saves.length, action === 'save' ? 1 : 0);
  }
  assert.equal(saves[0].options.expectedVersion, 'disk-v2');
  assert.equal(saves[0].options.overwrite, true);
  assert.equal((await state()).isDirty, false);
  assert.equal(await run(() => document.getElementById('document-warning').hidden), true);
  await run(() => {
    document.getElementById('btn-search-folder').click();
    const input = document.getElementById('folder-query');
    input.value = '版本';
    input.dispatchEvent(new Event('input'));
  });
  await wait(450);
  await run(() => document.querySelector('#folder-results button').click());
  await wait(200);
  assert.equal(await run(() => currentFilePath), 'C:/t/docs/匹配.md');
  assert.equal(await run(() => findInputEl.value), '版本');
  await run(() => document.dispatchEvent(new KeyboardEvent('keydown', { altKey: true, key: 'ArrowLeft' })));
  await wait(150);
  assert.equal(await run(() => currentFilePath), 'C:/t/notes.md');
  await run(() => {
    closeFindPanel();
    editor.changeMode('wysiwyg');
    loadContent('C:/t/notes.md', '[打开](docs/child.md)', 'file:///C:/t/');
  });
  await wait(100);
  await run(() => document.querySelector('.toastui-editor-ww-container a[href]').click());
  await wait(180);
  assert.equal(await run(() => currentFilePath), 'C:/t/docs/child.md');
  assert.deepEqual(errors, []);
  win.destroy();
  clearTimeout(timeout);
  console.log('Document protection: round trips, no-op save, read only, conflict pause and versioned confirmation passed.');
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
