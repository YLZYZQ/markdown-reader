'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { searchDirectoryForDocument } = require('../lib/folder-search');

async function fixture(t) {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'md-folder-search-'));
  t.after(() => fs.rm(temporary, { recursive: true, force: true }));
  const root = path.join(temporary, 'docs');
  await fs.mkdir(root);
  const doc = path.join(root, 'a.md');
  return { root, doc, search: (query, options) => searchDirectoryForDocument(doc, query, options) };
}

test('directory search uses literal case-insensitive text, one hit per file and document-relative ordering', async (t) => {
  const { root, doc, search } = await fixture(t);
  const needle = 'Ab.[X]+';
  const long = '甲'.repeat(180) + needle + '乙'.repeat(180);
  await fs.writeFile(doc, 'intro\r\nline 2\r\n' + long + '\r\n' + needle);
  await fs.mkdir(path.join(root, 'samples'));
  await fs.writeFile(path.join(root, 'samples', '10.markdown'), Buffer.from('\ufeffUTF16\r' + needle, 'utf16le'));
  await fs.writeFile(path.join(root, 'samples', '2.TXT'), 'prefix ' + needle.toLowerCase());
  await fs.writeFile(path.join(root, 'other.mdown'), 'ab0xxx');
  const { hits, truncated } = await search(needle);
  assert.equal(truncated, false);
  assert.deepEqual(hits.map((item) => item.relativePath), ['a.md', path.join('samples', '2.TXT'), path.join('samples', '10.markdown')]);
  assert.deepEqual(hits.map((item) => item.line), [3, 1, 2]);
  assert.equal(hits[0].filePath, doc);
  assert.ok(hits[0].text.includes(needle) && hits[0].text.length < 150);
  assert.equal(hits[1].text, 'prefix ab.[x]+');
  assert.equal(hits[2].text, needle);
  assert.deepEqual(await search('   '), { hits: [], truncated: false });
});

test('directory search skips dotfiles, dependency trees, sibling folders, junctions and unsupported files', async (t) => {
  const { root, doc, search } = await fixture(t);
  await fs.writeFile(doc, 'match');
  for (const directory of ['.git', '.private', 'node_modules', 'sibling']) {
    const folder = path.join(directory === 'sibling' ? path.dirname(root) : root, directory);
    await fs.mkdir(folder);
    await fs.writeFile(path.join(folder, 'hidden.md'), 'match');
  }
  await fs.symlink(path.join(path.dirname(root), 'sibling'), path.join(root, 'link'), 'junction');
  await fs.writeFile(path.join(root, '.hidden.md'), 'match');
  await fs.writeFile(path.join(root, 'ignored.js'), 'match');
  const result = await search('MATCH');
  assert.deepEqual(result.hits.map((hit) => hit.filePath), [doc]);
  assert.equal(result.truncated, false);
});

test('folder search enforces entry, file, result count and byte budgets and skips malformed documents', async (t) => {
  const { root, doc, search } = await fixture(t);
  await fs.writeFile(doc, 'pair');
  await fs.writeFile(path.join(root, 'b.md'), 'pair');
  for (const limits of [{ maxEntries: 1 }, { maxFiles: 1 }, { maxHits: 1 }, { maxBytes: 4 }]) {
    const result = await search('pair', { limits });
    assert.equal(result.hits.length, 1, JSON.stringify(limits));
    assert.equal(result.truncated, true);
  }
  assert.deepEqual(await search('pair', { limits: { maxFileBytes: 3 } }), { hits: [], truncated: true });
  await fs.writeFile(path.join(root, 'bad.md'), Buffer.from([0xff, 0x80]));
  assert.equal((await search('pair')).truncated, true);
  await assert.rejects(search('x'.repeat(257)), RangeError);
  await assert.rejects(search('first\nsecond'), RangeError);
});

test('canceling an in-flight folder search does not return obsolete results', async (t) => {
  const { doc, search } = await fixture(t);
  await fs.writeFile(doc, 'found');
  const controller = new AbortController();
  const pending = search('found', { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal((await search('found')).hits[0].line, 1);
});
