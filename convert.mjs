// Browser-local HWP/HWPX -> SVG -> high-resolution PDF. No document upload.
import { loadLibrary } from './upload-queue.mjs?v=06-11';

let runtime;
const base64 = (bytes) => {
  let text = '';
  for (let i = 0; i < bytes.length; i += 32768)
    text += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(text);
};
async function engine() {
  if (!runtime)
    runtime = (async () => {
      const mod = await import('./vendor/rhwp/rhwp.js');
      const read = async (path) => {
        const r = await fetch(new URL(path, import.meta.url));
        if (!r.ok) throw Error('PDF 변환 파일을 불러오지 못했습니다.');
        return new Uint8Array(await r.arrayBuffer());
      };
      const [wasm, regular, bold] = await Promise.all([
        read('./vendor/rhwp/rhwp_bg.wasm'),
        read('./vendor/fonts/NanumGothic-Regular.ttf'),
        read('./vendor/fonts/NanumGothic-Bold.ttf'),
      ]);
      await mod.default({ module_or_path: wasm });
      return {
        mod,
        css: `@font-face{font-family:CoordinatorKorean;src:url(data:font/ttf;base64,${base64(regular)});font-weight:400}@font-face{font-family:CoordinatorKorean;src:url(data:font/ttf;base64,${base64(bold)});font-weight:700}text{font-family:CoordinatorKorean,sans-serif!important}`,
      };
    })().catch((e) => {
      runtime = null;
      throw e;
    });
  return runtime;
}
export async function convertJournal(file, onProgress = () => {}) {
  const { mod, css } = await engine();
  const doc = new mod.HwpDocument(new Uint8Array(await file.arrayBuffer()));
  try {
    const count = doc.pageCount();
    if (!count || count > 100) throw Error('PDF 변환 페이지 수를 확인해주세요.');
    const pdf = await globalThis.PDFLib.PDFDocument.create();
    for (let i = 0; i < count; i++) {
      onProgress(i + 1, count);
      await new Promise((r) => setTimeout(r, 0));
      const source = doc.renderPageSvg(i);
      const parsed = new DOMParser().parseFromString(source, 'image/svg+xml');
      if (parsed.querySelector('parsererror')) throw Error('일지 페이지를 그리지 못했습니다.');
      const svg = parsed.documentElement;
      const view = (svg.getAttribute('viewBox') || '').split(/[ ,]+/).map(Number);
      const width = parseFloat(svg.getAttribute('width')) || view[2],
        height = parseFloat(svg.getAttribute('height')) || view[3];
      if (!(width > 0 && height > 0)) throw Error('일지 페이지 크기를 읽지 못했습니다.');
      const style = parsed.createElementNS('http://www.w3.org/2000/svg', 'style');
      style.textContent = css;
      svg.prepend(style);
      const image = new Image(),
        canvas = document.createElement('canvas');
      const url = URL.createObjectURL(
        new Blob([new XMLSerializer().serializeToString(parsed)], { type: 'image/svg+xml' }),
      );
      let blob;
      try {
        await new Promise((resolve, reject) => {
          image.onload = resolve;
          image.onerror = () => reject(Error('PDF 페이지 이미지 변환 실패'));
          image.src = url;
        });
        const scale = Math.min(3, 5000 / Math.max(width, height));
        canvas.width = Math.ceil(width * scale);
        canvas.height = Math.ceil(height * scale);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = 'white';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.95));
        if (!blob) throw Error('PDF 페이지 저장 실패');
      } finally {
        canvas.width = canvas.height = 0;
        URL.revokeObjectURL(url);
      }
      const jpg = await pdf.embedJpg(await blob.arrayBuffer());
      const page = pdf.addPage([width * 0.75, height * 0.75]);
      page.drawImage(jpg, { x: 0, y: 0, width: width * 0.75, height: height * 0.75 });
    }
    return await pdf.save();
  } finally {
    doc.free();
  }
}

async function journalPdf(entry, progress) {
  const { file, info } = entry;
  try {
    if (info.extension === 'pdf') return await file.arrayBuffer();
    await loadLibrary('PDFLib');
    return await convertJournal(file, progress);
  } catch (error) {
    const unavailable =
      ['NotFoundError', 'NotReadableError', 'SecurityError'].includes(error.name) ||
      /requested file or directory could not be found|could not be read/i.test(error.message);
    if (unavailable)
      throw Error(
        file.name +
          ' · 파일을 다시 읽을 수 없습니다. 2단계 일지 파일에서 이 파일만 빼고, 기기에 저장된 원본을 다시 넣어주세요.',
        { cause: error },
      );
    const reason = /[가-힣]/.test(error.message)
      ? error.message
      : '원본이 열리는지 확인한 뒤 다시 시도해주세요.';
    throw Error(file.name + ' · PDF 준비 실패. ' + reason, { cause: error });
  }
}

// Keep the target month bundled. Only a single carryover is a standalone PDF.
export async function buildPdfDownload(
  selected,
  { coordinator, month, target },
  report = () => {},
) {
  const single = month !== target && selected.length === 1;
  const JSZip = single ? null : await loadLibrary('JSZip');
  const zip = single ? null : new JSZip();
  const monthLabel = Number(month.slice(5)) + '월';
  for (const [i, entry] of selected.entries()) {
    const name = entry.info.person + '(' + monthLabel + ').pdf';
    const position = i + 1 + '/' + selected.length + '개';
    report('PDF 준비 중 · ' + position, entry.file.name);
    const pdf = await journalPdf(entry, (page, total) => {
      report('PDF 변환 중 · ' + position, entry.file.name + ' · ' + page + '/' + total + '쪽');
    });
    if (single) return { blob: new Blob([pdf], { type: 'application/pdf' }), name };
    zip.file(name, pdf);
  }
  let last = -1;
  const compressing = 'PDF ' + selected.length + '개를 ZIP으로 묶고 있습니다.';
  report('ZIP 압축 중…', compressing);
  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' }, ({ percent }) => {
    const value = Math.floor(percent);
    if (value <= last) return;
    last = value;
    report('ZIP 압축 중 · ' + value + '%', compressing);
  });
  const year = month.slice(0, 4) === target.slice(0, 4) ? '' : month.slice(0, 4) + '년 ';
  return { blob, name: coordinator + '(' + year + monthLabel + ')_활동일지.zip' };
}
