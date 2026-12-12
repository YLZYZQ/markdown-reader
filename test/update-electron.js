'use strict';

// Run the real main process, preload and UI without contacting GitHub or opening a browser.
const { app, BrowserWindow, Menu, dialog, powerMonitor, shell } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');
const checker = require('../lib/update-checker');
const version = require('../package.json').version;

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'md-reader-updates-'));
const profile = path.join(root, 'data');
fs.mkdirSync(profile);
fs.writeFileSync(path.join(profile, 'preferences.json'), '{"updateCheckEnabled":false}');
process.env.PORTABLE_EXECUTABLE_DIR = root;
app.setPath('userData', profile);
app.getVersion = () => version;
app.commandLine.appendSwitch('disable-gpu');
app.on('browser-window-created', (_event, win) => { win.show = () => {}; });
process.argv = [process.execPath];

const requests = [];
const messages = [];
const opened = [];
const originalDelay = checker.nextUpdateDelay;
let dueAfterSleep = false;
let nextDelay;
checker.nextUpdateDelay = (lastCheckAt, failedAt) => {
  const now = dueAfterSleep ? lastCheckAt + 25 * 3600000 : Date.now();
  nextDelay = originalDelay(lastCheckAt, failedAt, now);
  return nextDelay;
};
checker.fetchLatestRelease = () => new Promise((resolve, reject) => {
  requests.push({ succeed: tag => resolve(checker.extractLatestRelease({ tag_name: tag })), reject });
});
dialog.showMessageBox = async (...args) => {
  messages.push(args.at(-1));
  return { response: messages.length === 1 ? 1 : 0 };
};
shell.openExternal = async url => { opened.push(url); };
require('../main');

async function until(check, description) {
  for (let i = 0; i < 200; i++) {
    if (await check()) return;
    await wait(50);
  }
  assert.fail('Timed out waiting for ' + description);
}

const timeout = setTimeout(() => { console.error('Update regression timed out'); app.exit(1); }, 35000);
app.whenReady().then(async () => {
  const win = BrowserWindow.getAllWindows()[0];
  const wc = win.webContents;
  wc.setBackgroundThrottling(false);
  if (wc.isLoading()) await new Promise(resolve => wc.once('did-finish-load', resolve));
  const run = source => wc.executeJavaScript(source);
  const prefs = () => run('window.api.getPreferences()');
  const click = selector => run(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const status = () => run('document.getElementById("pref-update-status")?.textContent');
  const toggle = () => Menu.getApplicationMenu().items.find(item => item.label === '帮助')
    .submenu.items.find(item => item.label === '自动检查更新');
  async function settings() {
    await run('window.PersonalUI.settings()');
    await click('#preferences nav button:last-child');
    await until(() => run('Boolean(document.getElementById("pref-updateCheckEnabled"))'), 'update settings');
  }
  await until(() => run('Boolean(window.editor && document.getElementById("btn-more").onclick)'), 'editor');
  if (process.platform !== 'darwin') {
    assert.equal(win.isMenuBarAutoHide(), false);
    assert.equal(win.isMenuBarVisible(), true, 'The Help menu must be visible without pressing Alt');
  }
  await settings();
  await until(async () => (await run('document.querySelector("#preferences main").textContent')).includes('v' + version), 'version');
  assert.equal((await prefs()).updateCheckEnabled, false);
  assert.equal(toggle().checked, false);

  // Re-enabling an overdue check must lead to a prompt without any manual request.
  await click('#pref-updateCheckEnabled');
  await until(() => requests.length === 1, 'automatic request');
  assert.equal(toggle().checked, true);
  await until(async () => /检查中|正在检查/.test(await status()), 'checking indicator');
  requests[0].succeed('v99.0.0');
  await until(async () => messages.length === 1 && /成功/.test(await status()), 'automatic update notice');
  assert.match(messages[0].message, /99\.0\.0/);
  assert.deepEqual(opened, [], 'Later must not open the browser');
  assert.ok(nextDelay > 23 * 3600000, 'A successful check schedules the next day while still running');

  const item = toggle();
  item.click(item, win, {});
  await until(() => run('!document.getElementById("pref-updateCheckEnabled").checked'), 'native menu sync');
  assert.equal((await prefs()).updateCheckEnabled, false);
  await run('document.getElementById("preferences").close()');

  // Manual checks bypass both the disabled preference and the last-success cooldown.
  await click('#btn-more');
  const label = await run('document.getElementById("menu-check-updates").textContent');
  assert.match(label, /检查更新/);
  assert.ok(label.includes('v' + version), label);
  await click('#menu-check-updates');
  assert.equal(await run('document.getElementById("more-panel").hidden'), true);
  await until(() => requests.length === 2, 'manual request');
  requests[1].succeed('v' + version);
  await until(() => messages.length === 2, 'up-to-date dialog');
  assert.match(messages[1].message, /已是最新/);
  const lastSuccess = (await prefs()).lastUpdateCheckAt;
  assert.ok(lastSuccess > 0);

  await settings();
  await click('#pref-check-updates');
  await until(() => requests.length === 3, 'settings request');
  requests[2].reject(new Error('Simulated offline'));
  await until(async () => messages.length === 3 && /失败/.test(await status()), 'visible failure');
  assert.equal(messages[2].type, 'warning');
  assert.equal((await prefs()).lastUpdateCheckAt, lastSuccess);
  await click('#pref-check-updates');
  await until(() => requests.length === 4, 'manual retry');
  requests[3].succeed('v99.0.1');
  await until(async () => opened.length === 1 && /成功/.test(await status()), 'requested release page');
  assert.match(messages[3].message, /99\.0\.1/);
  assert.deepEqual(opened, [checker.RELEASES_PAGE_URL]);
  assert.doesNotMatch(await status(), /失败/);

  // Simulate waking up past the daily deadline and pressing Check during the automatic request.
  await click('#pref-updateCheckEnabled');
  await until(async () => (await prefs()).updateCheckEnabled, 're-enabled checks');
  assert.ok(nextDelay > 23 * 3600000);
  dueAfterSleep = true;
  powerMonitor.emit('resume');
  dueAfterSleep = false;
  assert.equal(nextDelay, 3000);
  await until(() => requests.length === 5, 'overdue check after resume');
  await click('#pref-check-updates');
  await prefs(); // Round trip after the manual IPC.
  assert.equal(requests.length, 5, 'A concurrent manual check must reuse the background request');
  requests[4].succeed('v' + version);
  await until(() => messages.length === 5, 'manual feedback on shared request');
  assert.match(messages[4].message, /已是最新/);
  assert.equal(requests.length, 5);
  if (process.platform !== 'darwin') assert.equal(win.isMenuBarVisible(), true, 'Menu rebuild hid the menu');
  clearTimeout(timeout);
  console.log('Update checks passed: visible menu, automatic prompt, menu sync, manual checks, retry, resume and request sharing.');
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
