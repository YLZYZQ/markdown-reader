'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs/promises');
const { documentVersion } = require('../lib/doc-reader');
const { createHistory, assetDirectory, imageUrl, listAssets, renameAsset } = require('../lib/personal-files');

async function folder(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'reader-history-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = path.join(root, '实验 样本.md');
  return { root, file, history: createHistory(root) };
}

test('history follows the verified disk version, preserves encoding and rejects unrelated ids', async (t) => {
  const { file, history, root } = await folder(t);
  const raw = '\n\n甲  \r\n乙\r\n';
  const bytes = Buffer.from('\ufeff' + raw, 'utf16le');
  await fs.writeFile(file, bytes);
  const hash = documentVersion(bytes);
  await history.capture(file, hash, bytes);
  assert.equal((await history.list(file)).versions.length, 0);
  await assert.rejects(history.capture(file, documentVersion('old'), Buffer.from('new')), { code: 'ESTALE' });
  await Promise.all([1, 2].map(() => history.capture(file, hash, Buffer.from('changed'))));
  const { versions } = await history.list(file);
  assert.equal(versions.length, 1);
  assert.equal(await history.read(file, versions[0].id), raw);
  await assert.rejects(history.read(file + '-other.md', versions[0].id), { code: 'UNSAFE' });
  await assert.rejects(history.read(file, '../outside.md'), { code: 'UNSAFE' });
  await fs.writeFile(path.join(root, 'document-history', versions[0].id), 'corrupted');
  await assert.rejects(history.read(file, versions[0].id), { code: 'CORRUPT' });
  assert.deepEqual(await fs.readFile(file), bytes);
});

test('history prunes oldest versions and clears only recognized snapshots in scope', async (t) => {
  const { history, root, file } = await folder(t);
  const other = path.join(root, 'other.md');
  await fs.writeFile(other, '');
  await history.capture(other, documentVersion(''), Buffer.from('replacement'));
  for (let n = 0; n < 31; n++) {
    const value = String(n);
    await fs.writeFile(file, value);
    await history.capture(file, documentVersion(value), Buffer.from(value + '+'));
  }
  const list = await history.list(file);
  assert.equal(list.versions.length, 30);
  assert.equal(list.count, 31);
  assert.equal(await history.read(file, list.versions[0].id), '30');
  assert.equal(await history.read(file, list.versions.at(-1).id), '1');
  const sentinel = path.join(root, 'document-history', 'unrelated.md');
  await fs.writeFile(sentinel, 'keep');
  await history.clear(file);
  assert.equal((await history.list(other)).count, 1);
  await history.clear(null);
  assert.equal((await history.list(other)).count, 0);
  assert.equal(await fs.readFile(sentinel, 'utf8'), 'keep');
  assert.equal(await fs.readFile(file, 'utf8'), '30');
});

test('history global cap limits a multi-file archive, including after changing preferences', async (t) => {
  const { history, root } = await folder(t);
  const archive = path.join(root, 'document-history');
  await fs.mkdir(archive);
  const old = 'a'.repeat(32) + '-1700000000000-12345678-' + 'b'.repeat(64) + '.mdv';
  const large = path.join(archive, old);
  await fs.writeFile(large, '');
  await fs.truncate(large, 50 * 1024 * 1024);
  for (const limit of [1, 50]) {
    const file = path.join(root, limit + '.md');
    await fs.writeFile(file, 'prior');
    await history.capture(file, documentVersion('prior'), Buffer.from('next'), limit);
    assert.equal((await history.list(file)).count, 2);
  }
  await assert.rejects(fs.stat(large), { code: 'ENOENT' });
});

test('assets distinguish missing, unused, blocked and referenced files and only copy to a fresh target', async (t) => {
  const { root, file } = await folder(t);
  const assets = await assetDirectory(file);
  assert.equal(assets, path.join(root, '实验 样本.assets'));
  const source = path.join(assets, '截图 (1).png');
  const relative = imageUrl(path.relative(root, source));
  assert.equal(decodeURIComponent(relative), '实验 样本.assets/截图 (1).png');
  await fs.writeFile(source, 'original');
  await fs.writeFile(path.join(assets, 'already.png'), 'original 2');
  await fs.mkdir(path.join(root, 'images'));
  await fs.writeFile(path.join(root, 'images', 'old.jpg'), 'old');
  await fs.writeFile(path.join(root, 'unrelated.jpg'), 'unrelated');
  const { items } = await listAssets(file, [relative, relative + '?v=2', 'images/missing.jpg', '../outside.jpg']);
  assert.deepEqual(items.map((item) => item.state).sort(), ['blocked', 'missing', 'unused', 'unused', 'used']);
  assert.equal(items.find((item) => item.state === 'used').sources.length, 2);
  await assert.rejects(renameAsset(file, relative, 'already.png'), { code: 'EEXIST' });
  for (const invalid of ['../other.png', 'other.svg', 'nul.png', 'C:\\foo.png']) {
    await assert.rejects(renameAsset(file, relative, invalid));
  }
  const newPath = await renameAsset(file, relative, '新文件.png');
  assert.equal(await fs.readFile(path.join(root, decodeURIComponent(newPath)), 'utf8'), 'original');
  assert.equal(await fs.readFile(source, 'utf8'), 'original');
});

test('managed directories and images cannot escape through junctions', async (t) => {
  const { root, file, history } = await folder(t);
  const outside = path.join(root, 'outside');
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, 'sample.png'), 'untouched');
  await fs.symlink(outside, path.join(root, 'document-history'), 'junction');
  await fs.symlink(outside, path.join(root, '实验 样本.assets'), 'junction');
  await assert.rejects(history.clear(null), { code: 'UNSAFE' });
  await assert.rejects(assetDirectory(file), { code: 'UNSAFE' });
  await assert.rejects(renameAsset(file, '实验 样本.assets/sample.png', 'copy.png'), { code: 'UNSAFE' });
  assert.deepEqual(await fs.readdir(outside), ['sample.png']);
});
