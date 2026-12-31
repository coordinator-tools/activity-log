import { parseJournalText, journalWritingDates } from './core.mjs?v=2.8.3';
import { emptyPdfTableRows } from './pdf-boxes.mjs?v=20261213-perf';
// Lazy, same-origin OCR. Images and recognized text never leave this browser.
export function needsPdfOcr(items) {
  // Scans can have a selectable page counter over an image-only journal.
  let label = '';
  for (const item of items) {
    label += String(item.str ?? '').replace(/[\s\u200b\ufeff]/g, '');
    if (label.length > 24) return false;
  }
  return (
    !label ||
    /^(?:[-–—]?\d{1,3}[-–—]?|(?:page)?\d{1,3}(?:of|\/)\d{1,3}|page\d{1,3}|제?\d{1,3}(?:쪽|페이지))$/i.test(
      label,
    )
  );
}

// Trim only pure white margins outside the grid. Keep glyph padding and
// leave the source pixel buffer untouched for empty-row detection.
function textBounds({ data, width, height }, top, bottom) {
  top = Math.max(0, top);
  bottom = Math.min(height, bottom);
  let left = width,
    right = -1,
    first = bottom,
    last = top;
  for (let y = top; y < bottom; y++) {
    for (let x = 0, p = y * width * 4; x < width; x++, p += 4) {
      if (data[p] === 255 && data[p + 1] === 255 && data[p + 2] === 255) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      first = Math.min(first, y);
      last = y;
    }
  }
  if (right < 0) return null;
  left = Math.max(0, left - 24);
  top = Math.max(top, first - 24);
  return {
    left,
    top,
    width: Math.min(width, right + 25) - left,
    height: Math.min(bottom, last + 25) - top,
  };
}

export function pdfDateColumn({ data, width, height }) {
  const columns = [];
  const threshold = Math.max(30, height * 0.18);
  // Walk neighboring pixels together, keeping one count per column.
  const half = Math.ceil(width / 2),
    counts = new Uint32Array(half);
  for (let y = 0; y < height; y++) {
    for (let x = 0, p = y * width * 4; x < half; x++, p += 4) {
      if (data[p] < 100 && data[p + 1] < 100 && data[p + 2] < 100) counts[x]++;
    }
  }
  for (let x = 0; x < half; x++) if (counts[x] > threshold) columns.push(x);
  const groups = [];
  for (const x of columns) {
    if (!groups.length || x - groups.at(-1).at(-1) > 3) groups.push([]);
    groups.at(-1).push(x);
  }
  const edges = groups.map((g) => Math.round((g[0] + g.at(-1)) / 2));
  if (edges.length < 2 || edges[0] > width * 0.18 || edges[1] - edges[0] < width * 0.06)
    return null;
  return { left: edges[0] + 5, top: 0, width: edges[1] - edges[0] - 10, height };
}

// Correct punctuation only inside an explicit two-time interval; never invent digits.
export function normalizeOcrTimes(text) {
  return text.replace(
    /(\(\s*)(\d{1,2})\s*[:.-]\s*(\d{2})\s*~\s*(\d{1,2})\s*[:.-]\s*(\d{2})(?!\d)/g,
    '$1$2:$3 ~ $4:$5',
  );
}

// A colon in a scanned time cell can be read as a digit or disappear.
const cellDate = /\d{4}\s*[.년/-]\s*\d{1,2}\s*[.월/-]\s*\d{1,2}/g;
const timePair =
  /(?:^|[^\d])(?:[01]?\d|2[0-3])\s*:\s*[0-5]\d\s*[~\-〜]\s*(?:[01]?\d|2[0-3])\s*:\s*[0-5]\d(?!\d)/;
export async function readOcrCell(first, retry) {
  const dates = first.match(cellDate) || [];
  if (dates.length !== 1 || timePair.test(normalizeOcrTimes(first)) || !/[:~]/.test(first))
    return first;
  for (const threshold of [165, 210]) {
    const next = normalizeOcrTimes(await retry(threshold));
    const found = next.match(cellDate) || [];
    if (
      found.length === 1 &&
      dates[0].replace(/\s/g, '') === found[0].replace(/\s/g, '') &&
      timePair.test(next)
    )
      return next;
  }
  return first;
}

function dateRegions(pixels, column, threshold = 100) {
  const lines = [];
  for (let y = 0; y < column.height; y++) {
    let dark = 0;
    for (let x = 0, n = (y * pixels.width + column.left) * 4; x < column.width; x++, n += 4) {
      if (
        pixels.data[n] < threshold &&
        pixels.data[n + 1] < threshold &&
        pixels.data[n + 2] < threshold
      )
        dark++;
    }
    if (dark > column.width * 0.85 && (!lines.length || y - lines.at(-1) > 8)) lines.push(y);
  }
  const boundaries = [0, ...lines, column.height];
  return boundaries
    .slice(0, -1)
    .map((top, i) => ({ ...column, top: top + 5, height: boundaries[i + 1] - top - 10 }))
    .filter((r) => r.height > 20);
}

// Only skip photo and prose columns for a clearly ruled activity table.
export function activityGrid(pixels, column) {
  if (!column) return null;
  const { width, height, data } = pixels,
    body = [];
  for (const row of dateRegions(pixels, column, 150)) {
    if (
      row.height < height * 0.06 ||
      row.top < height * 0.08 ||
      row.top + row.height > height * 0.95
    )
      continue;
    const edges = [];
    for (let x = 0; x < width; x++) {
      let dark = 0;
      for (let y = row.top; y < row.top + row.height; y += 4) {
        const k = (width * y + x) * 4;
        if (data[k] < 150 && data[k + 1] < 150 && data[k + 2] < 150) dark++;
      }
      if (dark * 4 > row.height * 0.98 && (!edges.length || x - edges.at(-1) > 6)) edges.push(x);
    }
    if (
      edges.length !== 5 ||
      Math.abs(edges[0] + 5 - column.left) > 4 ||
      Math.abs(edges[1] - 5 - column.left - column.width) > 4 ||
      edges[4] < width * 0.8 ||
      edges.slice(2).some((x, i) => x - edges[i + 1] < width * 0.1)
    )
      continue;
    const prev = body.at(-1);
    if (prev && prev.top + prev.height + 10 !== row.top) return null;
    body.push({ ...row, right: edges[4] });
  }
  return body.length ? body : null;
}

export function clearActivityCell(text) {
  try {
    if (parseJournalText(text).length !== 1) return false;
  } catch {
    return false;
  }
  return (
    (text.match(cellDate) || []).length === 1 &&
    !/오전|오후|\d\s*시/.test(text) &&
    (text.match(/\d\s*:\s*\d/g) || []).length === 2 &&
    timePair.test(text)
  );
}

// Keep the page and its table coordinates on the same bounded pixel grid.
export function pdfPageViewport(page, maxScale) {
  const original = page.getViewport({ scale: 1 });
  const scale = Math.min(maxScale, 3200 / Math.max(original.width, original.height));
  return page.getViewport({ scale });
}

export async function createPdfOcr(onProgress = () => {}) {
  const { default: Tesseract } = await import('./vendor/ocr/tesseract.esm.min.js');
  const { createWorker } = Tesseract;
  const base = new URL('./vendor/ocr/', import.meta.url);
  let progress = () => {};
  let worker, stopping;
  const failure = new AbortController();
  const { signal } = failure;
  const terminate = () => (stopping ??= worker.terminate());
  const bounded = async (promise) => {
    // A shared pending promise would retain every completed result until the
    // end of an upload batch. Listen for failures only while this call runs.
    let timer, onFailure;
    try {
      return await Promise.race([
        new Promise((_, reject) => {
          onFailure = () => reject(signal.reason);
          if (signal.aborted) return onFailure();
          signal.addEventListener('abort', onFailure);
          timer = setTimeout(() => {
            failure.abort(
              Error(
                '이미지 PDF 문자 인식 시간이 초과되었습니다. 해당 파일을 확인한 뒤 다시 넣어주세요.',
              ),
            );
            if (worker) void terminate().catch(() => {});
          }, 120000);
        }),
        promise,
      ]);
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', onFailure);
    }
  };
  const startup = createWorker(['kor', 'eng'], 1, {
    workerPath: new URL('worker.min.js', base).href,
    corePath: base.href,
    langPath: new URL('lang/', base).href,
    workerBlobURL: false,
    gzip: true,
    logger: (message) => progress(message),
    errorHandler: (error) => {
      failure.abort(
        Error(`이미지 PDF 문자 인식을 완료하지 못했습니다: ${error?.message || String(error)}`),
      );
    },
  });
  try {
    worker = await bounded(startup);
    await bounded(
      worker.setParameters({ preserve_interword_spaces: '1', tessedit_pageseg_mode: '6' }),
    );
  } catch (error) {
    if (worker) await terminate();
    else startup.then((w) => w.terminate()).catch(() => {});
    throw error;
  }
  return {
    setProgress(callback) {
      onProgress = callback;
    },
    async readPage(page, pageNumber, total) {
      progress = (message) => onProgress(pageNumber, total, message.status, message.progress);
      onProgress(pageNumber, total, 'recognizing text', 0);
      const viewport = pdfPageViewport(page, 3),
        canvas = document.createElement('canvas');
      try {
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const context = canvas.getContext('2d');
        await page.render({ canvasContext: context, viewport, background: 'rgb(255,255,255)' })
          .promise;
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
        const column = pdfDateColumn(pixels),
          body = activityGrid(pixels, column);
        let activityText = '';
        const anchors = [];
        let hasDatedCell = false;
        if (body) {
          const readRegion = async ({ left = 0, top, width = canvas.width, height }) => {
            const crop = document.createElement('canvas');
            try {
              crop.width = width;
              crop.height = height;
              crop
                .getContext('2d')
                .drawImage(canvas, left, top, width, height, 0, 0, width, height);
              return (await bounded(worker.recognize(crop, {}, { text: true }))).data;
            } finally {
              crop.width = crop.height = 0;
            }
          };
          const points = body.map((r) => ({ x: r.left + 10, y: r.top + r.height / 2 }));
          // Only omit rows independently confirmed empty across all columns.
          const emptyBoxes = emptyPdfTableRows(pixels, points);
          const rows = body.filter(
            (row) =>
              !emptyBoxes.some((box) => box.top < row.top && box.bottom > row.top + row.height),
          );
          const cells = [];
          for (const row of rows) {
            const cell = await readRegion(row);
            const text = cell.text || '';
            if (!text.trim()) continue;
            if (text.match(cellDate)) hasDatedCell = true;
            if (!clearActivityCell(text) || !(cell.confidence >= 65)) break;
            cells.push(cell);
          }
          if (cells.length && cells.length === rows.length) {
            const top = body.at(-1).top + body.at(-1).height + 5;
            const readBand = (start, end) => {
              const bounds = textBounds(pixels, start, end);
              return bounds ? readRegion(bounds) : { text: '', confidence: 0 };
            };
            const footer = await readBand(top, canvas.height);
            const header = await readBand(0, body[0].top - 5);
            // The signature often appears on a separate final page.
            const datedFooter =
              footer.confidence >= 65 &&
              journalWritingDates(footer.text).length === 1 &&
              (footer.text.match(cellDate) || []).length === 1;
            const continuation =
              pageNumber < total &&
              !footer.text.match(cellDate) &&
              (footer.confidence >= 65 || !footer.text.trim());
            if (
              (datedFooter || continuation) &&
              !timePair.test(footer.text) &&
              !header.text.match(cellDate) &&
              !timePair.test(header.text) &&
              /멘토|일지|활동/.test(header.text)
            ) {
              return {
                text: [header, ...cells, footer].map((c) => c.text).join('\n'),
                activityText: cells.map((c) => c.text).join('\n'),
                confidence: Math.min(
                  ...cells.map((c) => c.confidence),
                  footer.text.trim() ? footer.confidence : 100,
                ),
                emptyBoxes,
              };
            }
          }
        }
        // On ruled forms only, leave the date column, headings and signature intact.
        // Mask photo and prose cells on the OCR copy, never the source PDF or the
        // pixel buffer used to detect blank rows. A row may continue on a new page.
        if (body && hasDatedCell) {
          const x = column.left + column.width + 10;
          context.fillStyle = '#fff';
          for (const row of body) context.fillRect(x, row.top, row.right - x, row.height);
        }
        const { data } = await bounded(worker.recognize(canvas, {}, { text: true }));
        if (column) {
          const periods = /오전|오후|\d\s*시/.test(data.text || '');
          await bounded(worker.reinitialize(periods ? ['kor', 'eng'] : 'eng'));
          await bounded(
            worker.setParameters({
              tessedit_pageseg_mode: '6',
              tessedit_char_whitelist: periods ? '' : '0123456789.:~-()/ ',
              preserve_interword_spaces: '1',
            }),
          );
          try {
            const regions = dateRegions(pixels, column);
            const texts = [];
            for (const region of regions) {
              const crop = document.createElement('canvas');
              crop.width = region.width;
              crop.height = region.height;
              try {
                crop
                  .getContext('2d')
                  .drawImage(
                    canvas,
                    region.left,
                    region.top,
                    region.width,
                    region.height,
                    0,
                    0,
                    crop.width,
                    crop.height,
                  );
                const result = await bounded(worker.recognize(crop, {}, { text: true }));
                const cell = await readOcrCell(result.data.text || '', async (threshold) => {
                  const ctx = crop.getContext('2d'),
                    image = ctx.createImageData(crop.width, crop.height);
                  for (let y = 0, j = 0; y < crop.height; y++) {
                    for (
                      let x = 0, k = ((region.top + y) * pixels.width + region.left) * 4;
                      x < crop.width;
                      x++, k += 4, j += 4
                    ) {
                      const gray = (pixels.data[k] + pixels.data[k + 1] + pixels.data[k + 2]) / 3;
                      image.data[j] =
                        image.data[j + 1] =
                        image.data[j + 2] =
                          gray < threshold ? 0 : 255;
                      image.data[j + 3] = 255;
                    }
                  }
                  ctx.putImageData(image, 0, 0);
                  return (
                    (await bounded(worker.recognize(crop, {}, { text: true }))).data.text || ''
                  );
                });
                texts.push(cell);
                if (/\d{4}\s*[.년/-]\s*\d{1,2}\s*[.월/-]\s*\d{1,2}/.test(result.data.text || ''))
                  anchors.push({ x: column.left + 10, y: region.top + region.height / 2 });
              } finally {
                crop.width = crop.height = 0;
              }
            }
            activityText = normalizeOcrTimes(texts.join('\n'));
          } finally {
            if (!signal.aborted) {
              await bounded(worker.reinitialize(['kor', 'eng']));
              await bounded(
                worker.setParameters({
                  preserve_interword_spaces: '1',
                  tessedit_pageseg_mode: '6',
                  tessedit_char_whitelist: '',
                }),
              );
            }
          }
        }
        return {
          text: data.text || '',
          activityText,
          confidence: data.confidence,
          emptyBoxes: anchors.length ? emptyPdfTableRows(pixels, anchors) : [],
        };
      } finally {
        canvas.width = canvas.height = 0;
      }
    },
    terminate,
  };
}
