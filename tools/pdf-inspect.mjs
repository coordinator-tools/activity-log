import * as pdfjs from '../vendor/pdfjs/pdf.mjs';
import { emptyPdfTableRows } from '../pdf-boxes.mjs?v=inspect';
pdfjs.GlobalWorkerOptions.workerSrc = '../vendor/pdfjs/pdf.worker.mjs';
document.querySelector('#file').onchange = async (e) => {
  const file = e.target.files[0],
    task = pdfjs.getDocument({
      data: new Uint8Array(await file.arrayBuffer()),
      cMapUrl: '../vendor/pdfjs/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: '../vendor/pdfjs/standard_fonts/',
      wasmUrl: '../vendor/pdfjs/wasm/',
    });
  const pdf = await task.promise,
    p = await pdf.getPage(1),
    viewport = p.getViewport({ scale: 1 }),
    canvas = document.querySelector('#preview');
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  await p.render({ canvasContext: ctx, viewport, background: 'white' }).promise;
  const text = await p.getTextContent(),
    anchors = text.items
      .filter((t) => /\d{4}\s*[.년/]/.test(t.str ?? ''))
      .map((t) => {
        const [x, y] = viewport.convertToViewportPoint(t.transform[4], t.transform[5]);
        return { x, y };
      }),
    debug = {};
  const boxes = emptyPdfTableRows(
    ctx.getImageData(0, 0, canvas.width, canvas.height),
    anchors,
    debug,
  );
  document.querySelector('#info').textContent = JSON.stringify({
    pages: pdf.numPages,
    anchors,
    boxes,
    debug,
  });
};
