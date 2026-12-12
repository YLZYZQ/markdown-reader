'use strict';

// Real renderer and keyboard events. Only the disk/dialog services are mocked.
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'md-reader-lines-')));
app.commandLine.appendSwitch('disable-gpu');
ipcMain.handle('theme:getSystem', () => 'light');
ipcMain.handle('prefs:getAll', () => ({ theme: 'light', autoSave: false }));
ipcMain.handle('backup:take', () => null);
ipcMain.handle('recent:get', () => []);
ipcMain.handle('startup:takeDocument', () => ({ canceled: true }));
ipcMain.handle('directory:listForDocument', () => ({
  rootPath: 'C:\\fixture', rootName: 'fixture', entries: [], truncated: false
}));
const saves = [];
ipcMain.handle('file:save', (_event, filePath, content) => {
  saves.push(content);
  return { filePath, baseUrl: 'file:///C:/fixture/' };
});

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const timeout = setTimeout(() => { console.error('Line editing timed out'); app.exit(1); }, 45000);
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
  const run = (source) => wc.executeJavaScript(source);
  for (let i = 0; i < 100 && !await run('Boolean(window.editor)'); i++) await wait(30);
  const md = () => run('window.editor.getMarkdown()');
  const load = async (text, pos) => {
    await run('window.loadContent("C:/fixture/test.md", ' + JSON.stringify(text) + ', "file:///C:/fixture/")');
    await wait(60);
    if (pos) await run('window.editor.setSelection(' + pos + ',' + pos + '); window.editor.focus()');
    await wait(50);
  };
  const press = async (keyCode, modifiers = []) => {
    for (const type of ['keyDown', 'keyUp']) wc.sendInputEvent({ type, keyCode, modifiers });
    await wait(60);
  };

  // Verify the editable model itself, not just the unedited source snapshot.
  for (const text of [
    '甲 \n乙', '甲  \n乙', '甲\\\n乙', '甲  \n', '\n\n甲\n\n\n\n乙\n\n', '\n\n',
    '> 甲  \n> 乙', '* 甲\\\n    乙',
    '甲<br>乙', '甲<br />\n乙', '甲\n\n<br>\n乙', '甲  \n\n乙',
    '# 标题\n正文\n', '# 标题\n\n正文\n\n## 二级\n\n正文\n', '# 甲\n\n\n乙\n\n\n# 丙\n',
    '---\ntitle: 甲\n---\n\n正文\n'
  ]) {
    await load(text);
    assert.equal(await md(), text);
    await run("editor.changeMode('markdown')");
    assert.equal(await md(), text);
    await run("editor.changeMode('wysiwyg')");
    assert.equal(await md(), text);
    assert.equal(await run('isDirty'), false);
  }
  await run('saveFile(false)');
  assert.equal(saves.length, 0, 'view changes must not trigger a disk rewrite');

  const firstBlock = () => run('editor.wwEditor.view.state.doc.firstChild.type.name');
  assert.equal(await firstBlock(), 'frontMatter');
  for (const plain of ['---\n正文\n\n# 文章', '---\ntitle: 未闭合\n\n# 文章', '---\n\n正文\n\n---\n\n# 文章']) {
    await load(plain);
    assert.equal(await firstBlock(), 'thematicBreak', 'metadata detection must be local to the file');
    assert.equal(await run('editor.wwEditor.view.dom.querySelector("h1").textContent'), '文章');
    await run("editor.changeMode('markdown')");
    assert.equal(await md(), plain);
    await run("editor.changeMode('wysiwyg')");
  }
  const yaml = '---\ntitle: 甲\n# 注释\ntags:\n  - 乙\n---\n# 文章\n\n正文\n';
  await load(yaml);
  assert.equal(await firstBlock(), 'frontMatter');
  assert.equal(await md(), yaml);
  assert.deepEqual(await run('extractOutline(editor.getMarkdown())'), [{ level: 1, text: '文章', line: 7 }]);
  await run("editor.changeMode('markdown'); editor.setSelection([2,8],[2,9]); editor.replaceSelection('新')");
  await run("editor.changeMode('wysiwyg')");
  assert.equal(await firstBlock(), 'frontMatter');
  assert.equal(await md(), yaml.replace('甲', '新'));

  await load('甲乙', 2);
  await press('Enter', ['shift']);
  assert.equal(await md(), '甲  \n乙');
  await run("editor.exec('undo')");
  assert.equal(await md(), '甲乙', 'first undo must not erase the initial document');
  await run("editor.exec('redo')");
  assert.equal(await md(), '甲  \n乙');
  await press('Enter');
  assert.equal(await md(), '甲  \n\n乙');
  await press('Backspace');
  assert.equal(await md(), '甲  \n乙');
  await press('Backspace');
  assert.equal(await md(), '甲乙');

  for (let i = 1; i <= 3; i++) {
    await press('Enter');
    assert.equal(await md(), '甲' + '\n'.repeat(i) + '乙');
  }
  const offsets = await run('[...editor.wwEditor.view.dom.children].map(node => node.offsetTop)');
  assert.equal(offsets.length, 4);
  assert.ok(offsets[3] - offsets[0] < 100, 'default gaps must count empty lines only once');
  await run('saveFile(false)');
  assert.deepEqual(saves, ['甲\n\n\n乙']);
  await load(saves[0], 8);
  assert.equal(await md(), saves[0]);
  for (let i = 2; i >= 0; i--) {
    await press('Backspace');
    assert.equal(await md(), '甲' + '\n'.repeat(i) + '乙');
  }
  await load('甲', 2);
  await press('Enter');
  await run('saveFile(false)');
  assert.equal(saves[1], '甲\n');
  await load(saves[1]);
  assert.equal(await run('editor.wwEditor.view.state.doc.childCount'), 2);

  // Block-specific editing stays with Toast UI.
  await load('# 标题', 3);
  await press('Enter');
  assert.equal(await run('editor.wwEditor.view.state.selection.$from.parent.type.name'), 'paragraph');
  await load('* 甲', 4);
  await press('Enter');
  assert.equal(await md(), '* 甲\n* ');
  await press('Enter');
  assert.equal(await run('editor.wwEditor.view.state.selection.$from.depth'), 1);
  await load('> 甲', 3);
  await press('Enter');
  assert.match(await md(), /^> 甲\n> /);
  await load('~~~\n甲乙\n~~~', 2);
  await press('Enter', ['shift']);
  assert.equal(await run('editor.wwEditor.view.state.doc.firstChild.textContent'), '甲\n乙');
  await load('| 甲 | 乙 |\n| --- | --- |\n| 丙 | 丁 |');
  assert.equal(await run('editor.wwEditor.view.dom.querySelectorAll("td").length'), 2);
  await load('甲乙', 2);
  await run("editor.changeMode('markdown'); editor.setSelection([1,2],[1,2]); editor.focus()");
  await wait(100);
  await press('Enter');
  assert.equal(await md(), '甲\n乙');
  assert.deepEqual(errors, []);
  win.destroy();
  clearTimeout(timeout);
  console.log('Line editing OK: hard breaks, empty lines, mode switches, undo, save/reopen and block shortcuts.');
  app.exit(0);
}).catch((error) => { console.error(error); app.exit(1); });
