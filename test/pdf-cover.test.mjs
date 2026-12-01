import assert from 'node:assert/strict';
import { scanAnswerKeys } from '../js/answer-keys.js';
import { scanBooks } from '../js/fs-scan.js';
import { buildBookPdf } from '../js/pdf-builder.js';
import { pickCoverPdf, prependCoverPdf } from '../js/pdf-cover.js';
import { loadPdfLib } from './load-pdf-lib.mjs';

const PDFLib = loadPdfLib();
const rgbPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAADklEQVR4nGP4CgYMKBQAtPYROyIMe7QAAAAASUVORK5CYII=', 'base64');

async function makePdf(sizes) {
  const doc = await PDFLib.PDFDocument.create();
  sizes.forEach((size) => doc.addPage(size));
  return doc.save();
}

function fileEntry(contents) {
  const bytes = typeof contents === 'string' ? new TextEncoder().encode(contents) : contents;
  return {
    kind: 'file',
    async getFile() { return Object.assign(new Blob([bytes]), { lastModified: 1 }); },
  };
}

function folder(name, tree) {
  const children = new Map(Object.entries(tree).map(([child, value]) => [
    child,
    typeof value === 'object' && !(value instanceof Uint8Array) ? folder(child, value) : fileEntry(value),
  ]));
  return { kind: 'directory', name, children, async *entries() { yield* children.entries(); } };
}

// Picking: one PDF is the cover; several need one named "cover".
const pdf = (name) => ({ name });
assert.equal(pickCoverPdf([pdf('Front.pdf')]).cover.name, 'Front.pdf');
assert.equal(pickCoverPdf([pdf('key.pdf'), pdf('Book Cover.pdf')]).cover.name, 'Book Cover.pdf');
assert.equal(pickCoverPdf([]).cover, null);
assert.match(pickCoverPdf([]).warning, /No cover PDF/);
assert.match(pickCoverPdf([pdf('a.pdf'), pdf('b.pdf')]).warning, /a\.pdf, b\.pdf/);
assert.match(pickCoverPdf([pdf('cover 1.pdf'), pdf('cover 2.pdf'), pdf('key.pdf')]).warning, /cover 1\.pdf, cover 2\.pdf\./);

// A library of books, each with a PDF cover and PNG worksheets, some in subfolders.
const coverBytes = await makePdf([[900, 1200]]);
const pngs = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`page-${i + 1}.png`, new Uint8Array(rgbPng)]));
const root = folder('Library', {
  'Book A': { 'cover.pdf': coverBytes, ...pngs },
  Series: { 'Book B': { 'Book B cover.pdf': coverBytes, 'answers.pdf': await makePdf([[612, 792]]), ...pngs } },
  'Book C': { ...pngs, 'Book C.pdf': '%PDF-1.7\n<< /Creator (Bindery) >>\n%%EOF\n' },
});
const books = await scanBooks(root);
const scan = await scanAnswerKeys(root, books, {});
const picked = new Map(books.map((book) => [book.name, pickCoverPdf(scan.candidatesByBook.get(book))]));
assert.equal(picked.get('Book A').cover.name, 'cover.pdf');
assert.equal(picked.get('Book B').cover.name, 'Book B cover.pdf');
// A PDF Bindery made is never taken as a cover.
assert.equal(picked.get('Book C').cover, null);

// The cover's pages come first at their own size, then every image as a worksheet.
const book = books.find((item) => item.name === 'Book A');
const worksheets = await buildBookPdf(book.imageHandles, PDFLib, { squareCoverCount: 0, title: 'Book A' });
const cover = { ...picked.get('Book A').cover };
const { bytes, record } = await prependCoverPdf(worksheets, cover, PDFLib);
const output = await PDFLib.PDFDocument.load(bytes);
assert.equal(output.getPageCount(), 6);
assert.deepEqual(output.getPage(0).getSize(), { width: 900, height: 1200 });
assert.ok(output.getPages().slice(1).every((page) => page.getWidth() === 612 && page.getHeight() === 792));
assert.equal(output.getTitle(), 'Book A');
assert.deepEqual([record.name, record.path, record.pages], ['cover.pdf', 'Book A/cover.pdf', 1]);

// A broken cover fails that book by name.
await assert.rejects(
  prependCoverPdf(worksheets, { name: 'bad.pdf', handle: fileEntry('not a pdf') }, PDFLib),
  /Cover "bad\.pdf".*not a valid PDF/
);

console.log('PDF cover QA passed: cover picking, library discovery, own-output protection, page order, and bad files.');
