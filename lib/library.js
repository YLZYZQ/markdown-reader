'use strict';

const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { pathKey, isSupportedDocumentPath } = require('./file-utils');
const { shouldSkipDirectory } = require('./file-tree');
const { readDocumentContent } = require('./doc-reader');

const LIMITS = Object.freeze({
  projects: 24, favorites: 100, entries: 12000, documents: 2400, depth: 12,
  perFile: 2 * 1024 * 1024, bytes: 32 * 1024 * 1024, matches: 120
});

function within(root, file) {
  const relative = path.relative(root, file);
  return relative !== '' && !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep);
}

function validPath(value) {
  return typeof value === 'string' && !value.includes('\0') && path.isAbsolute(value);
}

function loadLibrary(file) {
  const projects = [];
  const favorites = [];
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const entry of Array.isArray(saved?.projects) ? saved.projects : []) {
      if (!validPath(entry?.root)) continue;
      const root = path.resolve(entry.root);
      if (shouldSkipDirectory(path.basename(root)) || projects.some(p => pathKey(p.root) === pathKey(root))) continue;
      const last = validPath(entry.last) && within(root, entry.last) && isSupportedDocumentPath(entry.last)
        ? path.resolve(entry.last) : null;
      projects.push({ root, last });
      if (projects.length === LIMITS.projects) break;
    }
    for (const favorite of Array.isArray(saved?.favorites) ? saved.favorites : []) {
      if (!validPath(favorite) || !isSupportedDocumentPath(favorite)) continue;
      if (!favorites.some(p => pathKey(p) === pathKey(favorite))) favorites.push(path.resolve(favorite));
      if (favorites.length === LIMITS.favorites) break;
    }
  } catch (_) { /* 首次启动或配置损坏，保留空库 */ }
  return { projects, favorites };
}

function saveLibrary(file, data) {
  const temp = file + '.' + randomUUID() + '.tmp';
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    fs.writeFileSync(temp, JSON.stringify(data), { flag: 'wx', mode: 0o600 });
    fs.renameSync(temp, file);
  } catch (error) {
    try { fs.unlinkSync(temp); } catch (_) { /* 未创建临时文件 */ }
    throw error;
  }
}

async function normalDirectory(folder) {
  const stats = await fsp.lstat(folder);
  return stats.isDirectory() && !stats.isSymbolicLink() &&
    pathKey(await fsp.realpath(folder)) === pathKey(folder);
}

// 每个项目单独分配扫描额度，超大项目不会挤掉其他项目。按需读取正文。
async function scanLibrary(roots, text = '', { signal, limits = {} } = {}) {
  const max = { ...LIMITS, ...limits };
  const share = (limit) => Math.max(1, Math.floor(limit / roots.length));
  const seen = new Set();
  const files = [];
  let truncated = false;
  const keyword = text.toLowerCase();
  for (const root of roots) {
    let remaining = share(max.entries);
    let count = share(max.documents);
    let bytes = share(max.bytes);
    let matches = share(max.matches);
    const queue = [{ folder: root, depth: 0 }];
    scan: for (const { folder, depth } of queue) {
      signal?.throwIfAborted();
      try {
        if (!(await normalDirectory(folder))) { truncated = true; continue; }
        const dir = await fsp.opendir(folder);
        for await (const entry of dir) {
          signal?.throwIfAborted();
          if (--remaining < 0 || count <= 0 || (keyword && matches <= 0)) {
            truncated = true;
            break scan;
          }
          if (entry.isSymbolicLink() || shouldSkipDirectory(entry.name)) continue;
          const filePath = path.join(folder, entry.name);
          if (entry.isDirectory()) {
            if (depth < max.depth) queue.push({ folder: filePath, depth: depth + 1 });
            else truncated = true;
            continue;
          }
          if (!entry.isFile() || !isSupportedDocumentPath(filePath) || seen.has(pathKey(filePath))) continue;
          count--;
          const stats = await fsp.lstat(filePath).catch(() => null);
          if (!stats?.isFile()) { truncated = true; continue; }
          const file = { path: filePath, root, modified: stats.mtimeMs };
          if (keyword) {
            if (stats.size > max.perFile || stats.size > bytes) { truncated = true; continue; }
            bytes -= stats.size;
            const result = await readDocumentContent(filePath, { maxBytes: stats.size }).catch(() => null);
            if (!result) { truncated = true; continue; }
            const index = result.content.toLowerCase().indexOf(keyword);
            if (index < 0) continue;
            file.line = result.content.slice(0, index).split(/\r\n?|\n/).length;
            file.snippet = result.content.slice(Math.max(0, index - 36), index + keyword.length + 60).replace(/\s+/g, ' ').trim();
            matches--;
          }
          seen.add(pathKey(filePath));
          files.push(file);
        }
      } catch (_) {
        signal?.throwIfAborted();
        truncated = true;
      }
    }
  }
  signal?.throwIfAborted();
  files.sort((a, b) => b.modified - a.modified || a.path.localeCompare(b.path, 'zh-CN'));
  return { files, truncated };
}

// 目录只可由原生选择器或 preload 验证过的真实拖放事件加入。
// 查询只能引用固定目录。快速打开额外支持当前已激活文档的同目录文件名。
function registerLibrary({ app, ipcMain, dialog, contexts, language }) {
  const file = path.join(app.getPath('userData'), 'library.json');
  let data = loadLibrary(file);
  const contextFor = (event) => event.senderFrame === event.sender.mainFrame && contexts.get(event.sender.id);
  const word = (zh, en) => language() === 'en-US' ? en : zh;
  const denied = () => ({ error: word('资料库访问未授权。', 'Library access denied.') });

  function commit(change) {
    const next = { ...data, ...change };
    saveLibrary(file, next);
    data = next;
    for (const context of contexts.values()) {
      context.libraryScan?.abort();
      if (!context.window.isDestroyed()) context.window.webContents.send('library:state', data);
    }
  }
  ipcMain.on('library:visit', (event, filePath) => {
    const context = contextFor(event);
    if (!context) return;
    const current = context.documentPath;
    if (current && validPath(filePath) && pathKey(current) === pathKey(filePath)) {
      const projects = data.projects.map(p => within(p.root, current) && p.last !== current ? { ...p, last: current } : p);
      if (projects.some((p, index) => p !== data.projects[index])) {
        try { commit({ projects }); return; } catch (_) { /* 最近位置保存失败不影响编辑 */ }
      }
    }
    event.reply('library:state', data);
  });
  function handle(channel, action) {
    ipcMain.handle(channel, async (event, argument) => {
      const context = contextFor(event);
      if (!context) return denied();
      try { return await action(context, argument); }
      catch (_) { return { error: word('无法访问资料库，请检查文件或目录。', 'Cannot access the library. Check the file or folder.') }; }
    });
  }
  async function pin(context, folder) {
    if (!validPath(folder)) return denied();
    const root = path.resolve(folder);
    if ((await fsp.lstat(root)).isFile()) return { notDirectory: true };
    if (shouldSkipDirectory(path.basename(root)) || !(await normalDirectory(root))) {
      return { error: word('请选择普通目录，跳过隐藏目录和链接。', 'Choose a regular folder. Hidden folders and links are skipped.') };
    }
    if (context.window.isDestroyed()) return { canceled: true };
    const exists = data.projects.find(p => pathKey(p.root) === pathKey(root));
    if (exists) return { root: exists.root, ...data };
    if (data.projects.length >= LIMITS.projects) return { error: word('最多固定 24 个项目。', 'You can pin up to 24 projects.') };
    const current = context.documentPath;
    const last = current && within(root, current) ? current : null;
    commit({ projects: [{ root, last }, ...data.projects] });
    return { root, ...data };
  }
  handle('library:pick', async (context) => {
    const selected = await dialog.showOpenDialog(context.window, {
      title: word('添加项目目录', 'Add project folder'), properties: ['openDirectory']
    });
    if (selected.canceled || !selected.filePaths[0]) return { canceled: true };
    return pin(context, selected.filePaths[0]);
  });
  handle('library:drop', pin);
  handle('library:unpin', (_context, root) => {
    const projects = data.projects.filter(p => p.root !== root);
    if (projects.length === data.projects.length) return denied();
    commit({ projects });
    return data;
  });
  handle('library:favorite', (context, target) => {
    if (!validPath(target)) return denied();
    const favorites = data.favorites.filter(p => pathKey(p) !== pathKey(target));
    if (favorites.length === data.favorites.length) {
      if (!context.documentPath || pathKey(context.documentPath) !== pathKey(target)) return denied();
      if (favorites.length >= LIMITS.favorites) return { error: word('最多收藏 100 份文档。', 'You can save up to 100 favorites.') };
      favorites.unshift(context.documentPath);
    }
    commit({ favorites });
    return data;
  });
  handle('library:scan', async (context, request) => {
    context.libraryScan?.abort();
    if (!request) return { canceled: true };
    const { root, text = '', quick = false } = request;
    if (typeof text !== 'string' || text.length > 256 || /[\r\n]/.test(text)) return denied();
    let roots = data.projects.map(p => p.root);
    if (root) {
      if (!roots.includes(root)) return denied();
      roots = [root];
    } else if (quick && !text && context.documentPath && !roots.some(p => within(p, context.documentPath))) {
      roots.push(path.dirname(context.documentPath));
    }
    const controller = new AbortController();
    const stop = () => controller.abort();
    context.libraryScan = controller;
    context.window.once('closed', stop);
    try {
      return await scanLibrary(roots, text.trim(), { signal: controller.signal });
    } catch (error) {
      if (controller.signal.aborted) return { canceled: true };
      throw error;
    } finally {
      context.window.removeListener('closed', stop);
      if (context.libraryScan === controller) context.libraryScan = null;
    }
  });
}

module.exports = { registerLibrary, loadLibrary, scanLibrary };
