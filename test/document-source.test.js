'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { project } = require('../renderer/document-source');

test('a conversion without edits reuses the exact source', () => {
  assert.deepEqual(project('    fn()\n\n', '~~~\nfn()\n~~~', '~~~\nfn()\n~~~'),
    { text: '    fn()\n\n', review: false });
});

test('reuse unchanged lines around local edits and keep the original bullet marker', () => {
  const before = '- Item\n\n正文\n\n~~~\ncode\n~~~';
  const converted = '* Item\n\n正文\n\n' + '```\ncode\n```';
  for (const [find, replacement] of [['Item', 'Edited'], ['正文', '第一行\n第二行'], ['code', 'fn()']]) {
    assert.deepEqual(project(before, converted, converted.replace(find, replacement)),
      { text: before.replace(find, replacement), review: false });
  }
});

test('an uncertain mapping or editing a converted line requires review', () => {
  assert.equal(project('a\n\n\nb', 'a\n\nb', 'c\n\nb').review, true);
  assert.equal(project('name\n===', '# name\n', '# new\n').review, true);
});
