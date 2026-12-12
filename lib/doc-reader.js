'use strict';

// 文档读取：大小上限 + BOM 编码嗅探。
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const fsp = fs.promises;

const MAX_DOCUMENT_BYTES = 30 * 1024 * 1024;

const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const UTF16LE_BOM = Buffer.from([0xff, 0xfe]);
const UTF16BE_BOM = Buffer.from([0xfe, 0xff]);

function documentVersion(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function encodeDocumentContent(content, { encoding = 'utf8', hadBom = false, eol = '\n' } = {}) {
  const text = content.replace(/\r\n?|\n/g, eol);
  if (encoding === 'utf-16le' || encoding === 'utf-16be') {
    const bytes = Buffer.from('\ufeff' + text, 'utf16le');
    return encoding === 'utf-16be' ? bytes.swap16() : bytes;
  }
  return Buffer.from(hadBom ? '\ufeff' + text : text, 'utf8');
}

async function readDocumentContent(filePath, options = {}) {
  const maxBytes = options.maxBytes ?? MAX_DOCUMENT_BYTES;
  const stat = await fsp.stat(filePath);
  if (!stat.isFile()) throw Object.assign(new Error('所选路径不是文件'), { i18nKey: 'errors.notFile' });
  if (stat.size > maxBytes) {
    const limit = Math.round(maxBytes / 1024 / 1024);
    throw Object.assign(new Error(`文件过大（超过 ${limit} MB），请拆分后打开`), {
      i18nKey: 'errors.documentTooLarge', i18nValues: { limit }
    });
  }

  const buffer = await fsp.readFile(filePath);
  let encoding = 'utf8';
  let offset = 0;
  if (buffer.subarray(0, 2).equals(UTF16LE_BOM)) {
    encoding = 'utf-16le';
    offset = 2;
  } else if (buffer.subarray(0, 2).equals(UTF16BE_BOM)) {
    encoding = 'utf-16be';
    offset = 2;
  } else if (buffer.subarray(0, 3).equals(UTF8_BOM)) {
    offset = 3;
  }

  let content;
  try {
    // BOM 已仅剥离一次，保留正文开头有意输入的 U+FEFF。解码错误不能静默写回替换字符。
    content = new TextDecoder(encoding, { fatal: true, ignoreBOM: true }).decode(buffer.subarray(offset));
  } catch (cause) {
    throw Object.assign(new Error('文件编码无效，请转换为 UTF-8 或带 BOM 的 UTF-16 后再打开。', { cause }),
      { i18nKey: 'errors.invalidEncoding' });
  }
  const eol = content.match(/\r\n?|\n/)?.[0] || '\n';
  return { content, encoding, hadBom: offset > 0, eol, version: documentVersion(buffer) };
}

module.exports = { MAX_DOCUMENT_BYTES, readDocumentContent, encodeDocumentContent, documentVersion };
