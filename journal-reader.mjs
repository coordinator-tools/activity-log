import { OCR_REQUIRED } from './upload-queue.mjs?v=06-11';
import { createPdfOcr, needsPdfOcr, pdfPageViewport } from './pdf-ocr.mjs?v=2.8.3';
import { emptyPdfTableRows } from './pdf-boxes.mjs?v=20261213-perf';
import { ext, hwpText, emptyWritingBoxes, journalTableIssues } from './core.mjs?v=2.8.3';

export function xml(text) {
  const d = new DOMParser().parseFromString(text, 'application/xml');
  if (d.getElementsByTagName('parsererror').length) throw Error('문서 XML을 읽지 못했습니다.');
  return d;
}
export const elements = (doc, name) => [...doc.getElementsByTagNameNS('*', name)];

async function textPageBoxes(page, anchors) {
  const viewport = pdfPageViewport(page, 1.5),
    canvas = document.createElement('canvas');
  try {
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    await page.render({ canvasContext: context, viewport, background: 'rgb(255,255,255)' }).promise;
    const points = anchors.map((t) => {
      const [x, y] = viewport.convertToViewportPoint(t.transform[4], t.transform[5]);
      return { x, y };
    });
    return emptyPdfTableRows(context.getImageData(0, 0, canvas.width, canvas.height), points);
  } finally {
    canvas.width = canvas.height = 0;
  }
}

// With transfer enabled, PDF.js can detach the caller's disposable input buffer.
export async function journalText(
  file,
  bytes,
  analysis = {},
  onProgress = () => {},
  { transfer = false, deferOcr = false, acquireOcr } = {},
) {
  if (ext(file.name) === 'hwp') return hwpText(bytes, globalThis.CFB, globalThis.pako, analysis);
  if (['hwpx', 'hwtx'].includes(ext(file.name))) {
    const zip = await globalThis.JSZip.loadAsync(bytes);
    const sections = Object.keys(zip.files)
      .filter((n) => /^Contents\/section\d+\.xml$/.test(n))
      .sort((a, b) => +a.match(/\d+/)[0] - +b.match(/\d+/)[0]);
    if (!sections.length) throw Error('HWPX 본문을 찾지 못했습니다.');
    const parts = [];
    for (const section of sections) {
      const doc = xml(await zip.file(section).async('string'));
      parts.push(
        elements(doc, 't')
          .map((t) => t.textContent)
          .join(' '),
      );
      const tables = elements(doc, 'tbl').map((tbl) => ({
        cells: elements(tbl, 'tc')
          .filter(
            (tc) =>
              tc.closest('tbl') === tbl ||
              (() => {
                let parent = tc.parentElement;
                while (parent && parent.localName !== 'tbl') parent = parent.parentElement;
                return parent === tbl;
              })(),
          )
          .map((tc, i) => {
            const address = elements(tc, 'cellAddr')[0],
              span = elements(tc, 'cellSpan')[0];
            return {
              row: +(address?.getAttribute('rowAddr') ?? i),
              col: +(address?.getAttribute('colAddr') ?? 0),
              rowSpan: +(span?.getAttribute('rowSpan') ?? 1),
              colSpan: +(span?.getAttribute('colSpan') ?? 1),
              text: elements(tc, 't')
                .map((t) => t.textContent)
                .join(' '),
              hasObject: ['pic', 'ole', 'equation', 'video', 'shape'].some(
                (tag) => elements(tc, tag).length,
              ),
            };
          }),
      }));
      analysis.emptyBoxes ??= [];
      analysis.emptyBoxes.push(...emptyWritingBoxes(tables));
      analysis.tableIssues ??= [];
      analysis.tableIssues.push(...journalTableIssues(tables));
    }
    return parts.join('\n');
  }
  const pdfjs = await import('./vendor/pdfjs/pdf.mjs');
  const directory = new URL('./vendor/pdfjs/', import.meta.url);
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.mjs', directory).href;
  const task = pdfjs.getDocument({
    data: transfer ? bytes : bytes.slice(),
    cMapUrl: new URL('cmaps/', directory).href,
    cMapPacked: true,
    standardFontDataUrl: new URL('standard_fonts/', directory).href,
    wasmUrl: new URL('wasm/', directory).href,
    isEvalSupported: false,
  });
  let ocr;
  try {
    const pdf = await task.promise,
      parts = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      try {
        const { items } = await page.getTextContent();
        let boxes;
        if (needsPdfOcr(items)) {
          if (deferOcr) throw OCR_REQUIRED;
          analysis.ocrUsed = true;
          if (acquireOcr) ocr ??= await acquireOcr();
          ocr ??= await createPdfOcr((pageNumber, total, status, progress) =>
            onProgress(
              `${file.name} · 이미지 PDF 문자 인식 ${pageNumber}/${total}쪽${status === 'recognizing text' ? ` · ${Math.round((progress || 0) * 100)}%` : ''}`,
            ),
          );
          const result = await ocr.readPage(page, i, pdf.numPages);
          parts.push(result.text);
          boxes = result.emptyBoxes || [];
          analysis.ocrActivityText =
            (analysis.ocrActivityText || '') + '\n' + (result.activityText?.trim() || result.text);
          analysis.ocrPages ??= [];
          analysis.ocrPages.push({ page: i, confidence: result.confidence });
        } else {
          const text = items.map((t) => `${t.str ?? ''}${t.hasEOL ? '\n' : ' '}`).join('');
          parts.push(text);
          analysis.ocrActivityText = (analysis.ocrActivityText || '') + '\n' + text;
          const anchors = items.filter((t) => /\d{4}\s*[.년/]/.test(t.str ?? ''));
          if (anchors.length) boxes = await textPageBoxes(page, anchors);
        }
        if (boxes) {
          analysis.emptyBoxes ??= [];
          analysis.emptyBoxes.push(...boxes.map((_, index) => `${i}쪽 · 빈 활동 행 ${index + 1}:`));
        }
      } finally {
        page.cleanup();
      }
    }
    const text = parts.join('\n');
    if (!text.trim())
      throw Error(
        '자동 문자 인식으로도 내용을 읽지 못했습니다. PDF의 해상도와 글자 상태를 확인해주세요.',
      );
    return text;
  } finally {
    try {
      if (ocr && !acquireOcr) await ocr.terminate();
    } finally {
      await task.destroy();
    }
  }
}
