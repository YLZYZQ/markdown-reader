'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { loadLibrary, scanLibrary } = require('../lib/library');

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'md-library-unit-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}

test('library skips dot files, dependencies, links and non-documents, and keeps the latest first', async (t) => {
  const base = await fixture(t);
  const folder = path.join(base, 'project');
  const sub = path.join(folder, 'notes');
  const outside = path.join(base, 'outside');
  for (const directory of [outside, sub, path.join(folder, 'node_modules'), path.join(folder, '.git')]) {
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(directory, 'doc.md'), '# Heading\r\nHello world');
  }
  await fs.symlink(outside, path.join(folder, 'link'), process.platform === 'win32' ? 'junction' : 'dir');
  await fs.writeFile(path.join(folder, '.secret.md'), 'hello');
  await fs.writeFile(path.join(folder, 'script.js'), 'hello');
  const legacy = path.join(folder, '说明.txt');
  await fs.writeFile(legacy, '\ufeffHello 你好', 'utf16le');
  await fs.utimes(legacy, 10000, 10000);
  const result = await scanLibrary([folder, sub]);
  assert.deepEqual(result.files.map(f => f.path), [path.join(sub, 'doc.md'), legacy]);
  const full = await scanLibrary([folder], 'HELLO');
  assert.deepEqual(full.files.map(f => f.line), [2, 1]);
  assert.equal(full.files[1].snippet, 'Hello 你好');
  assert.equal((await scanLibrary([path.join(folder, 'link')])).files.length, 0);
});

test('a large project cannot crowd out smaller projects, and text reads respect limits and cancellation', async (t) => {
  const base = await fixture(t);
  const roots = ['docs', 'notes'].map(name => path.join(base, name));
  for (const root of roots) {
    await fs.mkdir(root);
    for (let i = 0; i < 4; i++) await fs.writeFile(path.join(root, i + '.md'), 'search this');
  }
  const hits = await scanLibrary(roots, '', { limits: { entries: 4 } });
  assert.equal(hits.truncated, true);
  assert.deepEqual(roots.map(root => hits.files.filter(f => f.root === root).length), [2, 2]);
  const limited = await scanLibrary(roots, 'this', { limits: { perFile: 2 } });
  assert.deepEqual(limited, { files: [], truncated: true });
  await assert.rejects(scanLibrary(roots, 'this', { signal: AbortSignal.abort() }), { name: 'AbortError' });
});

test('a persisted project cannot resume an unrelated path, and invalid library data is ignored', async (t) => {
  const base = await fixture(t);
  const file = path.join(base, 'library.json');
  const root = path.join(base, 'notes');
  const favorite = path.join(root, 'ideas.md');
  await fs.writeFile(file, JSON.stringify({
    projects: [{ root, last: path.join(base, 'notes-2', 'other.md') }, { root }, null],
    favorites: [favorite, favorite, '/bad.exe', null]
  }));
  assert.deepEqual(loadLibrary(file), { projects: [{ root, last: null }], favorites: [favorite] });
  await fs.writeFile(file, '{');
  assert.deepEqual(loadLibrary(file), { projects: [], favorites: [] });
});
