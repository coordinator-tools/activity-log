import { loadLibrary, loadReaders } from '../upload-queue.mjs';
import { convertJournal } from '../convert.mjs';
import { journalText } from '../journal-reader.mjs';
import { parseJournalText } from '../core.mjs';
import * as pdfjs from '../vendor/pdfjs/pdf.mjs';
import init, { HwpDocument } from '../vendor/rhwp/rhwp.js';

const start = document.querySelector('#start');
const report = document.querySelector('#report');
const status = document.querySelector('#status');
const previews = document.querySelector('#previews');
const local =
  location.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  '../vendor/pdfjs/pdf.worker.mjs',
  import.meta.url,
).href;
function progress(text) {
  status.textContent = text;
}
function log(text) {
  report.textContent += text + '\n';
}
function check(ok, message) {
  if (!ok) throw Error(message);
  log('✓ ' + message);
}
function preview(name, canvas) {
  const label = document.createElement('p');
  label.textContent = name;
  previews.append(label, canvas);
}

// Generate actual HWP 5 and HWPX bytes using the bundled WASM editor.
async function journals() {
  const response = await fetch(new URL('../vendor/rhwp/rhwp_bg.wasm', import.meta.url));
  if (!response.ok) throw Error('한글 변환 엔진 로드 실패');
  await init({ module_or_path: new Uint8Array(await response.arrayBuffer()) });
  const doc = HwpDocument.createEmpty();
  try {
    doc.createBlankDocument();
    doc.insertText(0, 0, 0, '2026.11.05 (14:00~15:00) 한글 검사');
    return [
      ['hwp', doc.exportHwp()],
      ['hwpx', doc.exportHwpx()],
    ];
  } finally {
    doc.free();
  }
}

async function convert(extension, bytes) {
  const file = new File([bytes], '가멘토(11월).' + extension);
  const label = extension.toUpperCase();
  await loadReaders(extension);
  const text = await journalText(file, bytes);
  const records = parseJournalText(text);
  check(
    text.includes('한글 검사') &&
      records.length === 1 &&
      records[0].date === '2026-11-05' &&
      records[0].start === '14:00' &&
      records[0].end === '15:00',
    label + ' 원본의 한글 문구·활동 날짜·시간 확인',
  );
  const data = await convertJournal(file, (page, total) =>
    progress(label + ' 변환 중 ' + page + '/' + total),
  );
  const task = pdfjs.getDocument({ data, isEvalSupported: false });
  try {
    const pdf = await task.promise;
    check(pdf.numPages === 1, label + ' 변환 PDF 다시 열기 · 1페이지');
    const page = await pdf.getPage(1);
    const viewport = page.getViewport({ scale: 2 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    await page.render({ canvasContext: context, viewport, background: 'white' }).promise;
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let dark = 0,
      first = -1,
      last = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] < 125 && pixels[i + 3] > 128) {
        const row = Math.floor(i / 4 / canvas.width);
        if (first < 0) first = row;
        last = row;
        dark++;
      }
    }
    check(dark > 200, label + ' PDF의 본문 픽셀 확인');
    const crop = document.createElement('canvas');
    crop.width = canvas.width;
    crop.height = last - first + 41;
    crop.getContext('2d').drawImage(canvas, 0, 20 - first);
    preview(label + ' PDF 본문', crop);
    canvas.width = canvas.height = 0;
  } finally {
    await task.destroy();
  }
}

async function imageOCR() {
  const canvas = document.createElement('canvas');
  canvas.width = 1500;
  canvas.height = 450;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = 'black';
  ctx.font = '64px Arial, sans-serif';
  ctx.fillText('2026.11.05 (14:00-15:00)', 100, 150);
  ctx.fillText('2026.11.12 (16:00-17:00)', 100, 300);
  preview('문자 레이어가 없는 가상 PDF의 이미지', canvas);
  const pdf = await PDFLib.PDFDocument.create();
  const image = await pdf.embedPng(canvas.toDataURL('image/png'));
  pdf.addPage([500, 150]).drawImage(image, { width: 500, height: 150, x: 0, y: 0 });
  const data = await pdf.save();
  const file = new File([data], '가멘토(11월).pdf', { type: 'application/pdf' });
  const analysis = {};
  progress('로컬 문자 인식 엔진 준비 중');
  const text = await journalText(file, data, analysis, progress);
  const result = analysis.ocrActivityText?.trim() || text;
  check(analysis.ocrUsed && analysis.ocrPages?.length === 1, '이미지 PDF의 로컬 OCR 자동 실행');
  log('인식 결과\n' + result);
  const records = parseJournalText(result);
  const actual = records.map((r) => [r.date, r.start, r.end].join(' '));
  check(
    actual.join('|') === '2026-11-05 14:00 15:00|2026-11-12 16:00 17:00',
    '두 회차의 날짜와 시작·종료 시간 정확히 복원',
  );
}

if (!local) log('로컬 HTTP 서버에서만 실행할 수 있습니다.');
start.disabled = !local;
start.onclick = async () => {
  if (!local) return;
  start.disabled = true;
  previews.replaceChildren();
  report.textContent = '';
  progress('한글 원본 만들기');
  const failures = [];
  try {
    await loadLibrary('PDFLib');
    try {
      for (const [extension, bytes] of await journals()) {
        try {
          await convert(extension, bytes);
        } catch (error) {
          failures.push(extension);
          log('오류 · ' + extension + ' · ' + error.message);
        }
      }
    } catch (error) {
      failures.push('한글 원본 생성');
      log('오류 · ' + error.message);
    }
    try {
      await imageOCR();
    } catch (error) {
      failures.push('OCR');
      log('오류 · OCR · ' + error.message);
    }
    log(failures.length ? 'FAIL · ' + failures.join(', ') : 'PASS · HWP · HWPX · 이미지 PDF OCR');
  } catch (error) {
    log('FAIL · ' + error.message);
  } finally {
    progress('검사 완료');
    start.disabled = false;
  }
};
