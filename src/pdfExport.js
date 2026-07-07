'use strict';

const { PDFDocument } = require('pdf-lib');
const JSZip = require('jszip');
const { renderAndExtract, pageToPdf, htmlToPdf } = require('./browser');

function safeLine(value, max = 110) {
  return String(value || '')
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, max);
}

function escapeHtml(value) {
  return String(value || '').replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));
}

function safeFileName(value, fallback = 'file') {
  return String(value || fallback)
    .replace(/[^\p{L}\p{N}._-]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || fallback;
}

function uniqueName(base, used, ext) {
  let name = `${safeFileName(base, 'page')}.${ext}`;
  let i = 2;

  while (used.has(name)) {
    name = `${safeFileName(base, 'page')}-${i}.${ext}`;
    i += 1;
  }

  used.add(name);
  return name;
}

async function addCover(output, query, results) {
  const items = results.map(item =>
    `<li><strong dir="auto">${escapeHtml(safeLine(item.title || item.label, 180))}</strong><br><a href="${escapeHtml(item.url)}">${escapeHtml(item.url)}</a></li>`
  ).join('');

  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
body{font-family:Arial,sans-serif;color:#17233c}
h1{color:#173b73;margin-bottom:8px}
li{margin:13px 0;line-height:1.7;break-inside:avoid}
a{color:#175cd3;font-size:10px;word-break:break-all}
</style>
</head>
<body>
<h1>Research Navigator</h1>
<h2 dir="auto">${escapeHtml(query)}</h2>
<small>${new Date().toISOString()}</small>
<ol>${items}</ol>
</body>
</html>`;

  const cover = await PDFDocument.load(await htmlToPdf(html));
  const pages = await output.copyPages(cover, cover.getPageIndices());
  pages.forEach(page => output.addPage(page));
}

async function exportResultsPdf(query, results, cookie = '', onProgress = () => {}) {
  const output = await PDFDocument.create();
  await addCover(output, query, results);

  const skipped = [];
  let added = 0;

  for (let i = 0; i < results.length; i += 1) {
    const item = results[i];
    onProgress(i + 1, results.length, item);

    try {
      const source = await PDFDocument.load(await pageToPdf(item.url, cookie), {
        ignoreEncryption: true
      });

      const pages = await output.copyPages(source, source.getPageIndices());
      pages.forEach(page => output.addPage(page));
      added += 1;
    } catch (e) {
      skipped.push({
        url: item.url,
        error: String(e.message || e).slice(0, 160)
      });
    }
  }

  output.setTitle(`Research: ${safeLine(query, 120)}`);
  output.setCreator('Research Navigator');
  output.setProducer('pdf-lib');

  return {
    buffer: Buffer.from(await output.save({ useObjectStreams: true })),
    added,
    skipped
  };
}

async function exportLinksPdfZip(title, links, cookie = '', onProgress = () => {}) {
  const selected = Array.isArray(links) ? links : [];
  const zip = new JSZip();
  const usedNames = new Set();
  const manifest = [];
  const skipped = [];
  let added = 0;

  zip.file(
    'README.txt',
    `Research Navigator PDF ZIP\nTitle: ${title}\nCreated: ${new Date().toISOString()}\nLinks: ${selected.length}\n\n`
  );

  for (let i = 0; i < selected.length; i += 1) {
    const item = selected[i];

    try {
      await onProgress(i + 1, selected.length, item);

      const pdf = await pageToPdf(item.url, cookie);
      const fileName = uniqueName(
        `${String(i + 1).padStart(2, '0')}-${item.label || item.title || 'page'}`,
        usedNames,
        'pdf'
      );

      zip.file(fileName, pdf);

      manifest.push(`${i + 1}. ${item.label || item.title || item.url}
URL: ${item.url}
File: ${fileName}
`);

      added += 1;
    } catch (e) {
      skipped.push({
        url: item.url,
        label: item.label || item.title || '',
        error: String(e.message || e).slice(0, 200)
      });
    }
  }

  zip.file('manifest.txt', manifest.join('\n'));

  if (skipped.length) {
    zip.file(
      'skipped.txt',
      skipped.map((x, i) => `${i + 1}. ${x.label}\nURL: ${x.url}\nError: ${x.error}\n`).join('\n')
    );
  }

  const buffer = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 9 }
  });

  return {
    buffer,
    added,
    skipped
  };
}

async function exportLinksTextZip(title, links, cookie = '', onProgress = () => {}) {
  const selected = Array.isArray(links) ? links : [];
  const zip = new JSZip();
  const usedNames = new Set();
  const manifest = [];
  const skipped = [];
  let added = 0;

  zip.file(
    'README.txt',
    `Research Navigator TXT ZIP\nTitle: ${title}\nCreated: ${new Date().toISOString()}\nLinks: ${selected.length}\n\n`
  );

  for (let i = 0; i < selected.length; i += 1) {
    const item = selected[i];

    try {
      await onProgress(i + 1, selected.length, item);

      const page = await renderAndExtract(item.url, cookie);
      const fileName = uniqueName(
        `${String(i + 1).padStart(2, '0')}-${item.label || item.title || page.title || 'page'}`,
        usedNames,
        'txt'
      );

      const text = [
        `Title: ${page.title || item.label || item.title || ''}`,
        `URL: ${page.finalUrl || item.url}`,
        `Saved: ${new Date().toISOString()}`,
        '',
        page.text || '[No readable text found.]',
        '',
        'Links:',
        ...(page.links || []).map((l, n) => `${n + 1}. ${l.label}\n   ${l.url}`)
      ].join('\n');

      zip.file(fileName, text);

      manifest.push(`${i + 1}. ${item.label || item.title || item.url}
URL: ${item.url}
File: ${fileName}
`);

      added += 1;
    } catch (e) {
      skipped.push({
        url: item.url,
        label: item.label || item.title || '',
        error: String(e.message || e).slice(0, 200)
      });
    }
  }

  zip.file('manifest.txt', manifest.join('\n'));

  if (skipped.length) {
    zip.file(
      'skipped.txt',
      skipped.map((x, i) => `${i + 1}. ${x.label}\nURL: ${x.url}\nError: ${x.error}\n`).join('\n')
    );
  }

  const buffer = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 9 }
  });

  return {
    buffer,
    added,
    skipped
  };
}

module.exports = {
  exportResultsPdf,
  exportLinksPdfZip,
  exportLinksTextZip
};
