'use strict';

// Actual main process, preload, renderer and filesystem, with a temporary profile and documents.
const { app, BrowserWindow, dialog } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { loadLibrary } = require('../lib/library');

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'md-library-'));
const profile = path.join(base, 'profile');
const first = path.join(base, '项目一');
const second = path.join(base, '项目二');
for (const folder of [profile, first, second]) fs.mkdirSync(folder);
const doc = path.join(first, '操作说明.md');
const outside = path.join(second, '记录.md');
fs.writeFileSync(doc, '# 使用说明\n\n查找示例');
fs.writeFileSync(outside, '查找示例');
fs.writeFileSync(path.join(first, '.private.md'), 'hidden');
fs.writeFileSync(path.join(profile, 'preferences.json'), '{"updateCheckEnabled":false}');
app.setPath('userData', profile);
app.commandLine.appendSwitch('disable-gpu');
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [first] });
process.argv = [process.execPath];
require('../main');

const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const timeout = setTimeout(() => { console.error('Library timed out'); app.exit(1); }, 45000);
app.whenReady().then(async () => {
  const win = BrowserWindow.getAllWindows()[0];
  const wc = win.webContents;
  wc.setBackgroundThrottling(false);
  const run = source => wc.executeJavaScript(source);
  async function until(source) {
    for (let i = 0; i < 100; i++) {
      if (await run(source)) return;
      await wait(50);
    }
    throw new Error('Library condition failed: ' + source);
  }
  if (wc.isLoading()) await new Promise(resolve => wc.once('did-finish-load', resolve));
  await until('Boolean(window.editor && window.Library && window.PersonalTabs)');
  const folder = JSON.stringify(first);
  const file = JSON.stringify(doc);
  const before = await run('window.api.libraryScan({root:' + folder + '})');
  assert.ok(before.error);
  assert.equal(await run('window.Library.dropFolder(' + folder + ')'), false, 'A string cannot authorize a new folder');
  assert.ok((await run('window.api.libraryFavorite(' + file + ')')).error, 'Favorite must be active');
  await run('window.Library.open(); document.getElementById("library-add").click()');
  await until('document.querySelector("#library-results strong")?.textContent === "操作说明.md"');
  assert.equal(await run('document.querySelectorAll("#library-results button").length'), 1);
  await run('document.querySelector("#library-results button").click()');
  await until('currentFilePath === ' + file);
  await run('document.dispatchEvent(new KeyboardEvent("keydown",{ctrlKey:true,code:"KeyD",bubbles:true,cancelable:true}))');
  await until('document.querySelector("#library-pins button")?.title === ' + file);
  const state = loadLibrary(path.join(profile, 'library.json'));
  assert.deepEqual(state, { projects: [{ root: first, last: doc }], favorites: [doc] });
  await run('document.getElementById("tab-outline").click();window.Library.update(currentFilePath)');
  assert.equal(await run('document.getElementById("library-pins").hidden'), true);
  await run('document.getElementById("tab-files").click()');

  // Chromium generates a trusted directory drop; no external drag or system clipboard is required.
  wc.debugger.attach('1.3');
  try {
    const data = { items: [], files: [second], dragOperationsMask: 1 };
    for (const type of ['dragEnter', 'dragOver', 'drop']) {
      await wc.debugger.sendCommand('Input.dispatchDragEvent', { type, x: 300, y: 180, data });
    }
  } finally { wc.debugger.detach(); }
  await until('document.getElementById("library").open && document.querySelector("#library-results strong")?.textContent === "记录.md"');
  assert.equal(await run('window.Library.dropFolder(' + JSON.stringify(second) + ')'), false, 'Consumed drag cannot be reused');
  const hits = await run('window.api.libraryScan({text:"查找示例"})');
  assert.deepEqual(hits.files.map(h => h.path).sort(), [outside, doc].sort());
  assert.equal(hits.files.find(h => h.path === doc).line, 3);
  await run(`(() => {
    document.querySelector('#library-projects button').click();
    const field = document.getElementById('library-field');
    field.value = 'text';
    field.dispatchEvent(new Event('change'));
    const search = document.getElementById('library-query');
    search.value = '查找示例';
    search.dispatchEvent(new Event('input'));
  })()`);
  await until('document.querySelectorAll("#library-results button").length === 2 && document.getElementById("library-results").textContent.includes("查找示例")');
  await run('document.getElementById("library-close").click()');
  await run('document.dispatchEvent(new KeyboardEvent("keydown",{ctrlKey:true,code:"KeyP",bubbles:true,cancelable:true}))');
  await until('document.querySelectorAll("#library-results button").length === 2');
  await run('const query = document.getElementById("library-query");query.value="作明";query.dispatchEvent(new Event("input"))');
  assert.equal(await run('document.querySelectorAll("#library-results button").length'), 1);
  await run('query.dispatchEvent(new KeyboardEvent("keydown", {key:"Enter", isComposing:true, bubbles:true}))');
  assert.equal(await run('document.getElementById("library").open'), true);
  await run('query.value="记录";query.dispatchEvent(new Event("input"));query.dispatchEvent(new KeyboardEvent("keydown", {key:"Enter",bubbles:true}))');
  await until('currentFilePath === ' + JSON.stringify(outside));
  await run('window.Library.open()');
  await run('document.querySelectorAll("#library-projects div")[3].firstChild.click()');
  await until('document.getElementById("library-resume").title === ' + file);
  await run('document.getElementById("library-resume").click()');
  await until('currentFilePath === ' + file);
  await run('window.api.libraryUnpin(' + folder + ')');
  assert.ok((await run('window.api.libraryScan({root:' + folder + '})')).error);
  assert.equal(fs.readFileSync(doc, 'utf8'), '# 使用说明\n\n查找示例');
  assert.equal(await run('document.getElementById("filename").classList.contains("dirty")'), false);
  clearTimeout(timeout);
  console.log('Library OK: trusted folder drop, permissions, favorites, project resume, full-text and quick open.');
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
