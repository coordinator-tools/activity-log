import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import {
  mentorActivityCounts,
  activeMentorNames,
  cafePostText,
  carryoverCandidates,
  carryoverKey,
  journalDownloadFiles,
  monthlyJournals,
  displayFileName,
  detailIssue,
  reviewDetailFields,
  parseJournalText,
  correctionDescription,
  HEADERS,
  excelRecords,
  readExcelJournal,
  xlsxBodyXML,
  selectJournal,
  review,
  finalData,
  partialFinalData,
} from '../core.mjs';
const record = (person, start = '14:00', end = '15:00') => ({
  person,
  date: '2026-11-01',
  start,
  end,
  activity: '멘토링 활동',
  values: [person],
  cells: [],
});
const journal = (extension, start = '13:00', end = '14:00') => ({
  file: { name: `김코디(11월).${extension}` },
  info: { person: '김코디', kind: 'journal', extension, issues: [], month: 11 },
  records: [{ ...record('김코디', start, end), content: '' }],
  text: '작성일 2026.11.30',
});
const excel = (records) => ({
  file: { name: '김코디(11월).xlsx' },
  info: { person: '김코디', kind: 'excel', issues: [], month: 11 },
  records,
});
test('HWP+PDF pair still compares final PDF with Excel and retains both writing-date checks', () => {
  const h = journal('hwp'),
    p = journal('pdf'),
    e = excel([record('김코디')]);
  assert.equal(selectJournal([h, p]).file, p);
  const r = review([h, p, e], ['김코디'], '2026-11');
  assert(!r.issues.some((x) => x.category === '중복 제출'));
  assert(r.corrections.some((x) => x.field === '시작시간' && x.to === '1300'));
  assert(!r.issues.some((x) => x.text.includes('시간 불일치')));
  h.text = '작성일 2026.10.31';
  assert(
    review([h, p, e], ['김코디'], '2026-11').issues.some((x) => x.category === '작성일 확인 필요'),
  );
  assert(selectJournal([p, { ...p }]).duplicate);
  assert(selectJournal([h, journal('hwpx'), p]).duplicate);
});
test('different activity records in original and final PDF require review', () => {
  const r = review(
    [journal('hwp'), journal('pdf', '14:00', '15:00'), excel([record('김코디')])],
    ['김코디'],
    '2026-11',
  );
  assert(r.issues.some((x) => x.text.includes('한글 원본과 PDF')));
});
test('Excel internal person cannot silently override filename owner for payments', () => {
  const e = excel([record('이멘토')]);
  assert(
    review([e], ['김코디', '이멘토'], '2026-11').issues.some(
      (x) => x.category === '이름 확인 필요',
    ),
  );
  assert.throws(() => finalData([e], ['김코디', '이멘토'], '김코디', '2026-11'), /엑셀 봉사자명/);
});
test('actual SheetJS workbook whose used range starts at C4 is parsed without losing identifiers', () => {
  const c = { console, TextDecoder, TextEncoder, Uint8Array, ArrayBuffer };
  vm.createContext(c);
  vm.runInContext(readFileSync(new URL('../vendor/xlsx.full.min.js', import.meta.url), 'utf8'), c);
  const X = c.XLSX,
    ws = {};
  X.utils.sheet_add_aoa(
    ws,
    [
      HEADERS,
      ['김코디', '000123', 'id', '0303', '멘토링 활동', '20261101', '1400', '0100', 'S', '소속'],
    ],
    { origin: 'C4' },
  );
  ws['!ref'] = 'C4:L5';
  const wb = X.utils.book_new();
  X.utils.book_append_sheet(wb, ws, '실적');
  const rows = excelRecords(X.write(wb, { type: 'array', bookType: 'xlsx' }), X);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].person, '김코디');
  assert.equal(rows[0].date, '2026-11-01');
  assert.equal(rows[0].values[1], '000123');
  assert.equal(rows[0].location.row, 5);
  assert.equal(rows[0].location.columns[5], 'H5');
});

test('export template has no undeclared compatibility prefixes or original cloud paths', async () => {
  const c = {
    console,
    setTimeout,
    clearTimeout,
    setImmediate,
    Uint8Array,
    ArrayBuffer,
    TextEncoder,
    TextDecoder,
  };
  vm.createContext(c);
  vm.runInContext(readFileSync(new URL('../vendor/jszip.min.js', import.meta.url), 'utf8'), c);
  const zip = await c.JSZip.loadAsync(
    new Uint8Array(readFileSync(new URL('../assets/performance-template.xlsx', import.meta.url))),
  );
  for (const name of Object.keys(zip.files).filter((n) => n.endsWith('.xml'))) {
    const xml = await zip.file(name).async('string');
    const declared = new Set([...xml.matchAll(/xmlns:([\w]+)=/g)].map((m) => m[1]));
    for (const m of xml.matchAll(/(?:[\w]+:)?Ignorable="([^"]+)"/g))
      for (const prefix of m[1].split(/\s+/))
        assert(declared.has(prefix), `${name}: undeclared ${prefix}`);
    assert(!xml.includes('sharepoint.com/personal/'));
  }
  const sheet = await zip.file('xl/worksheets/sheet2.xml').async('string');
  assert.equal((sheet.match(/<c\s[^>]*r="[A-J]1"/g) || []).length, 10);
});

test('uploads arriving during processing are queued once and processed serially', async () => {
  const { createUploadQueue } = await import('../upload-queue.mjs');
  let release;
  const gate = new Promise((r) => (release = r)),
    seen = [],
    completed = new Set();
  let active = 0,
    maxActive = 0,
    starts = 0,
    idles = 0;
  const q = createUploadQueue({
    key: (f) => f.name,
    exists: (f) => completed.has(f.name),
    onStart: () => starts++,
    onIdle: () => idles++,
    process: async (f) => {
      maxActive = Math.max(maxActive, ++active);
      if (f.name === 'first') await gate;
      seen.push(f.name);
      completed.add(f.name);
      active--;
    },
  });
  assert.equal(q.enqueue([{ name: 'first' }]).added, 1);
  assert(q.running);
  assert.deepEqual(
    q.enqueue([{ name: 'second' }, { name: 'first' }, { name: 'third' }, { name: 'second' }]),
    { added: 2, duplicates: 2 },
  );
  assert.equal(q.pending, 2);
  release();
  await q.whenIdle();
  assert.deepEqual(seen, ['first', 'second', 'third']);
  assert.equal(maxActive, 1);
  assert.equal(starts, 1);
  assert.equal(idles, 1);
  assert.equal(q.running, false);
  assert.deepEqual(q.enqueue([{ name: 'first' }]), { added: 0, duplicates: 1 });
  q.enqueue([{ name: 'fourth' }]);
  await q.whenIdle();
  assert.equal(seen.at(-1), 'fourth');
  assert.equal(idles, 2);
});
test('one failed upload does not discard remaining or subsequently queued files', async () => {
  const { createUploadQueue } = await import('../upload-queue.mjs');
  const errors = [],
    seen = [];
  const q = createUploadQueue({
    key: (f) => f.name,
    onError: (e, f) => errors.push(f.name),
    process: async (f) => {
      if (f.name === 'bad') throw Error('fixture error');
      seen.push(f.name);
    },
  });
  q.enqueue([{ name: 'bad' }, { name: 'good' }]);
  q.enqueue([{ name: 'later' }]);
  await q.whenIdle();
  assert.deepEqual(errors, ['bad']);
  assert.deepEqual(seen, ['good', 'later']);
  assert(!q.running);
});

test('canonical filename duplicates are excluded after renaming, while HWP and PDF coexist', async () => {
  const { identifyFile } = await import('../core.mjs');
  const { createUploadQueue, findCanonicalDuplicate } = await import('../upload-queue.mjs');
  const files = [],
    skipped = [];
  const q = createUploadQueue({
    key: (f) => JSON.stringify([f.name, f.size]),
    process: async (file) => {
      const info = identifyFile(file.name, ['홍길동']);
      if (findCanonicalDuplicate(files, info)) {
        skipped.push(file.name);
        return;
      }
      files.push({ file, info });
    },
  });
  q.enqueue([{ name: '홍길동(11월).hwp', size: 1 }]);
  await q.whenIdle();
  q.enqueue([
    { name: '홍길동(11월).hwp', size: 2 },
    { name: '홍길동(11월)(1).hwp', size: 3 },
    { name: '홍길동 (11월).hwp', size: 4 },
    { name: '홍길동(11월).pdf', size: 5 },
    { name: '홍길동(12월).hwp', size: 6 },
  ]);
  await q.whenIdle();
  assert.equal(skipped.length, 3);
  assert.deepEqual(
    files.map((f) => f.info.canonical),
    ['홍길동(11월).hwp', '홍길동(11월).pdf', '홍길동(12월).hwp'],
  );
  const unresolved = { info: identifyFile('기타.hwp', ['홍길동']) };
  assert.equal(findCanonicalDuplicate([unresolved], unresolved.info), null);
  const assigned = identifyFile('기타(11월).hwp', ['홍길동'], [], '홍길동');
  assert.equal(findCanonicalDuplicate(files, assigned), files[0]);
});

test('empty writing cells are reported without treating pictures or blank prose as unused boxes', async () => {
  const { emptyWritingBoxes, hwpTables } = await import('../core.mjs');
  const c = (row, col, text = '', hasObject = false) => ({ row, col, text, hasObject, rowSpan: 1 });
  assert.equal(
    emptyWritingBoxes([{ cells: [c(0, 0, '활동내용'), c(0, 1, '학습 지도'), c(1, 0), c(1, 1)] }])
      .length,
    1,
  );
  assert.equal(emptyWritingBoxes([{ cells: [c(0, 0, '활동내용'), c(0, 1)] }]).length, 1);
  assert.equal(emptyWritingBoxes([{ cells: [c(0, 0, '활동내용'), c(0, 1, '', true)] }]).length, 0);
  assert.equal(emptyWritingBoxes([{ cells: [c(0, 0, '멘토명'), c(0, 1)] }]).length, 0);
  assert.equal(
    emptyWritingBoxes([
      { cells: [c(0, 0, '활동내용'), { ...c(0, 1, '', true), rowSpan: 2 }, c(1, 0)] },
    ]).length,
    0,
  );
  const cell = (row, col) => {
    const data = new Uint8Array(34),
      v = new DataView(data.buffer);
    v.setUint16(8, col, true);
    v.setUint16(10, row, true);
    v.setUint16(12, 1, true);
    v.setUint16(14, 1, true);
    return { tag: 72, level: 2, data };
  };
  const text = (t) => ({ tag: 67, level: 3, data: new Uint8Array(), text: t });
  const records = [
    { tag: 71, level: 1, data: new TextEncoder().encode(' lbt') },
    cell(0, 0),
    text('활동내용'),
    cell(0, 1),
    text('   '),
  ];
  const tables = hwpTables(records);
  assert.equal(tables[0].cells.length, 2);
  assert.equal(emptyWritingBoxes(tables).length, 1);
  records.push({ tag: 71, level: 3, data: new TextEncoder().encode(' osg') });
  assert.equal(emptyWritingBoxes(hwpTables(records)).length, 0);
  const f = {
    file: { name: '김코디(11월).hwp' },
    info: { person: '김코디', kind: 'journal', issues: [], month: 11 },
    text: '작성일 2026.11.30',
    records: [],
    emptyBoxes: ['표 1 · 2행:'],
  };
  assert(
    review([f], ['김코디'], '2026-11').issues.some(
      (i) => i.category === '빈 작성 칸' && i.text.includes('삭제해주세요'),
    ),
  );
});

test('HWP stream extraction retains empty writing box metadata', async () => {
  const { hwpText } = await import('../core.mjs');
  const c = { console, Uint8Array, ArrayBuffer, TextEncoder, TextDecoder };
  vm.createContext(c);
  vm.runInContext(readFileSync(new URL('../vendor/cfb.min.js', import.meta.url), 'utf8'), c);
  const C = c.CFB,
    doc = C.utils.cfb_new();
  const head = new Uint8Array(256);
  head.set(new TextEncoder().encode('HWP Document File'));
  C.utils.cfb_add(doc, 'FileHeader', head);
  const rec = (tag, level, data) => {
    const out = new Uint8Array(4 + data.length);
    new DataView(out.buffer).setUint32(0, tag | (level << 10) | (data.length << 20), true);
    out.set(data, 4);
    return out;
  };
  const cell = (col) => {
    const d = new Uint8Array(34),
      v = new DataView(d.buffer);
    v.setUint16(8, col, true);
    v.setUint16(12, 1, true);
    v.setUint16(14, 1, true);
    return rec(72, 2, d);
  };
  const records = [
    rec(71, 1, new TextEncoder().encode(' lbt')),
    cell(0),
    rec(66, 2, new Uint8Array(24)),
    rec(67, 3, new Uint8Array(Buffer.from('활동내용', 'utf16le'))),
    cell(1),
    rec(66, 2, new Uint8Array(24)),
    rec(67, 3, new Uint8Array(Buffer.from('  ', 'utf16le'))),
  ];
  const bytes = new Uint8Array(records.reduce((n, r) => n + r.length, 0));
  let offset = 0;
  for (const r of records) {
    bytes.set(r, offset);
    offset += r.length;
  }
  C.utils.cfb_add(doc, 'BodyText/Section0', bytes);
  const analysis = {};
  const text = hwpText(new Uint8Array(C.write(doc, { type: 'array' })), C, null, analysis);
  assert(text.includes('활동내용'));
  assert.equal(analysis.emptyBoxes.length, 1);
});

test('a full unused activity row is detected in HWP tables and rendered PDF grids', async () => {
  const { emptyWritingBoxes } = await import('../core.mjs');
  const { emptyPdfTableRows } = await import('../pdf-boxes.mjs');
  const cells = [];
  for (let row = 0; row < 3; row++)
    for (let col = 0; col < 4; col++)
      cells.push({
        row,
        col,
        text: row < 2 ? (col === 0 ? `2026.11.${row + 1}` : '활동 기록') : '',
        hasObject: false,
      });
  assert.equal(emptyWritingBoxes([{ cells }]).length, 1);
  const width = 300,
    height = 240,
    data = new Uint8ClampedArray(width * height * 4).fill(255),
    ink = (x, y) => {
      const i = (y * width + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = 0;
    };
  for (const y of [20, 80, 140, 210]) for (let x = 10; x <= 290; x++) ink(x, y);
  for (const x of [10, 80, 170, 290]) for (let y = 20; y <= 210; y++) ink(x, y);
  for (let x = 22; x < 45; x++) {
    ink(x, 45);
    ink(x, 105);
  }
  const anchors = [
    { x: 25, y: 50 },
    { x: 25, y: 110 },
  ];
  assert.equal(emptyPdfTableRows({ data, width, height }, anchors).length, 1);
  assert.equal(emptyPdfTableRows({ data, width, height }, []).length, 0);
  for (let y = 160; y < 180; y++) for (let x = 100; x < 120; x++) ink(x, y);
  assert.equal(emptyPdfTableRows({ data, width, height }, anchors).length, 0);
});

test('HanCell rich text extensions do not prevent reading activity sheets', async () => {
  const c = {
    console,
    setTimeout,
    clearTimeout,
    setImmediate,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    ArrayBuffer,
  };
  vm.createContext(c);
  for (const file of ['xlsx.full.min.js', 'jszip.min.js'])
    vm.runInContext(readFileSync(new URL('../vendor/' + file, import.meta.url), 'utf8'), c);
  const X = c.XLSX,
    w = X.utils.book_new();
  X.utils.book_append_sheet(
    w,
    X.utils.aoa_to_sheet([
      HEADERS,
      ['검증멘토', '00123', 'id', '0303', '멘토링 활동', '20261101', '1400', '0100', 'S', '소속'],
    ]),
    '실적',
  );
  const zip = await c.JSZip.loadAsync(
    new Uint8Array(X.write(w, { type: 'array', bookType: 'xlsx', bookSST: true })),
  );
  let shared = await zip.file('xl/sharedStrings.xml').async('string');
  shared = shared.replace(
    '<t>검증멘토</t>',
    '<r><rPr><hs:size xmlns:hs="http://www.hancom.co.kr/office/2009/hsoffice" val="11"/></rPr><t>검증멘토</t></r>',
  );
  zip.file('xl/sharedStrings.xml', shared);
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  const rows = excelRecords(bytes, X);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].person, '검증멘토');
  assert.equal(rows[0].values[1], '00123');
  const withMissing = {
    ...X,
    read: (bytes, options) => {
      const result = X.read(bytes, options);
      result.SheetNames.unshift('누락시트');
      return result;
    },
  };
  assert.equal(excelRecords(bytes, withMissing).length, 1);
});

test('cell background images count as filled boxes while unused rows remain detectable', async () => {
  const { hwpImageFillIds, hwpTables, emptyWritingBoxes } = await import('../core.mjs');
  const fill = new Uint8Array(36),
    fv = new DataView(fill.buffer);
  fv.setUint32(32, 2, true);
  const bytes = new Uint8Array(40);
  new DataView(bytes.buffer).setUint32(0, 20 | (36 << 20), true);
  bytes.set(fill, 4);
  const ids = hwpImageFillIds(bytes);
  assert(ids.has(1));
  const cell = new Uint8Array(34),
    cv = new DataView(cell.buffer);
  cv.setUint16(8, 1, true);
  cv.setUint16(10, 3, true);
  cv.setUint16(12, 1, true);
  cv.setUint16(14, 1, true);
  cv.setUint16(32, 1, true);
  const table = hwpTables(
    [
      { tag: 71, level: 1, data: new TextEncoder().encode(' lbt') },
      { tag: 72, level: 2, data: cell },
    ],
    ids,
  )[0];
  assert(table.cells[0].hasObject);
  table.cells.push(
    { row: 3, col: 0, text: '2026.11.06', hasObject: false },
    { row: 4, col: 0, text: '', hasObject: false },
    { row: 4, col: 1, text: '', hasObject: false },
  );
  const issues = emptyWritingBoxes([table]);
  assert.equal(issues.length, 1);
  assert(issues[0].includes('빈 작성 행'));
});

test('photo column blank text is not a request to delete a writing box', async () => {
  const { emptyWritingBoxes } = await import('../core.mjs');
  const cells = [
    { row: 0, col: 0, text: '활동일시' },
    { row: 0, col: 1, text: '활동사진' },
    { row: 1, col: 0, text: '2026.11.14' },
    { row: 1, col: 1, text: '' },
    { row: 2, col: 0, text: '' },
    { row: 2, col: 1, text: '' },
  ];
  const issues = emptyWritingBoxes([{ cells }]);
  assert.equal(issues.length, 1);
  assert(issues[0].includes('11월 14일 활동 다음'));
});

// Synthetic records only: never commit participants' documents.
test('journal repairs name, calendar date, start, duration and explicit activity in export without source mutation', () => {
  const h = journal('hwp', '09:30', '11:00');
  h.records[0].date = '2026-11-04';
  h.records[0].activity = '멘토링활동(코디회의)';
  const r = {
    person: '오타',
    date: '2026-11-05',
    start: '14:00',
    end: '15:00',
    activity: '멘토링 활동',
    values: [
      '오타',
      '000123',
      'id',
      '0303',
      '멘토링 활동',
      '2026/11/05',
      '1400',
      '0100',
      'S',
      '소속',
    ],
    cells: [],
  };
  r.cells = r.values.map((v) => ({ v, t: 's' }));
  const e = excel([r]),
    before = JSON.stringify([h, e]);
  const result = finalData([h, e], [], '김코디', '2026-11');
  const row = result.rows[0];
  assert.equal(row.person, '김코디');
  assert.equal(row.date, '2026-11-04');
  assert.equal(row.start, '09:30');
  assert.equal(row.end, '11:00');
  assert.deepEqual(row.values.slice(4, 8), ['멘토링 활동(코디 회의)', '20261104', '0930', '0130']);
  assert.equal(row.values[1], '000123');
  assert.equal(row.cells[1].v, '000123');
  assert.equal(result.fees[0].amount, 0);
  assert.equal(result.corrections.length, 5);
  assert.equal(JSON.stringify([h, e]), before);
  const partial = partialFinalData([h, e], [], '김코디', '2026-11');
  assert.deepEqual(partial.rows, result.rows);
  assert.deepEqual(partial.corrections, result.corrections);
});
test('dates match reordered Excel records and one remaining date typo; ambiguous dates stay for review', () => {
  const h = journal('pdf');
  h.records = [
    { date: '2026-11-01', start: '09:00', end: '10:30' },
    { date: '2026-11-02', start: '14:00', end: '15:00' },
  ];
  const rows = ['2026-11-02', '2026-11-03'].map((date) => ({
    ...record('김코디'),
    date,
    values: ['김코디', '', '', '', '멘토링 활동', date, '1400', '0100', '', '소속'],
  }));
  const result = finalData([h, excel(rows)], [], '김코디', '2026-11');
  assert.deepEqual(
    result.rows.map((r) => r.date),
    ['2026-11-02', '2026-11-01'],
  );
  assert.equal(result.rows[1].values[7], '0130');
  const ambiguous = journal('pdf');
  ambiguous.records = [
    { date: '2026-11-01', start: '09:00', end: '10:00' },
    { date: '2026-11-01', start: '11:00', end: '12:00' },
  ];
  assert(
    review([ambiguous, excel(rows)], ['김코디'], '2026-11').issues.some(
      (i) => i.category === '자동 수정 확인',
    ),
  );
});
test('Excel parser retains malformed dates and clocks for journal repair, blocks them without a readable journal', () => {
  const c = { console, TextDecoder, TextEncoder, Uint8Array, ArrayBuffer };
  vm.createContext(c);
  vm.runInContext(readFileSync(new URL('../vendor/xlsx.full.min.js', import.meta.url), 'utf8'), c);
  const X = c.XLSX;
  const sheet = X.utils.aoa_to_sheet([
    HEADERS,
    ['오타', '000123', 'id', '0303', '멘토링활동', '잘못된날짜', '오타', '오타', 'S', '소속'],
  ]);
  const wb = X.utils.book_new();
  X.utils.book_append_sheet(wb, sheet, '실적');
  const rows = excelRecords(X.write(wb, { type: 'array', bookType: 'xlsx' }), X, {
    allowRepair: true,
  });
  assert.equal(rows[0].parseErrors.length, 3);
  assert.deepEqual(
    rows[0].parseProblems.map((p) => p.address),
    ['F2', 'G2', 'H2'],
  );
  const e = excel(rows),
    snapshot = JSON.stringify(e);
  assert.equal(partialFinalData([e], [], '김코디', '2026-11').blocked.length, 1);
  const result = partialFinalData([journal('hwp'), e], [], '김코디', '2026-11');
  assert.equal(result.blocked.length, 0);
  assert.equal(result.rows[0].values[5], '20261101');
  assert.equal(result.rows[0].values[6], '1300');
  assert.deepEqual(result.rows[0].parseProblems, []);
  assert.equal(result.rows[0].location.row, 2);
  assert.equal(JSON.stringify(e), snapshot);
  assert.equal(
    reviewDetailFields({ person: '김코디', correction: result.corrections[0] }).heading,
    '김코디(11월)',
  );
  const bad = journal('hwp');
  bad.error = '본문 분석 실패';
  assert.equal(partialFinalData([bad, e], [], '김코디', '2026-11').blocked.length, 1);
});

test('theme preference survives reopening, follows system until chosen and tolerates unavailable storage', () => {
  const code = readFileSync(new URL('../theme.js', import.meta.url), 'utf8');
  const mount = (saved, dark = false, fail = false) => {
    const events = {},
      system = {
        matches: dark,
        addEventListener: (name, fn) => {
          events.system = fn;
        },
      },
      root = { dataset: {} },
      button = {
        setAttribute: (name, value) => {
          button[name] = value;
        },
        addEventListener: (name, fn) => {
          events.click = fn;
        },
      };
    const storage = {
      value: saved,
      getItem() {
        if (fail) throw Error('disabled');
        return this.value;
      },
      setItem(k, v) {
        if (fail) throw Error('disabled');
        this.value = v;
      },
    };
    const document = {
      documentElement: root,
      getElementById: () => button,
      addEventListener: (name, fn) => {
        events.ready = fn;
      },
    };
    const window = {
      matchMedia: () => system,
      addEventListener: (name, fn) => {
        events[name] = fn;
      },
    };
    const context = { document, window, localStorage: storage };
    vm.createContext(context);
    vm.runInContext(code, context);
    events.ready();
    return { events, system, root, button, storage };
  };
  const first = mount(null, true);
  assert.equal(first.root.dataset.theme, 'dark');
  first.system.matches = false;
  first.events.system();
  assert.equal(first.root.dataset.theme, 'light');
  first.events.click();
  assert.equal(first.storage.value, 'dark');
  first.events.system();
  assert.equal(first.root.dataset.theme, 'dark');
  const reopened = mount(first.storage.value, false);
  assert.equal(reopened.root.dataset.theme, 'dark');
  assert.equal(reopened.button['aria-label'], '라이트 모드로 전환');
  const blocked = mount(null, false, true);
  assert.doesNotThrow(() => blocked.events.click());
  assert.equal(blocked.root.dataset.theme, 'dark');
  reopened.events.storage({ key: 'activity-log-theme', newValue: 'light' });
  assert.equal(reopened.root.dataset.theme, 'light');
});

test('correction descriptions distinguish whitespace, invisible characters, formatting and actual value changes', () => {
  const describe = (field, from, to) => correctionDescription({ field, from, to });
  assert.match(describe('시작시간', '1520 ', '1520'), /앞뒤 공백 제거.*1520_/);
  assert.match(describe('이름', ' 장멘토', '장멘토'), /앞뒤 공백 제거.*_장멘토/);
  assert.match(describe('활동내용', '멘토링활동', '멘토링 활동'), /띄어쓰기 정리.*멘토링_활동/);
  assert.match(describe('이름', '장멘토\u200b', '장멘토'), /보이지 않는 문자 제거.*숨은 문자/);
  assert.match(describe('시작시간', '15:20', '1520'), /시간 표기 통일/);
  assert.match(describe('활동일자', '2026-11-17', '20261117'), /날짜 형식 통일/);
  assert.match(describe('시작시간', '1520', '1420'), /값 수정/);
  assert.match(describe('시작시간', ' 1520', '1420'), /값 수정 및 앞뒤 공백 제거/);
});

test('review file headings use readable HWP, PDF and Excel labels, separate from explanations', () => {
  for (const extension of ['hwp', 'hwpx', 'pdf', 'xls', 'xlsx']) {
    const file = `곽테스트(11월).${extension}`,
      item = detailIssue({ person: '곽테스트', text: `${file}: 빈 작성 칸을 삭제해주세요.` });
    assert.equal(item.text, '빈 작성 칸을 삭제해주세요.');
    assert.equal(item.file, file);
    assert(!item.title.includes('.' + extension));
    assert.match(
      item.title,
      extension.startsWith('hwp') ? /한글파일/ : extension === 'pdf' ? /PDF파일/ : /엑셀파일/,
    );
  }
  assert.equal(detailIssue({ person: '테스트', text: '미제출입니다.' }).title, '');
  assert.equal(displayFileName('활동 명칭 표준'), '활동 명칭 표준');
});
test('blank journal row is located by preceding activity date instead of HWP logical row number', async () => {
  const { emptyWritingBoxes } = await import('../core.mjs');
  const cells = [
    { row: 0, col: 0, text: '활동일시' },
    { row: 0, col: 1, text: '활동내용' },
    { row: 3, col: 0, text: '2026.11.02' },
    { row: 3, col: 1, text: '내용' },
    { row: 4, col: 0, text: '2026.11.28' },
    { row: 4, col: 1, text: '내용' },
    { row: 5, col: 0, text: '' },
    { row: 5, col: 1, text: '' },
  ];
  assert.deepEqual(emptyWritingBoxes([{ cells }]), ['11월 28일 활동 다음에 있는 빈 작성 행:']);
});

const paidRow = (person, month, day, activity = '멘토링 활동') => {
  const date = `${month}-${String(day).padStart(2, '0')}`,
    values = [
      person,
      '000123',
      'id',
      '0303',
      activity,
      date.replaceAll('-', ''),
      '1400',
      '0100',
      'S',
      '소속',
    ];
  return {
    person,
    date,
    start: '14:00',
    end: '15:00',
    activity,
    values,
    cells: values.map((v) => ({ v, t: 's' })),
  };
};
const paidExcel = (person, records, month = +records[0].date.slice(5, 7)) => ({
  file: { name: `${person}(${month}월).xlsx` },
  info: { person, kind: 'excel', issues: [], month },
  records,
});
const monthJournal = (person, month, records, extension = 'hwp') => ({
  file: { name: `${person}(${+month.slice(5)}월).${extension}` },
  info: { person, kind: 'journal', extension, issues: [], month: +month.slice(5) },
  records: records.map((r) => ({ date: r.date, start: r.start, end: r.end, content: '' })),
  text: `작성일 ${month}-28`,
});

test('mentor monthly maximum is eight: October five plus November eight or nine both pay thirteen', () => {
  for (const count of [8, 9]) {
    const old = Array.from({ length: 5 }, (_, i) => paidRow('멘토', '2026-10', i + 1)),
      current = Array.from({ length: count }, (_, i) => paidRow('멘토', '2026-11', i + 1)),
      files = [
        monthJournal('멘토', '2026-10', old),
        monthJournal('멘토', '2026-11', current),
        paidExcel('멘토', old),
        paidExcel('멘토', current),
      ],
      approved = new Set([carryoverKey('멘토', '2026-10')]);
    const before = JSON.stringify(files),
      result = finalData(files, ['멘토'], '코디', '2026-11', new Set(), approved),
      fee = result.fees[0];
    assert.equal(fee.amount, 182000);
    assert.deepEqual(
      fee.months.map((m) => m.mentoring.accepted),
      [5, 8],
    );
    assert.equal(result.rows.length, 5 + count);
    assert.equal(fee.limits.length, count === 9 ? 1 : 0);
    assert.equal(JSON.stringify(files), before);
    const partial = partialFinalData(files, ['멘토'], '코디', '2026-11', new Set(), approved);
    assert.equal(partial.blocked.length, 0);
    assert.deepEqual(partial.rows, result.rows);
    assert.equal(partial.fees[0].amount, 182000);
  }
});
test('coordinator has independent monthly mentoring eight and coordinator four buckets', () => {
  const mentor = Array.from({ length: 9 }, (_, i) => paidRow('코디', '2026-11', i + 1)),
    coord = Array.from({ length: 5 }, (_, i) => paidRow('코디', '2026-11', i + 12, '코디활동'));
  const result = finalData([paidExcel('코디', [...mentor, ...coord])], [], '코디', '2026-11');
  assert.equal(result.fees[0].amount, 168000);
  assert.equal(result.rows.length, 14);
  assert.equal(result.fees[0].limits.length, 2);
  assert.deepEqual(
    [result.fees[0].months[0].mentoring.accepted, result.fees[0].months[0].coordinator.accepted],
    [8, 4],
  );
});
test('approved special activities can exceed the monthly cap with a warning', () => {
  const rows = Array.from({ length: 9 }, (_, i) => paidRow('멘토', '2026-11', i + 1, '체험 활동')),
    approved = new Set(
      rows.map((r) => JSON.stringify([r.person, r.date, r.start, r.end, r.activity, r.values])),
    );
  const result = finalData([paidExcel('멘토', rows)], ['멘토'], '코디', '2026-11', approved);
  assert.equal(result.fees[0].amount, 126000);
  assert.equal(result.fees[0].months[0].special.accepted, 9);
  assert.equal(result.fees[0].confirmations.filter((c) => c.approved).length, 9);
  assert.equal(result.fees[0].limits.length, 1);
});
test('unconfirmed carryover is excluded without hiding current month; confirmation is person scoped and revocable', () => {
  const old = [paidRow('멘토', '2026-10', 1)],
    current = [paidRow('멘토', '2026-11', 1)],
    files = [
      monthJournal('멘토', '2026-10', old),
      monthJournal('멘토', '2026-11', current),
      paidExcel('멘토', old),
      paidExcel('멘토', current),
    ];
  const pending = partialFinalData(files, ['멘토'], '코디', '2026-11');
  assert.equal(pending.rows.length, 1);
  assert.equal(pending.fees[0].amount, 14000);
  assert.equal(pending.pendingCarryovers.length, 1);
  assert.equal(carryoverCandidates(files, '2026-11')[0].excelCount, 1);
  const wrong = new Set([carryoverKey('다른멘토', '2026-10')]);
  assert.equal(finalData(files, ['멘토'], '코디', '2026-11', new Set(), wrong).rows.length, 1);
  const accepted = new Set([carryoverKey('멘토', '2026-10')]);
  assert.equal(finalData(files, ['멘토'], '코디', '2026-11', new Set(), accepted).rows.length, 2);
  accepted.clear();
  assert.equal(finalData(files, ['멘토'], '코디', '2026-11', new Set(), accepted).rows.length, 1);
  const report = review(files, ['멘토'], '2026-11', new Set([carryoverKey('멘토', '2026-10')]));
  assert(!report.issues.some((i) => i.category === '중복 제출' || i.text.includes('다른 연도·월')));
});
test('approved carryover still needs the matching monthly journal; future dates remain blocked', () => {
  const old = paidRow('멘토', '2026-10', 1),
    accepted = new Set([carryoverKey('멘토', '2026-10')]);
  assert.throws(
    () => finalData([paidExcel('멘토', [old])], ['멘토'], '코디', '2026-11', new Set(), accepted),
    /대상 월/,
  );
  const future = paidRow('멘토', '2026-12', 1);
  assert.throws(
    () => finalData([paidExcel('멘토', [future])], ['멘토'], '코디', '2026-11'),
    /대상 월/,
  );
});
test('journals and PDF downloads are selected by actual year/month, including year rollover', () => {
  const old = paidRow('멘토', '2025-12', 1),
    current = paidRow('멘토', '2026-01', 1),
    h = monthJournal('멘토', '2025-12', [old]),
    pdf = monthJournal('멘토', '2025-12', [old], 'pdf'),
    now = monthJournal('멘토', '2026-01', [current]),
    files = [h, pdf, now];
  assert.equal(monthlyJournals(files, '2026-01').length, 2);
  const accepted = new Set([carryoverKey('멘토', '2025-12')]);
  assert.deepEqual(journalDownloadFiles(files, ['멘토'], '2026-01', '2026-01', accepted), [now]);
  assert.deepEqual(journalDownloadFiles(files, ['멘토'], '2026-01', '2025-12', accepted), [pdf]);
  assert.equal(journalDownloadFiles(files, ['멘토'], '2026-01', '2025-12').length, 0);
  assert.throws(
    () => journalDownloadFiles([...files, { ...pdf }], ['멘토'], '2026-01', '2025-12', accepted),
    /최종 일지/,
  );
  const output = finalData(
    [...files, paidExcel('멘토', [old]), paidExcel('멘토', [current])],
    ['멘토'],
    '코디',
    '2026-01',
    new Set(),
    accepted,
  );
  assert.equal(output.fees[0].amount, 28000);
});

test('coordinator carryover resets both limits per actual month and pending-only submission stays empty', () => {
  const old = [
      ...Array.from({ length: 9 }, (_, i) => paidRow('코디', '2026-10', i + 1)),
      ...Array.from({ length: 5 }, (_, i) =>
        paidRow('코디', '2026-10', i + 12, '멘토링 활동(코디)'),
      ),
    ],
    now = old.map((r) => paidRow('코디', '2026-11', +r.date.slice(8), r.activity)),
    files = [
      monthJournal('코디', '2026-10', old),
      monthJournal('코디', '2026-11', now),
      paidExcel('코디', old),
      paidExcel('코디', now),
    ],
    accepted = new Set([carryoverKey('코디', '2026-10')]);
  const result = partialFinalData(files, [], '코디', '2026-11', new Set(), accepted);
  assert.equal(result.fees[0].amount, 336000);
  assert.deepEqual(
    result.fees[0].months.map((m) => [m.mentoring.accepted, m.coordinator.accepted]),
    [
      [8, 4],
      [8, 4],
    ],
  );
  assert.equal(result.rows.length, 28);
  const pending = partialFinalData(
    [monthJournal('코디', '2026-10', old), paidExcel('코디', old)],
    [],
    '코디',
    '2026-11',
  );
  assert.equal(pending.rows.length, 0);
  assert.equal(pending.fees.length, 0);
  assert.equal(pending.pendingCarryovers.length, 1);
  assert.equal(pending.blocked.length, 0);
});

test('cafe post counts distinct people, coordinator first, Korean order and leaves remarks empty', () => {
  const text = cafePostText(['홍길동', '나멘토', '가멘토', '홍길동', '최코디'], '최코디', [
    '홍길동',
    '나멘토',
    '없는이름',
    '홍길동',
  ]);
  assert.equal(
    text,
    '담당 멘토(4명)\n최코디(코디), 가멘토, 나멘토, 홍길동\n\n활동 멘토(2명)\n나멘토, 홍길동\n\n미활동 멘토(2명)\n최코디(코디), 가멘토\n\n2회 미만 활동 멘토(0명)\n\n특이사항\n-',
  );
  assert.equal(
    cafePostText([], ' 코디 ', ['코디']),
    '담당 멘토(1명)\n코디(코디)\n\n활동 멘토(1명)\n코디(코디)\n\n미활동 멘토(0명)\n\n2회 미만 활동 멘토(0명)\n\n특이사항\n-',
  );
});

test('cafe activity counts the selected month, includes readable journal-only activity and excludes carryover-only people', () => {
  const old = monthJournal('이월만', '2026-10', [paidRow('이월만', '2026-10', 1)]),
    current = monthJournal('현재', '2026-11', [paidRow('현재', '2026-11', 1)]),
    broken = {
      ...monthJournal('오류', '2026-11', [paidRow('오류', '2026-11', 1)]),
      error: '분석 실패',
    };
  const names = activeMentorNames(
    [old, current, broken],
    [paidRow('이월만', '2026-10', 1), paidRow('엑셀', '2026-11', 1, '체험 활동')],
    '2026-11',
  );
  assert.deepEqual(names.sort(), ['엑셀', '현재'].sort());
  const post = cafePostText(['이월만', '현재', '오류', '엑셀'], '코디', names);
  assert(post.includes('활동 멘토(2명)'));
  assert(post.includes('미활동 멘토(3명)'));
});

test('coordinator without current-month journal is inactive even with Excel activity', () => {
  const r = paidRow('코디', '2026-11', 1, '멘토링 활동(코디)'),
    old = monthJournal('코디', '2026-10', [paidRow('코디', '2026-10', 1)]),
    current = monthJournal('코디', '2026-11', [r]);
  assert(!activeMentorNames([], [r], '2026-11', '코디').includes('코디'));
  assert(!activeMentorNames([old], [r], '2026-11', '코디').includes('코디'));
  assert(activeMentorNames([current], [r], '2026-11', '코디').includes('코디'));
  assert(
    !activeMentorNames([{ ...current, error: '분석 실패' }], [r], '2026-11', '코디').includes(
      '코디',
    ),
  );
  assert(
    activeMentorNames([], [paidRow('멘토', '2026-11', 1)], '2026-11', '코디').includes('멘토'),
  );
  const post = cafePostText(['멘토'], '코디', activeMentorNames([], [r], '2026-11', '코디'));
  assert(post.includes('활동 멘토(0명)'));
  assert(post.includes('미활동 멘토(2명)\n코디(코디), 멘토'));
});

test('special activities add beyond mentor and coordinator caps, are reversible and month scoped', () => {
  for (const [person, own] of [
    ['멘토', '코디'],
    ['코디', '코디'],
  ]) {
    const normal = Array.from({ length: 9 }, (_, i) => paidRow(person, '2026-11', i + 1));
    const coord =
      person === own
        ? Array.from({ length: 5 }, (_, i) => paidRow(person, '2026-11', i + 10, '코디활동'))
        : [];
    const special = paidRow(person, '2026-11', 20, '특별 체험 활동'),
      key = JSON.stringify([
        special.person,
        special.date,
        special.start,
        special.end,
        special.activity,
        special.values,
      ]);
    const files = [paidExcel(person, [...normal, ...coord, special])],
      before = JSON.stringify(files),
      base = person === own ? 168000 : 112000;
    const pending = finalData(files, [person], own, '2026-11');
    assert.equal(pending.fees[0].amount, base);
    const approved = new Set([key]),
      result = finalData(files, [person], own, '2026-11', approved);
    assert.equal(result.fees[0].amount, base + 14000);
    assert.equal(result.fees[0].months[0].special.accepted, 1);
    assert(result.warnings.some((w) => w.text.includes('기본 한도')));
    assert.equal(JSON.stringify(files), before);
    approved.clear();
    assert.equal(finalData(files, [person], own, '2026-11', approved).fees[0].amount, base);
  }
  const old = Array.from({ length: 8 }, (_, i) => paidRow('멘토', '2026-10', i + 1)),
    special = paidRow('멘토', '2026-10', 20, '특별활동'),
    current = [paidRow('멘토', '2026-11', 1)],
    files = [
      monthJournal('멘토', '2026-10', [...old, special]),
      monthJournal('멘토', '2026-11', current),
      paidExcel('멘토', [...old, special]),
      paidExcel('멘토', current),
    ],
    approved = new Set([
      JSON.stringify([
        special.person,
        special.date,
        special.start,
        special.end,
        special.activity,
        special.values,
      ]),
    ]);
  const result = finalData(
    files,
    ['멘토'],
    '코디',
    '2026-11',
    approved,
    new Set([carryoverKey('멘토', '2026-10')]),
  );
  assert.deepEqual(
    result.fees[0].months.map((m) => m.amount),
    [126000, 14000],
  );
  assert.equal(result.fees[0].amount, 140000);
  assert.equal(result.warnings.filter((w) => w.category === '활동비 한도 초과').length, 1);
});

test('OCR is lazy and matching entries pass both upload and submission checks', async () => {
  const { needsPdfOcr } = await import('../pdf-ocr.mjs');
  assert.equal(needsPdfOcr([]), true);
  for (const label of ['1', '- 2 -', 'Page 1 of 10', '1 / 2', '제 3 쪽', '1페이지', '\u200b']) {
    assert.equal(needsPdfOcr([...label].map((str) => ({ str }))), true, label);
  }
  for (const str of ['작성일', '2026', '10/17/2026', '2026년 11월 1일'])
    assert.equal(needsPdfOcr([{ str }]), false);
  assert.equal(needsPdfOcr([{ str: '  ' }]), true);
  assert.equal(needsPdfOcr([{ str: '2026.10.01' }]), false);
  const r = paidRow('멘토', '2026-11', 1),
    j = monthJournal('멘토', '2026-11', [r], 'pdf');
  j.ocrUsed = true;
  const report = review([j, paidExcel('멘토', [r])], ['멘토'], '2026-11');
  assert.deepEqual(report.issues, []);
  assert(report.status[0].journal);
  const { fileReadingStatus } = await import('../core.mjs');
  assert.equal(fileReadingStatus(j).label, '읽기 완료');
  assert.equal(fileReadingStatus(j).statusText, '읽기 완료');
});

test('OCR date-column geometry rejects unstructured images and retains the first table column', async () => {
  const { pdfDateColumn, normalizeOcrTimes } = await import('../pdf-ocr.mjs');
  const width = 400,
    height = 500,
    data = new Uint8ClampedArray(width * height * 4).fill(255);
  assert.equal(pdfDateColumn({ data, width, height }), null);
  for (const x of [20, 100, 200])
    for (let y = 50; y < 450; y++) {
      const p = (y * width + x) * 4;
      data[p] = data[p + 1] = data[p + 2] = 0;
    }
  assert.deepEqual(pdfDateColumn({ data, width, height }), { left: 25, top: 0, width: 70, height });
  assert.equal(normalizeOcrTimes('2026.10.26. (19-00 ~\n20 - 00)'), '2026.10.26. (19:00 ~ 20:00)');
  assert.equal(normalizeOcrTimes('2026.10.26. 20-00'), '2026.10.26. 20-00');
  assert.equal(normalizeOcrTimes('10.26 ~ 11.26'), '10.26 ~ 11.26');
});

test('OCR-derived journal does not silently overwrite Excel date, time or name', () => {
  const j = journal('pdf', '13:00', '14:00');
  j.ocrUsed = true;
  const e = excel([record('김코디', '15:00', '16:00')]);
  const report = review([j, e], ['김코디'], '2026-11');
  assert(
    !report.corrections.some((c) => ['시작시간', '활동시간', '이름', '활동일자'].includes(c.field)),
  );
  assert(!report.issues.some((i) => i.category === '문자 인식 확인 필요'));
  assert(report.issues.some((i) => i.text.includes('시간 불일치')));
});

test('ambiguous twelve-hour discrepancy requires review instead of changing afternoon to early morning', async () => {
  const { parseJournalText } = await import('../core.mjs');
  const r = paidRow('멘토', '2026-10', 2);
  r.start = '15:00';
  r.end = '16:00';
  r.values[6] = '1500';
  const e = paidExcel('멘토', [r]),
    j = monthJournal('멘토', '2026-10', []);
  j.records = parseJournalText('2026.10.02 (3:00~4:00)');
  const result = finalData([j, e], ['멘토'], '코디', '2026-10');
  assert.equal(result.rows[0].start, '15:00');
  assert(!result.corrections.some((c) => c.field === '시작시간'));
  assert(result.warnings.some((w) => w.text.includes('오전·오후')));
  assert.equal(
    review([j, e], ['멘토'], '2026-10').issues.filter(
      (i) => i.category === '활동 확인 필요' && i.text.startsWith('2026-10-02'),
    ).length,
    1,
  );
  j.records = parseJournalText('2026.10.02 (오전 3:00~4:00)');
  const explicit = finalData([j, e], ['멘토'], '코디', '2026-10');
  assert.equal(explicit.rows[0].start, '03:00');
  assert(explicit.corrections.some((c) => c.field === '시작시간'));
  r.start = '05:00';
  r.end = '06:00';
  r.values[6] = '0500';
  j.records = parseJournalText('2026.10.02 (17:00~18:00)');
  const clear = finalData([j, e], ['멘토'], '코디', '2026-10');
  assert.equal(clear.rows[0].start, '17:00');
});

test('recovered journal notation remains dated and actionable in the review result', async () => {
  const { parseJournalText, journalNotationIssues, reviewDetailFields } =
    await import('../core.mjs');
  const text = '2026.10.12.\n멘티 자택\n20:00~21;00\n2026.10 26. (20:00~21:00)';
  const records = parseJournalText(text),
    notes = journalNotationIssues(text, records);
  assert.equal(notes.length, 2);
  assert.equal(notes[0].date, '2026-10-12');
  assert(notes[0].text.includes('세미콜론'));
  assert.equal(notes[0].notation.to, '2026.10.12\n(20:00~21:00)\n멘티 자택');
  assert.equal(notes[1].notation.to, '2026.10.26\n(20:00~21:00)');
  const j = monthJournal('멘토', '2026-10', []);
  j.records = records;
  j.text = text;
  const r = review([j], ['멘토'], '2026-10');
  assert.equal(r.issues.filter((i) => i.category === '일지 표기 확인').length, 2);
  const fields = new Map(
    reviewDetailFields(
      r.issues.find((i) => i.category === '일지 표기 확인'),
      '2026-10',
    ).fields,
  );
  assert.equal(fields.get('날짜'), '2026년 10월 12일');
  assert(fields.get('현재 표기').includes('21;00'));
  assert(fields.get('수정 양식').includes('21:00'));
  assert.equal(
    journalNotationIssues('2026.10.12 (20:00~21:00)', parseJournalText('2026.10.12 (20:00~21:00)'))
      .length,
    0,
  );
});

test('short year and compact times show the actual canonical notation rather than an unrelated sample', async () => {
  const { parseJournalText, journalNotationIssues } = await import('../core.mjs');
  const text = '26.3.14 (19-20)\n2026.3.31 담당자: 예시';
  const notes = journalNotationIssues(text, parseJournalText(text));
  assert.equal(notes.length, 1);
  assert(notes[0].text.includes('네 자리'));
  assert(notes[0].text.includes('시작·종료'));
  assert.equal(notes[0].notation.to, '2026.03.14\n(19:00~20:00)');
});

test('recoverable journal syntax still repairs exported Excel cells and preserves original bytes and records', async () => {
  const { parseJournalText } = await import('../core.mjs');
  const r = paidRow('멘토', '2026-10', 12);
  r.start = '19:00';
  r.end = '20:00';
  r.values[6] = '1900';
  const e = paidExcel('멘토', [r]),
    j = monthJournal('멘토', '2026-10', []);
  j.text = '2026.10.12 멘티 자택 20:00~21;00';
  j.records = parseJournalText(j.text);
  const before = JSON.stringify([j, e]);
  const result = finalData([j, e], ['멘토'], '코디', '2026-10');
  assert.equal(result.rows[0].values[6], '2000');
  assert.equal(result.rows[0].values[7], '0100');
  assert(result.corrections.some((c) => c.field === '시작시간' && c.to === '2000'));
  assert.equal(JSON.stringify([j, e]), before);
  assert(review([j, e], ['멘토'], '2026-10').issues.some((i) => i.category === '일지 표기 확인'));
});

test('missing activity years use only an unambiguous signature context and remain visible for correction', async () => {
  const { parseJournalText, journalNotationIssues } = await import('../core.mjs');
  const text = '9월 6일\n18:20~19:20\n2026.09.30 담당자: 예시';
  const r = parseJournalText(text);
  assert.equal(r[0].date, '2026-09-06');
  assert.equal(journalNotationIssues(text, r)[0].notation.to, '2026.09.06\n(18:20~19:20)');
  assert.equal(
    parseJournalText('12월 31일\n18:00~19:00\n2027.01.07 담당자: 예시')[0].date,
    '2026-12-31',
  );
  assert.throws(() => parseJournalText('12월 31일\n18:00~19:00\n2027.01.08 담당자: 예시'), /연도/);
  assert.throws(() => parseJournalText('9월 6일\n18:20~19:20'), /연도/);
  assert.throws(
    () =>
      parseJournalText('9월 6일\n18:20~19:20\n2026.09.30 담당자: 예시\n2025.09.30 담당자: 예시'),
    /확정/,
  );
  const full = '2026년\n9월 6일\n18:20~19:20';
  assert.equal(parseJournalText(full)[0].date, '2026-09-06');
  assert.equal(journalNotationIssues(full, parseJournalText(full)).length, 0);
});

test('unconfirmed carryover cannot hide a filename/content month conflict or blank writing boxes', () => {
  const j = monthJournal('멘토', '2026-05', [paidRow('멘토', '2026-05', 6)]);
  j.file.name = '멘토(9월).hwp';
  j.info.month = 9;
  j.info.issues = ['파일명 9월 / 내용 5월: 월 확인 필요'];
  j.emptyBoxes = ['5월 6일 활동 다음에 있는 빈 작성 행:'];
  const result = review([j], ['멘토'], '2026-09');
  assert(
    result.issues.some((i) => i.category === '파일명 확인 필요' && i.text.includes('내용 5월')),
  );
  assert(result.issues.some((i) => i.category === '빈 작성 칸'));
  assert(result.issues.some((i) => i.category === '이월 제출 확인 필요'));
  assert.equal(finalData([j], ['멘토'], '코디', '2026-09').rows.length, 0);
  const e = paidExcel('멘토', [paidRow('멘토', '2026-02', 25)]);
  e.file.name = '멘토(10월).xls';
  e.info.month = 10;
  e.info.issues = ['파일명 10월 / 내용 2월: 월 확인 필요'];
  assert(
    review([e], ['멘토'], '2026-10').issues.some(
      (i) => i.category === '파일명 확인 필요' && i.text.includes('내용 2월'),
    ),
  );
});

test('multiple activity dates pasted into one date cell identify that actual writing box', async () => {
  const { journalTableIssues } = await import('../core.mjs');
  const cells = [
    { row: 0, col: 0, text: '일시' },
    { row: 0, col: 1, text: '활동사진' },
    { row: 0, col: 2, text: '활동내용' },
    { row: 0, col: 3, text: '느낀점' },
    { row: 1, col: 0, text: '2026.10.28 (18:00~20:00) 카페2026.10.21 (18:00~20:00) 카페' },
  ];
  const issues = journalTableIssues([{ cells }]);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].date, '2026-10-28');
  assert(issues[0].text.includes('2026-10-21'));
  assert(issues[0].notation.to.includes('중복 표기'));
  assert.equal(
    journalTableIssues([{ cells: [{ col: 0, row: 0, text: cells.map((c) => c.text).join(' ') }] }])
      .length,
    0,
  );
});

test('blank rows after an activity with no written year still identify the preceding month and day', async () => {
  const { emptyWritingBoxes } = await import('../core.mjs');
  const cells = [];
  for (let row = 0; row < 2; row++)
    for (let col = 0; col < 4; col++)
      cells.push({
        row,
        col,
        text: row === 0 ? (col === 0 ? '9월 6일 18:20~19:20' : '활동내용') : '',
        hasObject: false,
      });
  const issues = emptyWritingBoxes([{ cells }]);
  assert.equal(issues.length, 1);
  assert(issues[0].includes('9월 6일 활동 다음'));
});

test('mixed-month journal comparison does not treat the matching Excel as empty or compare unconfirmed carryover', () => {
  const old = paidRow('멘토', '2026-09', 17),
    current = [paidRow('멘토', '2026-10', 14), paidRow('멘토', '2026-10', 28)],
    j = monthJournal('멘토', '2026-10', [old, ...current]),
    e = paidExcel('멘토', current),
    prev = paidExcel('멘토', [old]);
  const r = review([j, prev, e], ['멘토'], '2026-10');
  assert(!r.issues.some((i) => i.text.includes('활동 기록이 없습니다')));
  assert(r.issues.some((i) => i.category === '이월 제출 확인 필요'));
  assert.equal(finalData([j, prev, e], ['멘토'], '코디', '2026-10').rows.length, 2);
  const confirmed = review(
    [j, prev, e],
    ['멘토'],
    '2026-10',
    new Set([carryoverKey('멘토', '2026-09')]),
  );
  assert(!confirmed.issues.some((i) => i.text.includes('활동 기록이 없습니다')));
  e.records[0].start = '13:00';
  e.records[0].end = '14:00';
  e.records[0].values[6] = '1300';
  e.records[0].cells[6].v = '1300';
  const corrected = review([j, prev, e], ['멘토'], '2026-10');
  assert(corrected.corrections.some((c) => c.field === '시작시간' && c.to === '1400'));
  assert(!corrected.issues.some((i) => i.text.includes('시간 불일치')));
  j.records[1].end = '16:00';
  const duration = finalData([j, prev, e], ['멘토'], '코디', '2026-10');
  assert(
    duration.corrections.some(
      (c) => c.field === '활동시간' && c.to === '0200' && c.sourceRow === 2,
    ),
  );
  assert.equal(duration.rows.length, 2);
  assert(!duration.warnings.some((i) => i.category === '자동 수정 확인'));
});

test('HWTX is an editable journal format with readable headings and PDF original pairing', async () => {
  const { ALLOWED } = await import('../core.mjs');
  assert(ALLOWED.includes('hwtx'));
  const t = journal('hwtx'),
    p = journal('pdf');
  assert.equal(selectJournal([t, p]).original, t);
  assert.equal(displayFileName('멘토(10월).hwtx'), '멘토(10월) 한글파일');
  assert.equal(
    detailIssue({ text: '멘토(10월).hwtx: 확인', person: '멘토' }).file,
    '멘토(10월).hwtx',
  );
});

test('wrong range colon and a three-digit year are recovered only with document-year evidence and remain reviewable', async () => {
  const { parseJournalText, journalNotationIssues } = await import('../core.mjs');
  const text = '2026.09.13 (10:00:12:00)\n026.09.20 (10:00~12:15)\n2026.09.30 담당자: 예시';
  const records = parseJournalText(text);
  assert.equal(records.length, 2);
  assert.equal(records[0].end, '12:00');
  assert.equal(records[1].date, '2026-09-20');
  const notes = journalNotationIssues(text, records);
  assert.equal(notes.length, 2);
  assert(notes[0].text.includes('시작·종료'));
  assert(notes[0].notation.to.includes('10:00~12:00'));
  assert(notes[1].text.includes('3자리'));
  assert(notes[1].notation.to.startsWith('2026.09.20'));
  assert.throws(() => parseJournalText('026.09.20 (10:00~12:15)'), /확정/);
  assert.throws(() => parseJournalText('2026.09.13 (10:00:12)'));
});

test('missing end time has a precise date and repair guidance without inventing an end time', async () => {
  const { parseJournalText, reviewDetailFields } = await import('../core.mjs');
  const text = '2026.09.02 (19:00~20:00)\n2026.09.19 (09:50~\n대구 이월드';
  let error;
  try {
    parseJournalText(text);
  } catch (e) {
    error = e;
  }
  assert(error);
  assert(error.message.includes('종료 시간이 비어'));
  assert.equal(error.problem.date, '2026-09-19');
  assert(error.problem.current.includes('09:50'));
  const j = monthJournal('멘토', '2026-09', [], 'pdf');
  j.text = text;
  j.error = error.message;
  j.problem = error.problem;
  const issue = review([j], ['멘토'], '2026-09').issues.find((i) => i.category === '분석 오류');
  const fields = new Map(reviewDetailFields(issue, '2026-09').fields);
  assert.equal(fields.get('날짜'), '2026년 09월 19일');
  assert(fields.get('현재 표기').includes('09:50'));
  assert(fields.get('수정 방법').includes('실제 종료'));
  assert(!JSON.stringify([...fields]).includes('2026.11.30'));
});

test('an empty Excel time identifies the activity date and missing field without manufacturing a duration', async () => {
  const { reviewDetailFields } = await import('../core.mjs');
  const r = paidRow('멘토', '2026-09', 19);
  r.start = '09:50';
  r.end = '';
  r.values[6] = '0950';
  r.values[7] = '';
  r.parseErrors = ['4행: 활동 시간 값이 비어 있습니다.'];
  const e = paidExcel('멘토', [r]),
    before = JSON.stringify(e),
    issue = review([e], ['멘토'], '2026-09').issues.find((i) => i.category === '분석 오류'),
    fields = new Map(reviewDetailFields(issue, '2026-09').fields);
  assert.equal(fields.get('날짜'), '2026년 09월 19일');
  assert(fields.get('현재 표기').includes('활동 시간: 비어 있음'));
  assert(fields.get('수정 방법').includes('실제 시작·종료'));
  assert.equal(JSON.stringify(e), before);
});

test('an empty required field asks for writing while an unused whole activity row asks for deletion', async () => {
  const { reviewDetailFields } = await import('../core.mjs');
  const j = monthJournal('멘토', '2026-10', [paidRow('멘토', '2026-10', 22)]);
  j.emptyBoxes = ['10월 22일 활동의 느낀점 빈 작성 칸:', '10월 22일 활동 다음에 있는 빈 작성 행:'];
  const issues = review([j], ['멘토'], '2026-10').issues.filter((i) => i.category === '빈 작성 칸');
  assert(issues[0].text.includes('내용을 작성'));
  assert(!issues[0].text.includes('삭제'));
  const fields = new Map(reviewDetailFields(issues[0], '2026-10').fields);
  assert(fields.get('수정 양식').includes('작성'));
  assert(!fields.get('수정 양식').includes('삭제'));
  assert(issues[1].text.includes('삭제'));
});

test('wrapped PDF ending minutes are reconstructed only inside a complete parenthesized interval', () => {
  const rows = parseJournalText(
    '2026.09.23.\n(20:20~22:0\n0)\n멘티집\n2026.09.24.\n(09:00~10:3\n0)',
  );
  assert.deepEqual(
    rows.map((r) => [r.date, r.start, r.end]),
    [
      ['2026-09-23', '20:20', '22:00'],
      ['2026-09-24', '09:00', '10:30'],
    ],
  );
  assert.throws(() => parseJournalText('2026.09.23. (20:20~22:0)\n0'), /빠진 값/);
});
function exampleWorkbook(rows, bookType = 'xlsx', headers = HEADERS, extraSheet = false) {
  const context = { console, TextDecoder, TextEncoder, Uint8Array, ArrayBuffer };
  vm.runInNewContext(
    readFileSync(new URL('../vendor/xlsx.full.min.js', import.meta.url), 'utf8'),
    context,
  );
  const X = context.XLSX,
    wb = X.utils.book_new();
  X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet([headers, ...rows]), '봉사자 실적 정보 양식');
  if (extraSheet)
    X.utils.book_append_sheet(
      wb,
      X.utils.aoa_to_sheet(extraSheet === 'data' ? [headers, ...rows] : []),
      '안내',
    );
  return { bytes: X.write(wb, { type: 'array', bookType }), X };
}
test('XLS와 XLSX에서 세 칸 모두 빈 행만 삭제하며 원래 시트와 행 번호를 기록한다', () => {
  const who = '김코디',
    month = '2026-11',
    valid = (day) => paidRow(who, month, day).values;
  const empty = valid(5);
  empty.splice(5, 3, '  ', null, '\t');
  for (const type of ['xls', 'xlsx']) {
    const { bytes, X } = exampleWorkbook(
      [valid(1), [], ['※ 안내'], valid(2), [who], empty, valid(3)],
      type,
    );
    const parsed = readExcelJournal(bytes, X, { allowRepair: true });
    assert.deepEqual(
      parsed.records.map((r) => r.location.row),
      [2, 5, 8],
    );
    assert.equal(excelRecords(bytes, X).length, 3);
    assert.deepEqual(
      parsed.removedRows.map((r) => r.row),
      [6, 7],
    );
    const book = { ...excel(parsed.records), ...parsed, file: { name: who + '(11월).' + type } };
    const diary = monthJournal(
      who,
      month,
      [1, 2, 3].map((day) => paidRow(who, month, day)),
    );
    const result = review([diary, book], [who], month);
    assert.deepEqual(result.issues, []);
    assert.equal(result.corrections.length, 2);
    const item = result.corrections[0];
    const view = reviewDetailFields({ person: who, correction: item }, month);
    assert.equal(view.heading, '김코디(11월)');
    assert.match(view.entryTitle, /^6행 · 빈 활동 행 삭제$/);
    assert.match(JSON.stringify(view.fields), /F6.*G6.*H6.*활동일자·시작시간·활동시간/);
    const output = partialFinalData([diary, book], [], who, month);
    assert.deepEqual(output.corrections, result.corrections);
    assert.deepEqual(
      output.rows.map((r) => r.date),
      ['2026-11-01', '2026-11-02', '2026-11-03'],
    );
    assert.deepEqual(output.blocked, []);
    assert.equal(output.fees[0].amount, 42000);
    assert.deepEqual(
      [...xlsxBodyXML(output.rows).matchAll(/<row r="(\d+)"/g)].map((m) => m[1]),
      ['2', '3', '4'],
    );
  }
});
test('한두 칸만 비면 원래 위치로 안내하며 숫자 0과 잘못된 입력도 삭제하지 않는다', () => {
  const data = [
    ['20261101', null, ''],
    [null, '1400', null],
    [null, null, '0100'],
    [null, 0, null],
    ['오타', '', ''],
    ['20261102', '1400', ''],
  ];
  const { bytes, X } = exampleWorkbook(
    data.map(([d, s, h]) => ['김코디', '', '', '', '멘토링 활동', d, s, h, '', '소속']),
  );
  const parsed = readExcelJournal(bytes, X, { allowRepair: true });
  assert.equal(parsed.records.length, data.length);
  assert.equal(parsed.removedRows.length, 0);
  assert.deepEqual(
    parsed.records[0].parseProblems.map((p) => p.address),
    ['G2', 'H2'],
  );
  const result = review([excel(parsed.records)], ['김코디'], '2026-11');
  const problem = result.issues.find((i) => i.recordProblems);
  const view = reviewDetailFields(problem, '2026-11');
  assert.equal(view.heading, '김코디(11월) 엑셀파일');
  assert.match(view.entryTitle, /봉사자 실적 정보 양식 · 2행/);
  assert.match(JSON.stringify(view.fields), /G2.*H2/);
  assert.doesNotMatch(JSON.stringify(view.fields), /여분 행.*삭제/);
  const other = reviewDetailFields({ ...problem, file: '김코디(10월).xls' }, '2026-11');
  assert.notEqual(other.heading, view.heading);
  const fixed = finalData([journal('hwp'), excel([parsed.records[0]])], [], '김코디', '2026-11');
  assert.deepEqual(fixed.rows[0].values.slice(5, 8), ['20261101', '1300', '0100']);
});
test('활동이 모두 비어도 일지에서 회차를 만들어내지 않고 다른 멘토의 실적은 유지한다', () => {
  const { bytes, X } = exampleWorkbook([
    ['김코디'],
    ['김코디', '', '', '', '멘토링 활동', '', '\u200b', '　'],
  ]);
  const book = { ...excel([]), ...readExcelJournal(bytes, X, { allowRepair: true }) };
  assert.equal(book.records.length, 0);
  const diary = journal('hwp');
  const checked = review([diary, book], ['김코디'], '2026-11');
  assert.equal(checked.corrections.length, 2);
  assert(checked.issues.some((i) => i.text.includes('엑셀과 연결되지 않은 원본 활동')));
  const none = partialFinalData([diary, book], [], '김코디', '2026-11');
  assert.deepEqual(none.rows, []);
  assert.deepEqual(none.fees, []);
  assert.deepEqual(none.blocked, []);
  assert(!none.warnings.some((w) => w.text.includes('업로드되지 않아')));
  const mentor = paidExcel('가멘토', [paidRow('가멘토', '2026-11', 12)]);
  const out = partialFinalData([book, mentor], ['가멘토'], '김코디', '2026-11');
  assert.equal(out.rows.length, 1);
  assert.equal(out.fees[0].amount, 14000);
  assert.equal(out.fees[0].person, '가멘토');
  assert.deepEqual(out.blocked, []);
});
test('헤더로 열을 찾고 통합 실적을 나눠 읽어도 행 삭제는 한 번만 집계한다', () => {
  const order = [0, 5, 1, 2, 6, 3, 4, 9, 8, 7],
    move = (row) => order.map((i) => row[i]);
  const { bytes, X } = exampleWorkbook(
    [
      paidRow('김코디', '2026-11', 1).values,
      ['김코디'],
      paidRow('가멘토', '2026-11', 3).values,
    ].map(move),
    'xlsx',
    move(HEADERS),
  );
  const book = {
    ...excel([]),
    ...readExcelJournal(bytes, X),
    file: { name: '김코디(11월)_실적.xlsx' },
  };
  const result = review([book], ['가멘토', '김코디'], '2026-11');
  assert.equal(result.corrections.length, 1);
  assert.deepEqual(result.corrections[0].location.addresses, ['B3', 'E3', 'J3']);
  const out = finalData([book], ['가멘토'], '김코디', '2026-11');
  assert.equal(out.corrections.length, 1);
  assert.equal(out.rows.length, 2);
});
test('a future activity reports the exact file, actual date, selected month and worksheet cell', () => {
  const row = {
    ...record('김코디'),
    date: '2026-12-01',
    location: {
      sheet: '실적',
      row: 8,
      columns: ['A8', 'B8', 'C8', 'D8', 'E8', 'F8', 'G8', 'H8', 'I8', 'J8'],
    },
  };
  const issue = review([excel([row])], ['김코디'], '2026-11').issues.find((i) => i.rangeMismatch);
  assert(issue);
  const view = reviewDetailFields(issue, '2026-11');
  assert.equal(view.heading, '김코디(11월) 엑셀파일');
  assert.match(view.entryTitle, /8행/);
  assert.match(JSON.stringify(view.fields), /2026-11/);
  assert.match(JSON.stringify(view.fields), /F8: 2026-12-01/);
});

test('month mismatch explains which extra month is included and ignores an empty date', async () => {
  const { identifyFile } = await import('../core.mjs');
  const info = identifyFile('가멘토(10월).xls', ['가멘토'], ['2026-03-01', '2026-10-12', '']);
  assert.deepEqual(info.issues, ['10월 파일에 3월 내용 혼합. 수정 필요.']);
  assert.deepEqual(identifyFile('가멘토(10월).xls', ['가멘토'], ['2026-10-12', '']).issues, []);
});
test('unlabelled spacer columns are not required writing fields but real empty content stays detectable', async () => {
  const { emptyWritingBoxes } = await import('../core.mjs');
  const c = (row, col, text = '', colSpan = 1) => ({ row, col, text, colSpan });
  const cells = [
    c(0, 0, '일시'),
    c(0, 1, '활동사진'),
    c(0, 2, '활동내용', 2),
    c(0, 4, '느낀점', 2),
    c(0, 6),
    c(1, 0, '2026.10.06'),
    c(1, 1, '사진'),
    c(1, 2, '학습 내용', 2),
    c(1, 4, '느낀점 내용', 2),
    c(1, 6),
  ];
  assert.deepEqual(emptyWritingBoxes([{ cells }]), []);
  cells.find((c) => c.row === 1 && c.col === 4).text = '';
  const issues = emptyWritingBoxes([{ cells }]);
  assert.equal(issues.length, 1);
  assert.match(issues[0], /느낀점/);
});
test('two empty activity rows remain distinguishable and leftover example rows retain file/date/cell context', async () => {
  const { emptyWritingBoxes } = await import('../core.mjs');
  const cells = [];
  for (let row = 0; row < 3; row++)
    for (let col = 0; col < 4; col++)
      cells.push({ row, col, text: row === 0 ? (col === 0 ? '2026.09.10' : '활동 내용') : '' });
  const issues = emptyWritingBoxes([{ cells }]);
  assert.equal(issues.length, 2);
  assert.notEqual(issues[0], issues[1]);
  assert.match(issues[0], /1\/2/);
  const sample = {
    ...record('홍길동'),
    date: '2026-03-01',
    location: {
      sheet: '실적',
      row: 2,
      columns: ['A2', 'B2', 'C2', 'D2', 'E2', 'F2', 'G2', 'H2', 'I2', 'J2'],
    },
  };
  const e = excel([sample, record('김코디')]);
  const r = review([e], ['김코디'], '2026-11'),
    warning = r.issues.find((i) => i.category === '예시 행 확인 필요');
  assert(warning);
  assert.match(warning.text, /11월 파일에 3월 실적/);
  assert.equal(warning.location.row, 2);
  assert.equal(warning.date, '2026-03-01');
  assert.equal(e.records.length, 2);
});

test('월 혼합의 상세 위치는 업로드가 아닌 일지 검토에서 확인한다', async () => {
  const { fileReadingStatus, identifyFile } = await import('../core.mjs');
  const e = excel([
    { ...record('홍길동'), date: '2026-03-01', location: { sheet: '실적', row: 2 } },
    { ...record('김코디'), date: '2026-11-01' },
  ]);
  e.info = identifyFile(
    e.file.name,
    ['김코디'],
    e.records.map((r) => r.date),
  );
  const status = fileReadingStatus(e);
  assert.equal(status.label, '읽기 완료');
  const problem = review([e], ['김코디'], '2026-11').issues.find(
    (i) => i.category === '활동 월 확인 필요',
  );
  assert.match(problem.text, /11월 파일에 3월 실적/);
  assert.equal(problem.location.row, 2);
  assert.equal(problem.date, '2026-03-01');
  assert.match(problem.text, /홍길동/);
  assert.doesNotMatch(status.statusText, /2026-|행/);
});
test('upload shows file issues only and the review step retains content errors', async () => {
  const { fileReadingStatus } = await import('../core.mjs');
  const h = journal('hwp');
  h.text = '작성일 2026.10.31';
  h.emptyBoxes = ['11월 1일 활동 다음에 있는 빈 작성 행:'];
  const before = JSON.stringify(h),
    status = fileReadingStatus(h);
  assert.equal(status.label, '읽기 완료');
  assert.equal(status.statusText, '읽기 완료');
  const issues = review([h], ['김코디'], '2026-11').issues;
  assert(issues.some((i) => i.category === '빈 작성 칸'));
  assert(issues.some((i) => i.category === '작성일 확인 필요'));
  assert.equal(JSON.stringify(h), before);
  const row = {
    ...record('김코디'),
    parseErrors: ['시간 오류'],
    parseProblems: [
      {
        field: '활동시간',
        column: 7,
        address: 'H2',
        value: null,
        reason: '활동 시간 값이 비어 있습니다.',
      },
    ],
  };
  assert.equal(fileReadingStatus(excel([row])).label, '읽기 완료');
  assert(
    review([excel([row])], ['김코디'], '2026-11').issues.some((i) => i.category === '분석 오류'),
  );
  assert.equal(fileReadingStatus(excel([record('김코디')])).label, '읽기 완료');
  assert.equal(fileReadingStatus({ ...h, error: '읽기 불가' }).label, '읽기 실패');
});

test('a different persons leftover example does not become the filename owners carryover activity', () => {
  const sample = { ...record('홍길동'), date: '2026-03-01' },
    e = excel([sample, record('김코디')]);
  assert.deepEqual(carryoverCandidates([e], '2026-11'), []);
  const own = { ...record('김코디'), date: '2026-03-02' };
  assert.deepEqual(carryoverCandidates([excel([sample, own, record('김코디')])], '2026-11'), []);
  const march = paidExcel('김코디', [sample, own]);
  assert.equal(carryoverCandidates([march], '2026-11')[0].excelCount, 1);
});

test('legacy shorthand month warnings render in plain language everywhere details are presented', async () => {
  const { readableIssueText } = await import('../core.mjs');
  assert.equal(
    readableIssueText('파일명 9월 / 내용 9·8월: 월 확인 필요'),
    '9월 파일에 8월 내용 혼합. 수정 필요.',
  );
  assert.equal(
    readableIssueText('파일명 10월 / 내용 3·10월: 월 확인 필요'),
    '10월 파일에 3월 내용 혼합. 수정 필요.',
  );
  const view = reviewDetailFields(
    { person: '멘토', text: '멘토(9월).hwp: 파일명 9월 / 내용 9·8월: 월 확인 필요' },
    '2026-09',
  );
  assert.match(JSON.stringify(view), /9월 파일에 8월 내용 혼합/);
  assert(!JSON.stringify(view).includes('내용 9·8월'));
});

test('sparse sheet preserves physical addresses without filling the entire declared worksheet', () => {
  const c = { console, TextDecoder, TextEncoder, Uint8Array, ArrayBuffer };
  vm.createContext(c);
  vm.runInContext(readFileSync(new URL('../vendor/xlsx.full.min.js', import.meta.url), 'utf8'), c);
  const X = c.XLSX,
    wb = X.utils.book_new(),
    sheet = {};
  X.utils.sheet_add_aoa(
    sheet,
    [['가멘토', '0002', 'id', '0303', '멘토링 활동', null, '', '0100', 'S', '소속']],
    { origin: 'C50000' },
  );
  X.utils.sheet_add_aoa(
    sheet,
    [
      HEADERS,
      ['나멘토', '0001', 'id', '0303', '멘토링 활동', '20261102', '1500', '0100', 'S', '소속'],
    ],
    { origin: 'C4' },
  );
  sheet['!ref'] = 'C4:XFD1048576';
  X.utils.book_append_sheet(wb, sheet, '실적');
  const api = {
    ...X,
    read: () => wb,
    utils: {
      ...X.utils,
      sheet_to_json() {
        throw Error('dense matrix created');
      },
    },
  };
  const rows = excelRecords(new Uint8Array(), api, { allowRepair: true });
  assert.deepEqual(
    rows.map((r) => r.location.row),
    [5, 50000],
  );
  assert.equal(rows[0].values[1], '0001');
  assert.deepEqual(
    rows[1].parseProblems.map((x) => x.address),
    ['H50000', 'I50000'],
  );
  assert.equal(rows[1].location.columns[9], 'L50000');
});
test('vendor loads are local, shared and retryable', async () => {
  const { loadLibrary, loadReaders } = await import('../upload-queue.mjs');
  const injected = [];
  globalThis.document = {
    createElement: () => ({ remove() {} }),
    head: {
      append(el) {
        injected.push(el);
      },
    },
  };
  try {
    assert.throws(() => loadLibrary('unknown'));
    await loadReaders('pdf');
    assert.equal(injected.length, 0);
    const first = loadReaders('xlsx'),
      second = loadReaders('xls');
    assert.equal(first, second);
    assert.equal(injected.length, 1);
    assert.match(injected[0].src, /\/vendor\/xlsx\.full\.min\.js$/);
    injected[0].onerror();
    await assert.rejects(first, /XLSX/);
    const retry = loadReaders('xlsx');
    globalThis.XLSX = { ok: true };
    injected[1].onload();
    assert.equal(await retry, globalThis.XLSX);
    await loadReaders('xls');
    assert.equal(injected.length, 2);
  } finally {
    delete globalThis.XLSX;
    delete globalThis.document;
  }
});
test('roster lookup preserves ambiguous, overridden and normalized names', async () => {
  const { createFileIdentifier } = await import('../core.mjs');
  const find = createFileIdentifier(['박멘토', '박 멘토', '나멘토']);
  assert.equal(find('박멘토(9월).xls').person, '');
  assert.equal(find('박멘토(9월).xls', [], '박 멘토').person, '박 멘토');
  assert.equal(find('나 멘토 (11월) (1).HWP').canonical, '나멘토(11월).hwp');
  assert.equal(find('일지.pdf', ['2026-09-02'], '이전이름').person, '');
});
test('worksheet cells preserve numeric, text, boolean and null types when styles are emitted inline', async () => {
  const { xlsxBodyXML } = await import('../core.mjs');
  const xml = xlsxBodyXML([
    {
      cells: [
        { v: '000123', t: 's', style: 1 },
        { v: 2, t: 'n', style: 0 },
        { v: true, t: 'b', style: 3 },
        { v: null, style: 5 },
        { v: 'a<&b', t: 's', style: 'x' },
      ],
    },
  ]);
  assert.match(xml, /<c r="A2" s="1" t="inlineStr"><is><t xml:space="preserve">000123/);
  assert.match(xml, /<c r="B2" s="0" t="n"><v>2<\/v>/);
  assert.match(xml, /<c r="C2" s="3" t="b"><v>1<\/v>/);
  assert.match(xml, /<c r="D2" s="5"\/>/);
  assert.match(xml, /<c r="E2" t="inlineStr">.*a&lt;&amp;b/);
});
test('fee toggles reuse corrected rows, isolate invalid workbooks and preserve source records', async () => {
  const { preparePartialData } = await import('../core.mjs');
  const person = '가멘토',
    special = paidRow(person, '2026-11', 9, '체험');
  const rows = Array.from({ length: 8 }, (_, i) => paidRow(person, '2026-11', i + 1)).concat(
    special,
  );
  const files = [paidExcel(person, rows), paidExcel('나멘토', [paidRow('다른이름', '2026-11', 2)])],
    original = JSON.stringify(files);
  const calc = preparePartialData(files, [person, '나멘토'], '코디', '2026-11'),
    base = calc();
  assert.equal(base.blocked.length, 1);
  assert.equal(base.fees[0].amount, 112000);
  const accepted = calc(new Set([base.fees[0].confirmations[0].key]));
  assert.equal(base.rows, accepted.rows);
  assert.equal(accepted.fees[0].amount, 126000);
  assert.equal(accepted.fees[0].limits.length, 1);
  assert.equal(base.fees[0].amount, 112000);
  assert.deepEqual(calc(), base);
  assert.equal(JSON.stringify(files), original);
});
test('partial calculation does not repeat a warning or reapply automatic corrections', () => {
  const e = excel([paidRow('김코디', '2026-11', 1), paidRow('김코디', '2026-11', 2, '멘토링활동')]);
  const inputs = [journal('hwp'), e];
  const partial = partialFinalData(inputs, [], '김코디', '2026-11');
  assert.equal(partial.warnings.filter((i) => i.category === '자동 수정 확인').length, 1);
  assert.deepEqual(partial.corrections, review(inputs, ['김코디'], '2026-11').corrections);
  assert.deepEqual(partial.rows, finalData(inputs, [], '김코디', '2026-11').rows);
});
test('workbook XML helpers are importable and the home page defers reader libraries', async () => {
  const reader = await import('../journal-reader.mjs');
  assert.equal(typeof reader.xml, 'function');
  assert.equal(typeof reader.elements, 'function');
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /<script[^>]+src="\.\/vendor\//);
});

// Actual input workbooks are monthly. Only a coordinator's combined export
// contains several months, and approval only changes the eligible month.
test('monthly workbooks pair with the correct journals and retain independent correction locations', () => {
  const oct = paidRow('가멘토', '2026-10', 3),
    nov = paidRow('가멘토', '2026-11', 3);
  const x = paidExcel('가멘토', [oct]),
    y = paidExcel('가멘토', [nov]);
  const old = monthJournal('가멘토', '2026-10', [{ ...oct, start: '16:00', end: '17:00' }]);
  const now = monthJournal('가멘토', '2026-11', [{ ...nov, start: '18:00', end: '19:00' }]);
  const files = [now, x, old, y],
    before = JSON.stringify(files);
  const confirmed = new Set([carryoverKey('가멘토', '2026-10')]);
  const report = review(files, ['가멘토'], '2026-11', confirmed);
  assert.deepEqual(report.issues, []);
  assert.deepEqual(
    report.corrections.map((c) => [c.file, c.source, c.to]),
    [
      [x.file.name, old.file.name, '1600'],
      [y.file.name, now.file.name, '1800'],
    ],
  );
  const pending = finalData(files, ['가멘토'], '나코디', '2026-11');
  assert.deepEqual(
    pending.rows.map((r) => r.date),
    [nov.date],
  );
  const output = finalData(files, ['가멘토'], '나코디', '2026-11', new Set(), confirmed);
  assert.deepEqual(
    output.rows.map((r) => r.values[6]),
    ['1600', '1800'],
  );
  assert.equal(output.fees[0].amount, 28000);
  assert.equal(JSON.stringify(files), before);
  const duplicate = { ...y, file: { name: '가멘토(11월).xls' } };
  const flags = review([...files, duplicate], ['가멘토'], '2026-11', confirmed).issues.filter(
    (i) => i.category === '중복 제출',
  );
  assert.equal(flags.length, 1);
  assert.match(flags[0].text, /2026-11/);
});

test('other-month Excel rows stay excluded even with approval and are grouped by workbook, month and physical row', async () => {
  const { identifyFile, fileReadingStatus } = await import('../core.mjs');
  const who = '가멘토',
    confirmed = new Set([carryoverKey(who, '2026-10')]);
  const old = [17, 24].map((day, i) => ({
    ...paidRow(who, '2026-10', day),
    location: { sheet: '실적', row: i + 2 },
  }));
  const now = paidRow(who, '2026-11', 2),
    mixed = paidExcel(who, [...old, now], 11);
  mixed.info = identifyFile(
    mixed.file.name,
    [who],
    mixed.records.map((r) => r.date),
  );
  const before = JSON.stringify(mixed),
    status = fileReadingStatus(mixed);
  assert.deepEqual(status.issues, []);
  assert.equal(status.statusText, '읽기 완료');
  const issue = review([mixed], [who], '2026-11').issues.find((i) => i.monthMismatch),
    fields = reviewDetailFields(issue);
  assert.deepEqual(issue.monthMismatch.positions, ['실적 2행 2026-10-17', '실적 3행 2026-10-24']);
  assert.equal(fields.heading, '가멘토(11월) 엑셀파일');
  assert.match(new Map(fields.fields).get('수정 방법'), /10월 파일/);
  const previous = monthJournal(who, '2026-10', old),
    current = monthJournal(who, '2026-11', [now]);
  const files = [previous, current, mixed];
  assert.equal(carryoverCandidates([mixed], '2026-11').length, 0);
  assert.equal(carryoverCandidates(files, '2026-11')[0].excelCount, 0);
  const report = review(files, [who], '2026-11', confirmed);
  assert.equal(report.issues.filter((i) => i.monthMismatch).length, 1);
  assert(!report.issues.some((i) => i.category === '파일명 확인 필요'));
  const calc = (books) => partialFinalData(books, [who], '나코디', '2026-11', new Set(), confirmed);
  const result = calc(files);
  assert.deepEqual(
    result.rows.map((r) => r.date),
    [now.date],
  );
  assert.equal(result.fees[0].amount, 14000);
  assert.equal(calc([...files, paidExcel(who, old)]).fees[0].amount, 42000);
  assert.equal(JSON.stringify(mixed), before);
  const wrong = paidExcel(who, old, 11);
  assert.equal(carryoverCandidates([wrong], '2026-11').length, 0);
  assert.equal(fileReadingStatus(wrong).statusText, '읽기 완료');
  assert.throws(() => calc([wrong]), /가멘토\(11월\).*10월 실적/);
});

test('reimporting a combined workbook preserves each owner and approved month including year rollover', async () => {
  const { identifyFile, fileReadingStatus, xlsxBodyXML } = await import('../core.mjs');
  const people = ['가코디', '나멘토'],
    target = '2027-01',
    carry = '2026-12';
  const records = people.flatMap((person) => [
    paidRow(person, carry, 19),
    paidRow(person, target, 2),
  ]);
  const file = { name: '가코디(1월)_실적 (2).xlsx' };
  const combined = {
    file,
    records,
    info: identifyFile(
      file.name,
      people,
      records.map((r) => r.date),
    ),
  };
  assert.deepEqual(fileReadingStatus(combined).issues, []);
  const journals = records.map((r) => monthJournal(r.person, r.date.slice(0, 7), [r]));
  const files = [combined, ...journals],
    approved = new Set([carryoverKey('나멘토', carry)]);
  const reviewResult = review(files, people, target, approved);
  assert(
    !reviewResult.issues.some(
      (i) => i.monthMismatch || i.category === '중복 제출' || i.category === '자동 수정 확인',
    ),
  );
  const calc = () => finalData(files, people, '가코디', target, new Set(), approved);
  const output = calc();
  assert.deepEqual(
    output.fees.map((f) => [f.person, f.amount]),
    [
      ['가코디', 14000],
      ['나멘토', 28000],
    ],
  );
  assert.deepEqual(
    output.rows.map((r) => r.date),
    ['2027-01-02', '2026-12-19', '2027-01-02'],
  );
  const xml = xlsxBodyXML(output.rows);
  assert.equal((xml.match(/<row r=/g) || []).length, 3);
  assert.equal((xml.match(/20261219/g) || []).length, 1);
  // Put the actual emitted row XML into the empty template, then reopen its bytes.
  const c = {
    console,
    setTimeout,
    clearTimeout,
    setImmediate,
    Uint8Array,
    ArrayBuffer,
    TextEncoder,
    TextDecoder,
  };
  vm.createContext(c);
  for (const script of ['jszip.min.js', 'xlsx.full.min.js'])
    vm.runInContext(readFileSync(new URL('../vendor/' + script, import.meta.url), 'utf8'), c);
  const zip = await c.JSZip.loadAsync(
    new Uint8Array(readFileSync(new URL('../assets/performance-template.xlsx', import.meta.url))),
  );
  const sheet = 'xl/worksheets/sheet2.xml',
    source = await zip.file(sheet).async('string');
  const first = source.match(/<row\b[^>]*\br="1"[^>]*>[\s\S]*?<\/row>/)[0];
  zip.file(
    sheet,
    source
      .replace(/<sheetData>[\s\S]*?<\/sheetData>/, '<sheetData>' + first + xml + '</sheetData>')
      .replace(/<dimension\b[^>]*\/>/, '<dimension ref="A1:J4"/>'),
  );
  const bytes = await zip.generateAsync({ type: 'uint8array' }),
    reopened = excelRecords(bytes, c.XLSX);
  assert.deepEqual(
    reopened.map((r) => r.date),
    output.rows.map((r) => r.date),
  );
  const uploaded = {
    file,
    records: reopened,
    info: identifyFile(
      file.name,
      people,
      reopened.map((r) => r.date),
    ),
  };
  const roundTrip = finalData(
    [uploaded, ...journals],
    people,
    '가코디',
    target,
    new Set(),
    approved,
  );
  assert.deepEqual(
    roundTrip.rows.map((r) => r.values),
    output.rows.map((r) => r.values),
  );
  assert.deepEqual(
    roundTrip.fees.map((f) => f.amount),
    output.fees.map((f) => f.amount),
  );
  approved.clear();
  assert.equal(calc().rows.length, 2);
});
test('an undated repairable Excel row is paired only with its file month while carryover is approved', () => {
  const name = '가멘토',
    old = paidRow(name, '2026-10', 12),
    now = paidRow(name, '2026-11', 12);
  const malformed = paidRow(name, '2026-11', 12);
  malformed.date = '';
  malformed.values[5] = '잘못된날짜';
  malformed.cells[5].v = malformed.values[5];
  malformed.parseErrors = ['활동일자를 확인하세요.'];
  const corrected = paidExcel(name, [malformed], 11);
  const approved = new Set([carryoverKey(name, '2026-10')]);
  const files = [
    monthJournal(name, '2026-10', [old]),
    monthJournal(name, '2026-11', [now]),
    paidExcel(name, [old]),
    corrected,
  ];
  const report = review(files, [name], '2026-11', approved);
  assert.deepEqual(report.issues, []);
  assert.deepEqual(
    report.corrections.map((c) => [c.file, c.to]),
    [[corrected.file.name, '20261112']],
  );
  const result = partialFinalData(files, [name], '나코디', '2026-11', new Set(), approved);
  assert.deepEqual(result.blocked, []);
  assert.equal(result.fees[0].amount, 28000);
  assert.deepEqual(
    result.rows.map((r) => r.date),
    [old.date, now.date],
  );
});

test('이월 일지의 작성일 양식은 제출 월 대신 원본 활동 월의 말일을 예시로 사용', () => {
  const j = monthJournal('가멘토', '2024-02', [paidRow('가멘토', '2024-02', 15)]);
  j.text = '';
  const issue = review([j], ['가멘토'], '2024-03').issues.find(
    (i) => i.category === '작성일 확인 필요',
  );
  assert.ok(issue);
  const fields = new Map(reviewDetailFields(issue, '2024-03').fields);
  assert.equal(fields.get('수정 양식'), '2024.02.29');
});

test('일지 없이 종료 시각을 소요 시간에 적었을 때 셀별 수정 예시 제공', () => {
  const c = { console, TextDecoder, TextEncoder, Uint8Array, ArrayBuffer };
  vm.createContext(c);
  vm.runInContext(readFileSync(new URL('../vendor/xlsx.full.min.js', import.meta.url), 'utf8'), c);
  const X = c.XLSX,
    book = X.utils.book_new();
  const data = [
    ['1800', '1900'],
    ['2000', '2100'],
    ['1830', '2000'],
    ['1800', '0100'],
  ].map(([g, h], i) => [
    '가멘토',
    '0000',
    'id',
    '0303',
    '멘토링 활동',
    '2026101' + i,
    g,
    h,
    'S',
    '소속',
  ]);
  X.utils.book_append_sheet(book, X.utils.aoa_to_sheet([HEADERS, ...data]), '실적');
  const rows = excelRecords(X.write(book, { type: 'array', bookType: 'xlsx' }), X, {
    allowRepair: true,
  });
  for (const [i, time] of ['0100', '0100', '0130'].entries()) {
    const r = rows[i];
    const view = reviewDetailFields({
      person: r.person,
      file: '가멘토(10월).xlsx',
      recordProblems: r.parseProblems,
      recordValues: { start: r.values[6] },
      location: r.location,
      text: r.parseErrors[0],
    });
    const fields = new Map(view.fields);
    assert.ok(fields.get('수정 방법').includes('H' + (i + 2) + '에 ' + time));
    assert.doesNotMatch(fields.get('미흡 사항'), /자정/);
    assert.equal(r.values[7], data[i][7]);
  }
  assert.equal(rows[3].end, '19:00');
});

test('OCR 대조는 일치하는 회차를 제외하고 실제 차이와 작성일 오류만 표시', () => {
  const rows = [1, 2].map((day) => paidRow('가멘토', '2026-11', day));
  const journal = monthJournal('가멘토', '2026-11', rows, 'pdf');
  journal.ocrUsed = true;
  journal.records[1].end = '15:30';
  journal.text = '작성일 2026.10.31';
  const check = () => review([journal, paidExcel('가멘토', rows)], ['가멘토'], '2026-11');
  const report = check();
  assert.deepEqual(
    report.issues.filter((i) => i.category === '활동 확인 필요').map((i) => i.date),
    ['2026-11-02'],
  );
  assert.ok(report.issues.some((i) => i.category === '작성일 확인 필요'));
  journal.text = '작성일 2026.11.30';
  journal.records[1].date = '2026-11-03';
  const dates = check()
    .issues.filter((i) => i.category === '활동 확인 필요')
    .map((i) => i.date);
  assert.deepEqual(dates, ['2026-11-02', '2026-11-03']);
  journal.error = '이미지 PDF에서 시간을 읽지 못했습니다.';
  journal.records = [];
  assert.ok(check().issues.some((i) => i.category === '분석 오류'));
});

test('멘토와 코디의 제출 조합 8가지에서 상태, 누락 안내, 실적 대상이 일치한다', async () => {
  const { submissionRoster } = await import('../core.mjs');
  const month = '2026-11',
    coord = '가코디';
  for (const person of ['가멘토', coord])
    for (const h of [false, true])
      for (const x of [false, true]) {
        const rows = [paidRow(person, month, 5)],
          files = [];
        if (h) files.push(monthJournal(person, month, rows, 'pdf'));
        if (x) files.push(paidExcel(person, rows));
        const expected = x && (person === coord || h);
        const report = review(files, [person], month, new Set(), coord);
        assert.equal(report.status[0].complete, expected);
        assert.equal(
          report.issues.some((i) => i.category === '미제출'),
          !expected,
        );
        assert.equal(
          submissionRoster(files, month, coord).eligible.length,
          expected ? files.length : 0,
        );
      }
});

test('이월은 코디 엑셀 단독과 일반 멘토의 OCR PDF·엑셀 쌍을 승인할 수 있다', async () => {
  const { submissionRoster } = await import('../core.mjs');
  const now = '2026-11',
    old = '2026-10',
    coord = '가코디',
    mentor = '나멘토';
  const excel = (p) => paidExcel(p, [paidRow(p, old, 17)]);
  const pdf = monthJournal(mentor, old, [paidRow(mentor, old, 17)], 'pdf');
  pdf.ocrUsed = true;
  const wrong = [pdf, paidExcel(mentor, [paidRow(mentor, now, 1)])];
  assert.equal(submissionRoster(wrong, now, coord).eligible.length, 0);
  assert.equal(review(wrong, [mentor], now, new Set(), coord).status[0].complete, false);
  const files = [excel(coord), excel(mentor), pdf];
  const confirmed = new Set([carryoverKey(coord, old), carryoverKey(mentor, old)]);
  const result = finalData(files, [mentor], coord, now, new Set(), confirmed);
  assert.equal(result.rows.length, 2);
  assert.equal(result.corrections.length, 0);
  assert.equal(result.pendingCarryovers.length, 0);
  assert.equal(finalData(files, [mentor], coord, now).rows.length, 0);
});

test('업로드 상태에서 날짜와 잘못된 시간은 숨기고 엑셀 없이도 제출 현황에 해당 회차 표시', async () => {
  const { fileReadingStatus } = await import('../core.mjs');
  const file = journal('pdf', '18:00', '17:00');
  assert.equal(fileReadingStatus(file).statusText, '읽기 완료');
  const issues = review([file], ['김코디'], '2026-11').issues;
  assert.ok(
    issues.some(
      (i) =>
        i.category === '활동 확인 필요' && i.date === '2026-11-01' && i.file === file.file.name,
    ),
  );
  file.error = '2026년 11월 1일 활동의 종료 시간이 비어 있습니다.';
  file.problem = { date: '2026-11-01', suggestion: '종료 시각 입력' };
  assert.equal(fileReadingStatus(file).statusText, '읽기 완료');
  assert.ok(review([file], ['김코디'], '2026-11').issues.some((i) => i.text.includes(file.error)));
});

test('분만 적힌 종료 시간은 추정하지 않고 해당 회차와 실제 표기를 제공한다', async () => {
  const { fileReadingStatus } = await import('../core.mjs');
  const j = journal('pdf');
  j.text = '2026.11.03. (2:30~3:30)\n2026.11.10. (2:30~30)';
  assert.throws(
    () => parseJournalText(j.text),
    (error) => {
      j.error = error.message;
      j.problem = error.problem;
      j.records = [];
      assert.equal(j.problem.date, '2026-11-10');
      assert.equal(j.problem.current, '2:30~30');
      assert.equal(fileReadingStatus(j).statusText, '읽기 완료');
      const issue = review([j], ['김코디'], '2026-11').issues.find(
        (i) => i.category === '분석 오류',
      );
      const fields = new Map(reviewDetailFields(issue, '2026-11').fields);
      assert.equal(fields.get('현재 표기'), '2:30~30');
      assert.equal(fields.get('날짜'), '2026년 11월 10일');
      return true;
    },
  );
});

test('같은 날짜가 잘못 반복된 엑셀에서 정확히 맞는 행을 먼저 보호한다', () => {
  const owner = '가멘토',
    month = '2026-11';
  const first = paidRow(owner, month, 2, '멘토링 활동');
  const second = paidRow(owner, month, 9, '체험 활동');
  Object.assign(second, { start: '17:00', end: '18:00' });
  second.values[6] = second.cells[6].v = '1700';
  const journal = monthJournal(owner, month, [first, second]);
  const wrong = structuredClone(second);
  wrong.date = first.date;
  wrong.values[5] = wrong.cells[5].v = first.values[5];
  for (const records of [
    [wrong, first],
    [first, wrong],
  ]) {
    const output = finalData([journal, paidExcel(owner, records)], [owner], '나코디', month);
    const byActivity = new Map(output.rows.map((r) => [r.activity, [r.date, r.start]]));
    assert.deepEqual(byActivity.get('멘토링 활동'), [first.date, first.start]);
    assert.deepEqual(byActivity.get('체험 활동'), [second.date, second.start]);
    assert.deepEqual(
      output.corrections.map((c) => c.field),
      ['활동일자'],
    );
  }
});

test('같은 날짜의 두 엑셀 행 모두 시각이 불일치하면 순서만으로 자동 수정하지 않는다', () => {
  const owner = '가멘토',
    month = '2026-11';
  const j = monthJournal(owner, month, [paidRow(owner, month, 2), paidRow(owner, month, 9)]);
  const rows = ['15:00', '17:00'].map((start, i) => {
    const r = paidRow(owner, month, 2);
    r.values[6] = r.cells[6].v = start.replace(':', '');
    return { ...r, start, end: i ? '18:00' : '16:00' };
  });
  const report = review([j, paidExcel(owner, rows)], [owner], month);
  assert.equal(report.corrections.length, 0);
  assert.ok(report.issues.some((i) => i.category === '자동 수정 확인'));
});

test('한 명만 남은 통합 실적도 월별로 구분하고 개별 일지의 다른 달 실적은 제외한다', async () => {
  const { fileReadingStatus, identifyFile } = await import('../core.mjs');
  const who = '가코디',
    old = paidRow(who, '2026-12', 3),
    now = paidRow(who, '2027-01', 4);
  const book = paidExcel(who, [old, now], 1);
  assert.equal(fileReadingStatus(book).statusText, '읽기 완료');
  book.file.name = '가코디(1월)_실적 (1).xlsx';
  book.info = identifyFile(
    book.file.name,
    [who],
    book.records.map((r) => r.date),
  );
  const target = '2027-01',
    key = carryoverKey(who, '2026-12');
  assert.deepEqual(
    carryoverCandidates([book], target).map((c) => c.key),
    [key],
  );
  assert.deepEqual(fileReadingStatus(book).issues, []);
  assert.equal(finalData([book], [], who, target).fees[0].amount, 14000);
  assert.equal(finalData([book], [], who, target, new Set(), new Set([key])).fees[0].amount, 28000);
});

test('종료 시각이 비어 있고 다음 행이 날짜로 시작해도 누락된 회차를 특정한다', () => {
  for (const suffix of ['2026.11.09 (17:00~18:00)', '2026년 11월 9일 (17:00~18:00)']) {
    assert.throws(
      () => parseJournalText('2026.11.02 (18:00~\n' + suffix),
      (e) => {
        assert.match(e.message, /종료 시간이 비어/);
        assert.equal(e.problem.date, '2026-11-02');
        assert.match(e.problem.current, /18:00~/);
        assert.doesNotMatch(e.problem.current, /09|9일/);
        return true;
      },
    );
  }
});

test('카페 게시글의 2회 미만 명단은 당월 1회만 포함하고 이월·중복 자료를 합산하지 않는다', () => {
  const month = '2026-11',
    coord = '예시코디';
  const once = paidRow('나멘토', month, 12, '체험 활동'),
    earlier = paidRow('나멘토', '2026-10', 4);
  const twice = paidRow('가멘토', month, 1);
  const sameDay = { ...twice, start: '16:00', end: '17:00' };
  const coordinator = paidRow(coord, month, 5);
  const files = [
    monthJournal('나멘토', month, [once]),
    monthJournal('나멘토', month, [once], 'pdf'),
    monthJournal('나멘토', '2026-10', [earlier]),
    monthJournal('가멘토', month, [twice, sameDay]),
    monthJournal(coord, month, [coordinator]),
  ];
  const rows = [
    earlier,
    once,
    twice,
    sameDay,
    coordinator,
    paidRow(coord, month, 7, '멘토링 활동(코디)'),
  ];
  const counts = mentorActivityCounts(files, rows, month, coord);
  assert.equal(counts.get('가멘토'), 2);
  assert.equal(counts.get('나멘토'), 1);
  const post = cafePostText(['다멘토', '나멘토', '가멘토', '나멘토'], coord, counts);
  assert.equal(
    post,
    [
      '담당 멘토(4명)\n예시코디(코디), 가멘토, 나멘토, 다멘토',
      '활동 멘토(3명)\n예시코디(코디), 가멘토, 나멘토',
      '미활동 멘토(1명)\n다멘토',
      '2회 미만 활동 멘토(2명)\n예시코디(코디), 나멘토',
      '특이사항\n-',
    ].join('\n\n'),
  );
});

test('카페 게시글에 활동 1회인 사람이 없어도 0명으로 표시하며 코디 엑셀 단독과 이월만 있는 사람은 미활동이다', () => {
  const coord = '예시코디',
    month = '2026-11';
  const counts = mentorActivityCounts(
    [],
    [
      paidRow(coord, month, 1),
      paidRow('나멘토', '2026-10', 2),
      paidRow('가멘토', month, 3),
      paidRow('가멘토', month, 5),
    ],
    month,
    coord,
  );
  const text = cafePostText(['나멘토', '가멘토'], coord, counts);
  assert.ok(
    text.endsWith(
      '미활동 멘토(2명)\n예시코디(코디), 나멘토\n\n2회 미만 활동 멘토(0명)\n\n특이사항\n-',
    ),
  );
});

test('당월 한글 단독 활동과 엑셀 단독 활동도 각각 1회면 적게 활동한 명단에 들어간다', () => {
  const month = '2026-11',
    session = paidRow('나멘토', month, 8);
  const counts = mentorActivityCounts(
    [monthJournal('가멘토', month, [paidRow('가멘토', month, 4)])],
    [session, session],
    month,
    '코디',
  );
  assert.ok(
    cafePostText(['나멘토', '가멘토'], '코디', counts).includes(
      '2회 미만 활동 멘토(2명)\n가멘토, 나멘토',
    ),
  );
});

test('엑셀에 존재하지 않는 활동일이 있으면 셀을 안내하고 원본으로 수정되면 미해결 오류로 남기지 않는다', async () => {
  const { fileReadingStatus } = await import('../core.mjs');
  const { revisionFeedback } = await import('../submission.mjs');
  const context = { console, TextDecoder, TextEncoder, Uint8Array, ArrayBuffer };
  vm.runInNewContext(
    readFileSync(new URL('../vendor/xlsx.full.min.js', import.meta.url), 'utf8'),
    context,
  );
  const X = context.XLSX,
    wb = X.utils.book_new();
  const row = [
    '김코디',
    '0000',
    'id',
    '0303',
    '멘토링 활동',
    '20261131',
    '1300',
    '0100',
    'S',
    '소속',
  ];
  X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet([HEADERS, row]), '실적');
  const book = excel(
    excelRecords(X.write(wb, { type: 'array', bookType: 'xlsx' }), X, { allowRepair: true }),
  );
  assert.equal(book.records[0].date, '');
  assert.equal(fileReadingStatus(book).statusText, '읽기 완료');
  const issue = review([book], ['김코디'], '2026-11').issues.find(
    (i) => i.category === '분석 오류',
  );
  const fields = new Map(reviewDetailFields(issue, '2026-11').fields);
  assert.match(fields.get('미흡 사항'), /F2.*11월 31일.*30일까지/);
  const corrected = review([book, journal('hwp')], ['김코디'], '2026-11');
  assert.deepEqual(corrected.issues, []);
  assert.ok(corrected.corrections.some((c) => c.from === '20261131' && c.to === '20261101'));
  assert.equal(revisionFeedback(corrected.issues, '김코디', book).error, false);
});

test('invalid clock values identify the session and the exact endpoint', async () => {
  const { parseJournalText } = await import('../core.mjs');
  for (const [range, label, value] of [
    ['24:00~15:30', '시작 시간', '24:00'],
    ['14:30~15:60', '종료 시간', '15:60'],
  ]) {
    assert.throws(
      () => parseJournalText('2026.10.14 (14:30~15:30)\n2026.10.21 (' + range + ')'),
      (e) => {
        assert.equal(e.problem?.date, '2026-10-21');
        assert.equal(e.problem.current, value);
        assert.ok(e.message.includes(label));
        return true;
      },
    );
  }
});

test('자동 수정 내역은 두 번째 실적 시트가 있을 때만 시트명을 표시한다', () => {
  for (const type of ['xls', 'xlsx'])
    for (const extra of [false, true, 'data']) {
      const { bytes, X } = exampleWorkbook(
        [paidRow('가멘토', '2026-11', 1).values, ['가멘토']],
        type,
        HEADERS,
        extra,
      );
      const parsed = readExcelJournal(bytes, X, { allowRepair: true });
      const file = '가멘토(11월).' + type;
      for (const correction of [
        {
          file,
          location: parsed.records[0].location,
          field: '시작시간',
          before: '1300 ',
          after: '1300',
          columnAddress: 'G2',
          date: '2026-11-01',
        },
        { file, location: parsed.removedRows[0], kind: 'empty-activity-row' },
      ]) {
        const view = reviewDetailFields({ person: '가멘토', correction }, '2026-11');
        assert.equal(view.heading, '가멘토(11월)');
        assert.equal(view.entryTitle.startsWith('봉사자 실적 정보 양식 · '), extra === 'data');
        assert.ok(view.entryTitle.includes(correction.kind ? '3행' : '2행 · G2'));
      }
    }
});

test('읽기 실패는 접근 불가, 지원하지 않는 양식, 문자 인식 실패만 구분한다', async () => {
  const { fileReadingStatus } = await import('../core.mjs');
  const file = journal('pdf');
  file.info.issues = ['담당 멘토를 선택해주세요.'];
  assert.equal(fileReadingStatus(file).statusText, '읽기 완료');
  for (const [error, match] of [
    ['암호 보호', /암호/],
    ['PDF 문자 인식 실패', /인식/],
    ['실적 양식의 활동 기록을 찾지 못했습니다.', /양식/],
    ['활동 날짜·시간을 읽지 못했습니다.', /활동 내역/],
  ]) {
    const result = fileReadingStatus({ ...file, error, records: [] });
    assert.equal(result.label, '읽기 실패');
    assert.match(result.statusText, match);
    assert.equal(result.issues.length, 1);
  }
});
test('코디활동만 기본 체크하고 회의는 수동 인정하며 합산 한도는 4회다', () => {
  const rows = Array.from({ length: 4 }, (_, i) => paidRow('코디', '2026-11', i + 1, '코디활동'));
  rows.push(paidRow('코디', '2026-11', 5, '멘토링 활동(코디 회의)'));
  const calc = (...keys) =>
    finalData([paidExcel('코디', rows)], [], '코디', '2026-11', new Set(keys));
  const base = calc().fees[0];
  assert.deepEqual(
    base.confirmations.map((c) => c.approved),
    [true, true, true, true, false],
  );
  const off = base.confirmations[0].key,
    meeting = base.confirmations[4].key;
  assert.equal(calc(off).fees[0].amount, 42000);
  assert.equal(calc(off, meeting).fees[0].amount, 56000);
  assert.equal(calc(meeting).fees[0].amount, 56000);
  assert.equal(calc(off).rows.length, 5);
});
