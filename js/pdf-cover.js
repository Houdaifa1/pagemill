// Some books keep their cover as a PDF and only the worksheets as images.
// The cover is found the way answer keys are (see scanAnswerKeys), so the same
// own-output protection applies, and its pages go in front, untouched.

const COVER_NAME = /cover/i;

// One PDF with a book is its cover. With several, the one named "cover" wins;
// anything less clear is reported instead of guessed.
export function pickCoverPdf(found = []) {
  if (found.length === 1) return { cover: found[0], warning: null };
  if (found.length === 0) return { cover: null, warning: 'No cover PDF found for this book.' };
  const named = found.filter((pdf) => COVER_NAME.test(pdf.name));
  if (named.length === 1) return { cover: named[0], warning: null };
  const names = (named.length > 1 ? named : found).map((pdf) => pdf.name).join(', ');
  return {
    cover: null,
    warning: `Several PDFs could be the cover: ${names}. Put "cover" in the name of just one.`,
  };
}

async function readCoverDocument(cover, PDFLib) {
  let file;
  try {
    file = await cover.handle.getFile();
  } catch {
    throw new Error(`Cover "${cover.name}" could not be read. It may have moved. Rescan and try again.`);
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const header = new TextDecoder('latin1').decode(bytes.subarray(0, 1024));
  if (!header.includes('%PDF-')) {
    throw new Error(`Cover "${cover.name}" was not added: it is empty or is not a valid PDF.`);
  }
  let document;
  try {
    document = await PDFLib.PDFDocument.load(bytes, { updateMetadata: false });
  } catch (err) {
    const reason = /encrypt/i.test(String(err?.message || err))
      ? 'it is password-protected or encrypted, so its pages cannot be copied.'
      : 'it is damaged or is not a valid PDF.';
    throw new Error(`Cover "${cover.name}" was not added: ${reason}`);
  }
  if (document.getPageCount() === 0) {
    throw new Error(`Cover "${cover.name}" was not added: it has no pages.`);
  }
  return { document, size: file.size, lastModified: file.lastModified };
}

// The cover's pages keep their own size and content and become pages 1, 2, ….
export async function prependCoverPdf(pdfBytes, cover, PDFLib) {
  const book = await PDFLib.PDFDocument.load(pdfBytes, { updateMetadata: false });
  const { document, size, lastModified } = await readCoverDocument(cover, PDFLib);
  const pages = await book.copyPages(document, document.getPageIndices());
  pages.forEach((page, index) => book.insertPage(index, page));
  return {
    bytes: await book.save(),
    record: { name: cover.name, path: cover.path, size, lastModified, pages: pages.length },
  };
}
