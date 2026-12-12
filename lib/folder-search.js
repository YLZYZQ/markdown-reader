'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { normalizeDocumentPath, isSupportedDocumentPath } = require('./file-utils');
const { readDocumentContent } = require('./doc-reader');
const { shouldSkipDirectory } = require('./file-tree');

const LIMITS = Object.freeze({
  maxFiles: 1000,
  maxEntries: 5000,
  maxDepth: 12,
  maxFileBytes: 2 * 1024 * 1024,
  maxBytes: 32 * 1024 * 1024,
  maxHits: 100,
  concurrency: 3,
  maxQueryLength: 256,
});
const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });

function firstHit(content, expression) {
  const match = expression.exec(content);
  if (!match) return null;
  const start = match.index;
  let line = 1;
  let lineStart = 0;
  for (let i = 0; i < start; i++) {
    if (content[i] !== '\n' && content[i] !== '\r') continue;
    if (content[i] === '\r' && content[i + 1] === '\n') i++;
    line++;
    lineStart = i + 1;
  }
  const lineEnd = Math.min(
    ...['\r', '\n'].map((separator) => {
      const index = content.indexOf(separator, start);
      return index < 0 ? content.length : index;
    })
  );
  let from = Math.max(lineStart, start - 48);
  let to = Math.min(lineEnd, start + match[0].length + 72);
  if (from > lineStart && /[\udc00-\udfff]/.test(content[from])) from--;
  if (to < lineEnd && /[\ud800-\udbff]/.test(content[to - 1])) to++;
  const text = (from > lineStart ? '…' : '') + content.slice(from, to) + (to < lineEnd ? '…' : '');
  return { line, text };
}

// 唯一的搜索根来自已激活文档。调用方只能提供查询，无目录选择权。
async function searchDirectoryForDocument(documentPath, query, options = {}) {
  const limits = { ...LIMITS, ...options.limits };
  const { signal } = options;
  signal?.throwIfAborted();
  const keyword = typeof query === 'string' ? query.trim() : '';
  if (!keyword) return { hits: [], truncated: false };
  if (keyword.length > LIMITS.maxQueryLength || /[\r\n]/.test(keyword)) {
    throw new RangeError('Expected a single-line query of up to 256 characters');
  }
  const expression = new RegExp(keyword.replace(/[.*+?^$()|[\]\\]/g, '\\$&'), 'iu');
  const root = path.dirname(normalizeDocumentPath(documentPath));
  const directories = [{ folder: root, depth: 0 }];
  const hits = [];
  const batch = [];
  let bytes = 0;
  let files = 0;
  let entries = 0;
  let truncated = false;

  async function readBatch() {
    const results = await Promise.all(batch.splice(0).map(async ({ filePath, size }) => {
      signal?.throwIfAborted();
      try {
        // 分配到的额度以本批次登记大小为准，排队时增长的文件留待下次检索。
        const { content } = await readDocumentContent(filePath, { maxBytes: size });
        signal?.throwIfAborted();
        const match = firstHit(content, expression);
        return match && { filePath, relativePath: path.relative(root, filePath), ...match };
      } catch (_) {
        signal?.throwIfAborted();
        truncated = true; // 无权限、编码错误或扫描期间被移走。
        return null;
      }
    }));
    for (const hit of results) {
      if (!hit) continue;
      if (hits.length === limits.maxHits) truncated = true;
      else hits.push(hit);
    }
  }

  // 分批读取并限制目录项总数，单个超大目录也不会一次分配全部文件名。
  scan: for (const { folder, depth } of directories) {
    signal?.throwIfAborted();
    let directory;
    try {
      if ((await fs.lstat(folder)).isSymbolicLink()) continue;
      directory = await fs.opendir(folder);
    } catch (error) {
      if (depth === 0) throw error;
      truncated = true;
      continue;
    }
    for await (const entry of directory) {
      signal?.throwIfAborted();
      if (++entries > limits.maxEntries || hits.length >= limits.maxHits || bytes >= limits.maxBytes) {
        truncated = true;
        break scan;
      }
      if (entry.isSymbolicLink() || shouldSkipDirectory(entry.name)) continue;
      const filePath = path.join(folder, entry.name);
      if (entry.isDirectory()) {
        if (depth < limits.maxDepth) directories.push({ folder: filePath, depth: depth + 1 });
        else truncated = true;
        continue;
      }
      if (!entry.isFile() || !isSupportedDocumentPath(filePath)) continue;
      if (++files > limits.maxFiles) {
        truncated = true;
        break scan;
      }
      const stat = await fs.lstat(filePath).catch(() => null);
      if (!stat?.isFile() || stat.size > limits.maxFileBytes || bytes + stat.size > limits.maxBytes) {
        truncated = true;
        continue;
      }
      bytes += stat.size;
      batch.push({ filePath, size: stat.size });
      if (batch.length >= limits.concurrency) await readBatch();
    }
  }
  if (batch.length) await readBatch();
  signal?.throwIfAborted();
  hits.sort((a, b) => collator.compare(a.relativePath, b.relativePath));
  return { hits, truncated };
}

module.exports = { searchDirectoryForDocument, LIMITS };
