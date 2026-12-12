'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { readDocumentContent, documentVersion, MAX_DOCUMENT_BYTES } = require('./doc-reader');
const { pathKey, isSupportedImagePath, sanitizeImageFileName } = require('./file-utils');

const MB = 1024 * 1024;
const RECORD = /^([a-f0-9]{32})-(\d{13})-[a-f0-9]{8}-([a-f0-9]{64})\.mdv$/;
const identity = (filePath) => documentVersion(pathKey(filePath)).slice(0, 32);
const failed = (code) => Object.assign(new Error(code), { code });
const sizeLimit = (mb) => ([50, 200, 500].includes(mb) ? mb : 200) * MB;

async function ensureDirectory(folder) {
  try { await fs.mkdir(folder); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  // A directory junction in place of a managed folder must never redirect writes or cleanup.
  const stat = await fs.lstat(folder);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw failed('UNSAFE');
}

function createHistory(userData) {
  const folder = path.join(userData, 'document-history');
  // Serialize retention and user-initiated cleanup across all application windows.
  let pending = Promise.resolve();
  const enqueue = (fn) => {
    const result = pending.then(fn);
    pending = result.catch(() => {});
    return result;
  };

  async function records() {
    await ensureDirectory(folder);
    const entries = await fs.readdir(folder, { withFileTypes: true });
    const items = [];
    for (const entry of entries) {
      const match = RECORD.exec(entry.name);
      if (!match || !entry.isFile() || entry.isSymbolicLink()) continue;
      const stat = await fs.lstat(path.join(folder, entry.name));
      if (stat.isFile()) items.push({
        id: entry.name, key: match[1], savedAt: Number(match[2]), hash: match[3], size: stat.size
      });
    }
    return items.sort((a, b) => b.savedAt - a.savedAt);
  }

  async function prune(items, maxBytes) {
    const totals = new Map();
    let total = 0;
    let count = 0;
    for (const item of items) {
      const doc = totals.get(item.key) || { count: 0, size: 0 };
      if (doc.count >= 30 || doc.size + item.size > 50 * MB || total + item.size > maxBytes || count >= 1000) {
        await fs.unlink(path.join(folder, item.id));
      } else {
        total += item.size;
        count++;
        doc.count++;
        doc.size += item.size;
        totals.set(item.key, doc);
      }
    }
  }

  return {
    capture: (filePath, expected, nextBytes, limitMB) => enqueue(async () => {
      // Only preserve a verified on-disk version. The atomic writer checks again at commit.
      if (!/^[a-f0-9]{64}$/.test(expected) || expected === documentVersion(nextBytes)) return;
      const key = identity(filePath);
      const items = await records();
      if (items.find((item) => item.key === key)?.hash !== expected) {
        const stat = await fs.stat(filePath);
        if (!stat.isFile() || stat.size > MAX_DOCUMENT_BYTES) throw failed('ESTALE');
        const bytes = await fs.readFile(filePath);
        if (documentVersion(bytes) !== expected) throw failed('ESTALE');
        const savedAt = Math.max(Date.now(), (items[0]?.savedAt || 0) + 1);
        const id = [key, savedAt, randomBytes(4).toString('hex'), expected].join('-') + '.mdv';
        await fs.writeFile(path.join(folder, id), bytes, { flag: 'wx', mode: 0o600 });
        items.unshift({ key, id, size: bytes.length });
      }
      await prune(items, sizeLimit(limitMB));
    }),
    list: (filePath) => enqueue(async () => {
      const items = await records();
      const key = filePath && identity(filePath);
      return {
        total: items.reduce((sum, item) => sum + item.size, 0),
        count: items.length,
        versions: items.filter((item) => item.key === key).map(({ id, savedAt, size }) => ({ id, savedAt, size }))
      };
    }),
    read: (filePath, id) => enqueue(async () => {
      const match = typeof id === 'string' && RECORD.exec(id);
      if (!match || match[1] !== identity(filePath)) throw failed('UNSAFE');
      await ensureDirectory(folder);
      const target = path.join(folder, id);
      const stat = await fs.lstat(target);
      if (!stat.isFile() || stat.isSymbolicLink()) throw failed('UNSAFE');
      const record = await readDocumentContent(target);
      if (record.version !== match[3]) throw failed('CORRUPT');
      return record.content;
    }),
    clear: (filePath) => enqueue(async () => {
      const key = filePath && identity(filePath);
      for (const item of await records()) {
        if (!key || key === item.key) await fs.unlink(path.join(folder, item.id));
      }
    })
  };
}

function assetFolderName(filePath) {
  return path.parse(filePath).name + '.assets';
}

async function assetDirectory(filePath) {
  const folder = path.join(path.dirname(filePath), assetFolderName(filePath));
  await ensureDirectory(folder);
  return folder;
}

function imageUrl(relative) {
  return relative.split(path.sep).map((name) => encodeURIComponent(name)
    .replace(/\(/g, '%28').replace(/\)/g, '%29')).join('/');
}

async function resolveImage(root, src) {
  if (typeof src !== 'string' || !src || src.length > 4096) throw failed('UNSAFE');
  let relative;
  try { relative = decodeURIComponent(src.split(/[?#]/, 1)[0]).replace(/\\/g, '/'); }
  catch (_) { throw failed('UNSAFE'); }
  if (relative.includes(':') || relative.includes('\0') || relative.startsWith('/') ||
      relative.split('/').includes('..') || !isSupportedImagePath(relative)) throw failed('UNSAFE');
  const target = path.join(root, relative);
  const rel = path.relative(root, target);
  if (path.isAbsolute(rel) || rel.startsWith('..' + path.sep)) throw failed('UNSAFE');
  // Check all components before opening, including the final file. Never follow a managed link.
  let parent = root;
  for (const part of rel.split(path.sep)) {
    parent = path.join(parent, part);
    const stat = await fs.lstat(parent);
    if (stat.isSymbolicLink()) throw failed('UNSAFE');
    if (parent === target) {
      if (!stat.isFile()) throw failed('UNSAFE');
      return { target, size: stat.size, name: part, relative: rel, url: pathToFileURL(target).href };
    }
    if (!stat.isDirectory()) throw failed('UNSAFE');
  }
  throw failed('UNSAFE');
}

async function listAssets(filePath, sources) {
  const root = await fs.realpath(path.dirname(filePath));
  const images = new Map();
  const managed = assetFolderName(filePath);
  const add = async (src, unused) => {
    try {
      const { target, ...item } = await resolveImage(root, src);
      const key = pathKey(target);
      if (!images.has(key)) images.set(key, { ...item, sources: [], state: unused ? 'unused' : 'used' });
      if (!unused) images.get(key).sources.push(src);
    } catch (error) {
      if (!unused) images.set(src, {
        relative: src, sources: [src], state: error.code === 'ENOENT' ? 'missing' : 'blocked'
      });
    }
  };
  const unique = [...new Set(sources)];
  let truncated = unique.length > 1000;
  for (const src of unique.slice(0, 1000)) await add(src, false);
  // Never classify other images in the document's parent directory as unreferenced.
  if (!truncated) {
    for (const name of [managed, 'images']) {
      const directory = path.join(root, name);
      try {
        const stat = await fs.lstat(directory);
        if (!stat.isDirectory() || stat.isSymbolicLink()) continue;
        for await (const entry of await fs.opendir(directory)) {
          if (images.size >= 1000) { truncated = true; break; }
          if (entry.isFile() && isSupportedImagePath(entry.name)) {
            await add(imageUrl(path.join(name, entry.name)), true);
          }
        }
      } catch (error) {
        if (error.code !== 'ENOENT') truncated = true;
      }
    }
  }
  return { managed, items: [...images.values()], truncated };
}

async function renameAsset(filePath, src, name) {
  const root = await fs.realpath(path.dirname(filePath));
  const { target, size } = await resolveImage(root, src);
  if (size > 25 * MB) throw failed('SIZE');
  if (typeof name !== 'string' || name.length > 240 || /[/\\]/.test(name) ||
      path.extname(name).toLowerCase() !== path.extname(target).toLowerCase() ||
      sanitizeImageFileName(name) !== name) throw failed('NAME');
  const destination = path.join(path.dirname(target), name);
  // Keep the old name intact for Undo, other documents and historical versions.
  await fs.copyFile(target, destination, fs.constants.COPYFILE_EXCL);
  return imageUrl(path.relative(root, destination));
}

function installPersonalFiles({ app, ipcMain, getWindowContext, assertAuthorizedDocument, language }) {
  const history = createHistory(app.getPath('userData'));
  const errors = {
    UNSAFE: ['当前文档或图片路径不可用', 'Document or image path unavailable'],
    CORRUPT: ['此版本的内容校验失败', 'This version failed its integrity check'],
    SIZE: ['图片不能超过 25 MB', 'Images must not exceed 25 MB'],
    NAME: ['请输入有效的图片名，保留原扩展名', 'Enter a valid image name with the original extension'],
    EEXIST: ['该文件名已存在，请更换名称', 'A file with this name already exists'],
    ENOENT: ['文件已不存在，请重新打开面板', 'File missing. Reopen this panel.']
  };
  function handle(channel, operation, allowBlank = false) {
    ipcMain.handle(channel, async (event, doc, ...args) => {
      try {
        const context = getWindowContext(event);
        if (!context || (doc || null) !== (context.documentPath || null) || (!doc && !allowBlank)) throw failed('UNSAFE');
        const filePath = doc && assertAuthorizedDocument(doc);
        return { result: await operation(filePath, ...args) };
      } catch (error) {
        return { error: errors[error.code]?.[language() === 'en-US' ? 1 : 0] || error.message };
      }
    });
  }
  handle('personal:versions', (doc) => history.list(doc), true);
  handle('personal:version', (doc, id) => history.read(doc, id));
  handle('personal:clearVersions', (doc, all) => {
    if (!doc && all !== true) throw failed('UNSAFE');
    return history.clear(all === true ? null : doc);
  }, true);
  handle('personal:assets', (doc, sources) => {
    if (!Array.isArray(sources) || !sources.every((src) => typeof src === 'string')) throw failed('UNSAFE');
    return listAssets(doc, sources);
  });
  handle('personal:renameAsset', renameAsset);
  return history;
}

module.exports = { createHistory, installPersonalFiles, assetDirectory, imageUrl, listAssets, renameAsset };
