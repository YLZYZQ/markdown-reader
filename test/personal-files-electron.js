'use strict';

const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'reader-personal-'));
app.setPath('userData', scratch);
app.commandLine.appendSwitch('disable-gpu');
fs.writeFileSync(path.join(scratch, 'preferences.json'), JSON.stringify({ updateCheckEnabled: false }));
const docs = path.join(scratch, 'documents');
fs.mkdirSync(docs);
const file = path.join(docs, '示例 A.md');
const other = path.join(docs, 'other.md');
const original = '---\ntitle: 旧标题\n---\n\n甲  \n乙\n\n\n';
fs.writeFileSync(file, Buffer.from('\ufeff' + original.replace(/\n/g, '\r\n'), 'utf16le'));
fs.writeFileSync(other, 'Other');
process.argv = [process.execPath];
require('../main.js');

const timeout = setTimeout(() => { console.error('Personal files test timed out'); app.exit(1); }, 45000);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(predicate, stage) {
  for (let n = 0; n < 120; n++) {
    const value = await predicate();
    if (value) return value;
    await wait(50);
  }
  throw new Error('Timed out: ' + stage);
}

app.whenReady().then(async () => {
  const win = await until(() => BrowserWindow.getAllWindows().find((entry) => !entry.webContents.isLoading()), 'window');
  win.webContents.setBackgroundThrottling(false);
  const run = (source) => win.webContents.executeJavaScript(source);
  const snap = () => run('editor.sourceState.snapshot().text');
  const open = (target) => run('window.PersonalTabs.open(' + JSON.stringify(target) + ')');
  await until(() => run('Boolean(window.editor && window.PersonalFiles)'), 'editor');
  await wait(200);
  await open(file);
  assert.equal(await snap(), original);
  assert.equal(await run('currentFilePath'), file);
  const saved = '当前正文\n\n';
  await run('editor.changeMode("markdown"); editor.setMarkdown(' + JSON.stringify(saved) + ', false);');
  assert.equal(await run('saveFile()'), true);
  const savedBytes = fs.readFileSync(file);
  assert.deepEqual(savedBytes, Buffer.from('\ufeff' + saved.replace(/\n/g, '\r\n'), 'utf16le'));
  await run('window.PersonalFiles.history()');
  await until(() => run('!!document.querySelector("#personal-history .pf-edited")'), 'highlighted history');
  assert.equal(await run('document.querySelectorAll("#personal-history .pf-side").length'), 2);
  await run('setAutoSaveEnabled(true);document.querySelector("#personal-history .pf-primary").click()');
  assert.equal(await snap(), original);
  assert.equal(await run('isDirty'), true);
  assert.equal(await run('editor.restoredVersion'), true);
  assert.equal(await run('autoSaveTimer === null'), true, 'restoring should not write immediately');
  assert.deepEqual(fs.readFileSync(file), savedBytes);
  await run('setAutoSaveEnabled(false);editor.exec("undo")');
  assert.equal(await snap(), saved);
  await run('localStorage.setItem("md-reader.history", "off");editor.insertText("private")');
  assert.equal(await run('saveFile()'), true);
  assert.equal(await run('(async () => (await window.api.listVersions(currentFilePath)).result.versions.length)()'), 1);

  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const image = await run('window.api.saveImageBlob(currentFilePath, "测试 (1).png", Uint8Array.from(atob("' +
    png + '"), c => c.charCodeAt(0)).buffer)');
  assert.equal(image.error, undefined);
  assert.equal(decodeURIComponent(image.markdownUrl), '示例 A.assets/测试 (1).png');
  const old = path.join(docs, '示例 A.assets', '测试 (1).png');
  const newFile = path.join(docs, '示例 A.assets', '新 名字.png');
  fs.copyFileSync(old, path.join(docs, '示例 A.assets', 'unused.png'));
  const imageText = (url) => [
    '![图](' + url + ' "附注")', '', '![引用][id]', '', '[id]: ' + url, '',
    '<img src="' + url + '?size=1">', '', '![broken](missing.png)', '',
    '~~~', '![literal](' + image.markdownUrl + ')', '~~~', ''
  ].join('\n');
  const initial = imageText(image.markdownUrl);
  await run('editor.setMarkdown(' + JSON.stringify(initial) + ', false);editor.changeMode("wysiwyg")');
  await run('window.PersonalFiles.assets()');
  assert.equal(await run('document.querySelectorAll("#personal-assets .pf-list button").length'), 3);
  await until(() => run('document.querySelector("#personal-assets .pf-image img")?.naturalWidth'), 'local image preview');
  await run('document.querySelector(".pf-rename input").value = "新 名字.png";document.querySelector(".pf-rename button").click()');
  await until(() => run('!document.querySelector("#personal-assets[open]")'), 'rename');
  const newUrl = encodeURIComponent('示例 A.assets') + '/' + encodeURIComponent('新 名字.png');
  assert.equal(await snap(), imageText(newUrl), 'only real image destinations should be replaced');
  assert.deepEqual(fs.readFileSync(old), fs.readFileSync(newFile));
  await run('editor.exec("undo")');
  assert.equal(await snap(), initial, 'a single undo restores all old URLs');
  await open(other);
  assert.equal(await snap(), 'Other');
  const denied = await run('window.api.listVersions(' + JSON.stringify(file) + ')');
  assert.ok(denied.error, 'a parked tab may not be accessed through another active document');
  await open(file);
  assert.equal(await snap(), initial);
  await run('window.PersonalFiles.history()');
  await run('document.querySelector("#personal-history footer button").click();document.querySelector(".pf-danger").click()');
  await until(() => run('document.querySelectorAll("#personal-history .pf-list button").length === 0'), 'clear history');
  assert.ok(fs.existsSync(old) && fs.existsSync(newFile), 'clearing versions must not touch images');
  console.log('Personal files OK: original source, preview, unsaved restore/undo, preferences, image rename, active tabs, selective cleanup.');
  clearTimeout(timeout);
  app.exit(0);
}).catch((error) => { console.error(error); app.exit(1); });
