import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { buildPdfDownload } from '../convert.mjs';
import { readUpload, createUploadQueue, ocrCapacity, OCR_REQUIRED } from '../upload-queue.mjs';
import { activityGrid, clearActivityCell, pdfDateColumn } from '../pdf-ocr.mjs';
import {
  carryoverCandidates,
  carryoverStatus,
  fileReadingStatus,
  journalDownloadFiles,
  reviewDetailFields,
} from '../core.mjs';

test('OCR uses at most two slots and defaults to one on constrained or unknown devices', () => {
  assert.deepEqual(
    [
      {},
      { hardwareConcurrency: 4, deviceMemory: 8 },
      { hardwareConcurrency: 8, deviceMemory: 4 },
      { hardwareConcurrency: 8, deviceMemory: 8 },
    ].map(ocrCapacity),
    [1, 1, 1, 2],
  );
});

test('intake continues through OCR, retains keys, and drains both lanes before unlocking', async () => {
  const seen = [],
    gates = [],
    states = [],
    slots = new Set();
  let idle = 0;
  const queue = createUploadQueue({
    key: (x) => x,
    slots: 2,
    onIdle: () => idle++,
    onState: (s) => states.push(s),
    process: (name) => (name.endsWith('scan') ? OCR_REQUIRED : seen.push(name)),
    processOcr: async (name, slot, notify) => {
      assert(!slots.has(slot));
      slots.add(slot);
      notify('1/2');
      await new Promise((resolve) => gates.push(resolve));
      slots.delete(slot);
      seen.push(name);
    },
  });
  queue.enqueue(['1scan', '2scan', '3scan', 'excel', 'text']);
  await new Promise(setImmediate);
  assert.deepEqual(seen, ['excel', 'text']);
  assert.equal(states.at(-1).completed, 2);
  assert.equal(states.at(-1).active.length, 2);
  assert.deepEqual(states.at(-1).waiting, ['3scan']);
  assert.deepEqual(queue.enqueue(['1scan', '3scan', 'hwp']), { added: 1, duplicates: 2 });
  gates.shift()();
  await new Promise(setImmediate);
  assert.equal(idle, 0);
  assert(queue.running);
  assert.equal(gates.length, 2);
  assert(seen.includes('hwp'));
  gates.forEach((resolve) => resolve());
  await queue.whenIdle();
  assert.equal(idle, 1);
  assert.equal(new Set(seen).size, 6);
});

test('OCR failure frees slot and duplicate lock for retry', async () => {
  const errors = [],
    done = [];
  const q = createUploadQueue({
    key: (x) => x,
    process: () => OCR_REQUIRED,
    processOcr: async (name) => {
      if (!errors.length) throw Error('timeout');
      done.push(name);
    },
    onError: (_, name) => errors.push(name),
  });
  q.enqueue(['a', 'b']);
  await q.whenIdle();
  q.enqueue(['a']);
  await q.whenIdle();
  assert.deepEqual(errors, ['a']);
  assert.deepEqual(done, ['b', 'a']);
});

test('fast path requires a contiguous four-column table and unambiguous cells', () => {
  const width = 400,
    height = 600,
    data = new Uint8ClampedArray(width * height * 4).fill(255);
  const black = (x, y) => data.fill(0, (width * y + x) * 4, (width * y + x) * 4 + 3);
  for (const x of [20, 80, 170, 270, 380]) for (let y = 100; y <= 400; y++) black(x, y);
  for (const y of [100, 200, 300, 400]) for (let x = 20; x <= 380; x++) black(x, y);
  const pixels = { data, width, height },
    column = pdfDateColumn(pixels);
  assert.equal(activityGrid(pixels, column).length, 3);
  // Antialiased scans can have pale horizontal separators.
  for (const y of [100, 200, 300, 400])
    for (let x = 21; x < 380; x++) {
      const k = (y * width + x) * 4;
      data.fill(135, k, k + 3);
    }
  assert.deepEqual(
    activityGrid(pixels, column).map((r) => [r.top, r.height, r.right]),
    [
      [105, 90, 380],
      [205, 90, 380],
      [305, 90, 380],
    ],
  );
  for (let y = 200; y <= 300; y++) black(215, y);
  assert.equal(activityGrid(pixels, column), null);
  assert.equal(activityGrid(pixels, null), null);
  const value = '2026.10.03. (18:00~19:00)';
  assert(clearActivityCell(value));
  for (const invalid of [
    '',
    value + value,
    value.replace('18:', '오후 6:'),
    value.replace('19:00', '19'),
    value.replace('03.', '33.'),
    value.replace('18:00', '18:90'),
  ])
    assert(!clearActivityCell(invalid));
});

test('pending carryover exposes only its actual source filenames by month', () => {
  const files = ['09', '10', '11'].map((month) => ({
    info: { kind: 'excel', person: '가멘토', month: +month, issues: [] },
    file: { name: month + '.xls' },
    records: [{ person: '가멘토', date: '2026-' + month + '-01' }],
  }));
  assert.deepEqual(
    carryoverCandidates(files, '2026-11').map((c) => c.excelNames),
    [['09.xls'], ['10.xls']],
  );
});

test('carryover reasons respect the coordinator exception', () => {
  const item = { person: '가멘토', journals: [], excelCount: 1 };
  assert.deepEqual(carryoverStatus(item, '나코디'), {
    blocked: true,
    reason: '한글·PDF 일지 없음',
  });
  assert.deepEqual(carryoverStatus(item, '가멘토'), { blocked: false, reason: '이월 미선택' });
  item.journals.push({ error: 'read', records: [] });
  assert.match(carryoverStatus(item, '나코디').reason, /읽기 실패/);
  item.journals = [{ records: [{}] }];
  item.excelCount = 0;
  for (const coordinator of ['가멘토', '나코디'])
    assert.deepEqual(carryoverStatus(item, coordinator), {
      blocked: true,
      reason: '엑셀 실적 없음',
    });
});

test('원본 이동 및 PDF.js 버퍼 전송 후에도 일지 사본으로 OCR과 다운로드를 할 수 있다', async () => {
  for (const extension of ['pdf', 'hwp', 'hwpx', 'hwtx']) {
    const data = Uint8Array.of(5, 2, 1, 9);
    const file = new File([data], '가멘토(11월).' + extension, { lastModified: 123 });
    const { source, bytes } = await readUpload(file, true);
    file.arrayBuffer = async () => {
      throw new DOMException('원본 이동', 'NotFoundError');
    };
    structuredClone(bytes, { transfer: [bytes.buffer] });
    assert.equal(bytes.byteLength, 0);
    assert.equal(source.name, file.name);
    assert.equal(source.lastModified, file.lastModified);
    assert.equal(source.size, file.size);
    const retry = await readUpload(source);
    assert.equal(retry.source, source);
    assert.deepEqual(retry.bytes, data);
    assert.deepEqual(new Uint8Array(await source.arrayBuffer()), data);
  }
});

const inaccessible = () =>
  new DOMException(
    'A requested file or directory could not be found at the time an operation was processed.',
    'NotFoundError',
  );
const entryFor = (file) => ({
  file,
  info: { extension: 'pdf', person: '가멘토', kind: 'journal', month: 11, issues: [] },
  records: [],
});
const exportOptions = { coordinator: '나코디', month: '2026-11', target: '2026-11' };

test('처음부터 접근할 수 없는 파일은 업로드·검토·다운로드에서 같은 파일의 재등록을 안내한다', async () => {
  const file = {
    name: '가멘토(11월).pdf',
    arrayBuffer: async () => {
      throw inaccessible();
    },
  };
  const error = await readUpload(file, true).catch((e) => e);
  const failed = { ...entryFor(file), problem: error.problem, error: error.message };
  assert.match(fileReadingStatus(failed).statusText, /다시 넣어/);
  const details = reviewDetailFields(
    {
      person: '가멘토',
      file: file.name,
      text: error.message,
      category: '분석 오류',
      repairHint: error.problem,
    },
    '2026-11',
  );
  assert.equal(details.entryTitle, '파일 읽기 실패');
  assert.deepEqual(
    details.fields.map(([key]) => key),
    ['수정 방법'],
  );
  assert.throws(
    () => journalDownloadFiles([failed], ['가멘토'], '2026-11', '2026-11'),
    /가멘토\(11월\).pdf.*2단계.*다시 넣어/,
  );
});

test('이월 단일 PDF 준비 중 접근이 끊기면 파일명과 해결 방법을 알려준다', async () => {
  const file = {
    name: '가멘토(11월).pdf',
    arrayBuffer: async () => {
      throw inaccessible();
    },
  };
  await assert.rejects(
    buildPdfDownload([entryFor(file)], { ...exportOptions, target: '2026-12' }),
    (error) => {
      assert.match(error.message, /가멘토\(11월\).pdf.*2단계.*다시 넣어/);
      assert.doesNotMatch(error.message, /requested file/);
      return true;
    },
  );
});

test('당월 ZIP과 이월 단일 PDF는 읽은 내용과 일치하고 진행 단계를 전달한다', async (t) => {
  const env = {
    console,
    setTimeout,
    clearTimeout,
    Uint8Array,
    ArrayBuffer,
    TextEncoder,
    TextDecoder,
    Blob,
    setImmediate,
    clearImmediate,
  };
  env.window = env;
  vm.runInNewContext(readFileSync(new URL('../vendor/jszip.min.js', import.meta.url), 'utf8'), env);
  const original = globalThis.JSZip;
  globalThis.JSZip = env.JSZip;
  t.after(() => {
    if (original === undefined) delete globalThis.JSZip;
    else globalThis.JSZip = original;
  });
  const data = Uint8Array.of(37, 80, 68, 70, 45);
  const file = new File([data], '가멘토(11월).pdf');
  const entries = [entryFor(file)],
    stages = [];
  const zip = await buildPdfDownload(entries, exportOptions, (label) => stages.push(label));
  assert.equal(zip.name, '나코디(11월)_활동일지.zip');
  assert.match(stages[0], /PDF 준비 중.*1\/1/);
  assert.match(stages.at(-1), /ZIP 압축 중.*100%/);
  const result = await env.JSZip.loadAsync(await zip.blob.arrayBuffer());
  assert.deepEqual(await result.file(file.name).async('uint8array'), data);
  stages.length = 0;
  const single = await buildPdfDownload(entries, { ...exportOptions, target: '2026-12' }, (label) =>
    stages.push(label),
  );
  assert.equal(single.name, file.name);
  assert.deepEqual(new Uint8Array(await single.blob.arrayBuffer()), data);
  assert.equal(stages.length, 1);
  assert.match(stages[0], /PDF 준비 중/);
});

test('대량 업로드 중 추가 파일과 읽기 실패가 섞여도 중복 없이 끝까지 처리한다', async () => {
  const completed = [],
    failed = [];
  let active = 0,
    maxActive = 0,
    idle = 0;
  const queue = createUploadQueue({
    key: (n) => String(n),
    slots: 2,
    async process(n) {
      if (n % 11 === 0) throw Error('읽기 실패');
      if (n % 3 === 0) return OCR_REQUIRED;
      completed.push(n);
    },
    async processOcr(n) {
      active++;
      maxActive = Math.max(maxActive, active);
      try {
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (n % 7 === 0) throw Error('인식 실패');
        completed.push(n);
      } finally {
        active--;
      }
    },
    onIdle: () => idle++,
    onError: (_, n) => failed.push(n),
  });
  const batch = Array.from({ length: 300 }, (_, i) => i + 1);
  queue.enqueue(batch.slice(0, 150));
  assert.deepEqual(queue.enqueue(batch.slice(100)), { added: 150, duplicates: 50 });
  await queue.whenIdle();
  assert.equal(idle, 1);
  assert.equal(maxActive, 2);
  assert.deepEqual(
    [...completed, ...failed].sort((a, b) => a - b),
    batch,
  );
  assert.deepEqual(
    failed.sort((a, b) => a - b),
    batch.filter((n) => n % 11 === 0 || n % 21 === 0),
  );
});
