import test from 'node:test';
import assert from 'node:assert/strict';
import {
  journalWritingDates,
  journalWritingIssues,
  feeRecordKey,
  participantNames,
  parseJournalText,
  identifyFile,
  review,
  finalData,
  partialFinalData,
  clipboardValues,
  needsQuotePrefix,
  standardActivityName,
  xlsxBodyXML,
  clock,
  activityDate,
} from '../core.mjs';
import { reviewDetailFields, reconcilePerformance } from '../core.mjs';
test('varied journal dates and time separators', () => {
  const r = parseJournalText('2026.11.07.. ( 13:30 ~ 14: \n30) 멘티집 2026.11.18 (2:30-3:30)');
  assert.equal(r.length, 2);
  assert.equal(r[0].end, '14:30');
  assert.equal(r[1].start, '02:30');
  assert.throws(() => parseJournalText('2026.11.31 (19:00~20:00)'));
  assert.throws(() => parseJournalText('2026.11.02 (24:00~25:00)'));
});
test('filename normalization and month disagreement', () => {
  assert.equal(
    identifyFile('홍길동 ( 03월 ).PDF', ['홍길동'], ['2026-03-04']).canonical,
    '홍길동(3월).pdf',
  );
  assert.equal(identifyFile('홍길동(0월).hwp', ['홍길동'], ['2026-11-04']).month, 11);
  assert.equal(identifyFile('홍길동(10월).hwp', ['홍길동'], ['2026-11-04']).issues.length, 1);
  assert.equal(identifyFile('모름.pdf', ['홍길동']).person, '');
});
const record = (person, activity, date = '2026-11-01') => ({
  person,
  date,
  start: '14:00',
  end: '15:00',
  activity,
  values: [
    person,
    '000123',
    'id',
    '0303',
    activity,
    date.replaceAll('-', ''),
    '1400',
    '0100',
    'S',
    '달서구',
  ],
  cells: [],
});
const excel = (records) => ({
  file: { name: '실적.xlsx' },
  info: { kind: 'excel', issues: [] },
  records,
});
test('coordinator first, Korean order, no blank rows between people and fee eligibility', () => {
  const f = excel([
    record('홍길동', '멘토링 활동'),
    record('가나다', '멘토링활동'),
    record('김코디', '멘토링 활동(코디 활동)'),
    record('가나다', '체험 활동', '2026-11-02'),
  ]);
  const r = finalData([f], ['홍길동', '가나다', '김코디'], '김코디', '2026-11');
  assert.deepEqual(
    r.fees.map((f) => f.person),
    ['김코디', '가나다', '홍길동'],
  );
  assert.equal(r.rows.filter((r) => r === null).length, 0);
  assert.equal(r.rows.length, 4);
  assert.deepEqual(
    r.rows.map((r) => r.person),
    ['김코디', '가나다', '가나다', '홍길동'],
  );
  assert.deepEqual(
    r.fees.map((f) => f.amount),
    [14000, 14000, 14000],
  );
  assert.equal(r.warnings.length, 1);
  assert.throws(
    () => finalData([f, f], ['홍길동', '가나다', '김코디'], '김코디', '2026-11'),
    /중복/,
  );
});
test('copies only numeric values without formatting that overwrites destination cells', () => {
  const c = clipboardValues([{ amount: 70000 }, { amount: 28000 }, { amount: 0 }]);
  assert.deepEqual(c, { text: '70000\n28000\n0' });
  assert(!('html' in c));
});

test('OOXML escapes source values and preserves leading zero strings', () => {
  const xml = xlsxBodyXML([
    {
      cells: [
        { v: '00123', t: 's' },
        { v: '<&', t: 's' },
        { v: 28000, t: 'n' },
      ],
    },
    null,
  ]);
  assert(xml.includes('>00123<'));
  assert(xml.includes('&lt;&amp;'));
  assert(xml.includes('t="n"><v>28000'));
  assert(xml.includes('<row r="3"/>'));
});
test('clock parsing and missing records', () => {
  assert.equal(clock(0.5), '12:00');
  assert.equal(clock('0050', true), '00:50');
  assert.throws(() => clock('1960'));
  assert.equal(activityDate('20261104'), '2026-11-04');
  const r = review([], ['홍길동'], '2026-11');
  assert.equal(r.issues.length, 2);
  assert(!r.status[0].journal);
});

test('coordinator joins roster once and own results are accepted', () => {
  assert.deepEqual(participantNames(['홍길동', '김코디'], ' 김코디 '), ['김코디', '홍길동']);
  const r = finalData([excel([record('김코디', '멘토링 활동')])], ['홍길동'], '김코디', '2026-11');
  assert.equal(r.fees[0].person, '김코디');
  assert.equal(r.warnings.length, 0);
  assert.equal(review([], participantNames(['홍길동'], '김코디'), '2026-11').status.length, 2);
});

test('manual approval applies per activity, is reversible, and preserves source records', () => {
  const a = record('김코디', '체험 활동'),
    b = record('김코디', '멘토 교육'),
    auto = record('김코디', '멘토링 활동', '2026-11-02');
  const f = excel([a, b, auto]),
    before = JSON.stringify(f),
    approved = new Set();
  const calculate = () => finalData([f], [], '김코디', '2026-11', approved);
  assert.equal(calculate().fees[0].amount, 14000);
  approved.add(feeRecordKey(a));
  let r = calculate();
  assert.equal(r.fees[0].amount, 28000);
  assert.equal(r.fees[0].excluded.length, 1);
  assert.equal(r.fees[0].confirmations.filter((x) => x.approved).length, 1);
  assert.equal(clipboardValues(r.fees).text, '28000');
  approved.add(feeRecordKey(b));
  r = calculate();
  assert.equal(r.fees[0].amount, 42000);
  assert.equal(r.fees[0].excluded.length, 0);
  assert.equal(r.warnings.length, 0);
  approved.delete(feeRecordKey(a));
  assert.equal(calculate().fees[0].amount, 28000);
  approved.add(feeRecordKey(a));
  const changed = record('김코디', '변경된 활동');
  assert.equal(finalData([excel([changed])], [], '김코디', '2026-11', approved).fees[0].amount, 0);
  assert.equal(JSON.stringify(f), before);
});

test('writing date is separate from activity dates and PDF reading order', () => {
  const text =
    '멘토링 활동일지 2026. 10 . 31 . 담당자: 담당 확인자: 팀장\n2026.11.16. (17:30~18:30) 활동내용\n다음 달은 2026.12.01.에 만난다.';
  assert.deepEqual(journalWritingDates(text), [{ date: '2026-10-31', label: '2026년 10월 31일' }]);
  assert.match(journalWritingIssues(text, '2026-11')[0], /2026년 10월 31일.*2026년 11월/);
  assert.equal(journalWritingIssues(text.replace('10 . 31', '11 . 30'), '2026-11').length, 0);
  const journal = {
    file: { name: '김코디(11월).hwp' },
    info: { person: '김코디', kind: 'journal', issues: [], month: 11 },
    text,
    records: [{ date: '2026-11-16' }],
  };
  assert(
    review([journal], ['김코디'], '2026-11').issues.some(
      (i) => i.category === '작성일 확인 필요' && i.person === '김코디',
    ),
  );
});
test('writing date handles Korean labels, invalid dates, year, missing and chronology', () => {
  assert.equal(journalWritingIssues('작성일자: 2026년 11월 30일', '2026-11').length, 0);
  assert.equal(journalWritingIssues('작성일 2026/11/30', '2026-11').length, 0);
  assert.match(journalWritingIssues('2025.11.30. 담당자: 이름', '2026-11')[0], /2025년/);
  assert.match(journalWritingIssues('2026.11.31. 담당자: 이름', '2026-11')[0], /존재하지/);
  assert.match(
    journalWritingIssues('작성일: 2026.11.10', '2026-11', [{ date: '2026-11-30' }])[0],
    /마지막 활동일/,
  );
  assert.match(
    journalWritingIssues('2026.11.01 (14:00~15:00) 활동내용', '2026-11')[0],
    /2026\.11\.30.*PDF를 다시 저장/,
  );
  assert.equal(journalWritingDates('2026.11.30 담당자: A 2026.11.30 담당자: A').length, 1);
  assert.equal(
    journalWritingIssues('작성일 2026.11.30 확인자: A 작성일 2026.10.31 담당자: B', '2026-11')
      .length,
    1,
  );
});

test('one invalid workbook does not hide other people fees', () => {
  const good = excel([record('정상멘토', '멘토링 활동')]);
  good.info.person = '정상멘토';
  const bad = excel([record('다른이름', '멘토링 활동')]);
  bad.info.person = '오류멘토';
  bad.file.name = '오류멘토(11월).xlsx';
  for (const files of [
    [bad, good],
    [good, bad],
  ]) {
    const result = partialFinalData(files, ['정상멘토', '오류멘토'], '코디', '2026-11');
    assert.deepEqual(
      result.fees.map((f) => [f.person, f.amount]),
      [['정상멘토', 14000]],
    );
    assert.equal(result.blocked.length, 1);
    assert.equal(result.blocked[0].person, '오류멘토');
    assert.equal(result.rows.length, 1);
  }
  const result = partialFinalData([bad], ['오류멘토'], '코디', '2026-11');
  assert.equal(result.fees.length, 0);
  assert.equal(result.blocked.length, 1);
});

test('consolidated performance input allocates records by internal person', () => {
  const f = excel([record('김코디', '멘토링 활동'), record('홍길동', '멘토링 활동')]);
  f.file.name = '김코디(11월)_실적.xlsx';
  f.info.person = '김코디';
  const result = finalData([f], ['홍길동'], '김코디', '2026-11');
  assert.deepEqual(
    result.fees.map((f) => f.person),
    ['김코디', '홍길동'],
  );
  assert.deepEqual(
    result.fees.map((f) => f.amount),
    [14000, 14000],
  );
  const status = review([f], ['김코디', '홍길동'], '2026-11');
  assert(status.status.every((p) => p.excel));
  assert(!status.issues.some((i) => i.category === '이름 확인 필요'));
  f.file.name = '김코디(11월).xlsx';
  assert.throws(() => finalData([f], ['홍길동'], '김코디', '2026-11'), /봉사자명/);
});

test('numeric text receives Excel apostrophe semantics without changing values', () => {
  for (const v of ['00123', '20261101', '1400', '0100', '-12.5'])
    assert(needsQuotePrefix({ v, t: 's' }));
  for (const c of [
    { v: 28000, t: 'n' },
    { v: '홍길동', t: 's' },
    { v: '', t: 's' },
    { v: null, t: 'z' },
  ])
    assert(!needsQuotePrefix(c));
  const xml = xlsxBodyXML([{ cells: [{ v: '00123', t: 's' }] }]);
  assert(xml.includes('>00123<'));
  assert(!xml.includes("'00123"));
});

test('journal accepts mixed date separators and times without parentheses', () => {
  const mixed = parseJournalText('2026.11-02. \n(18:00~19:00 ) 내용 202611-30 \n(18:00~19:00)');
  assert.deepEqual(
    mixed.map((r) => r.date),
    ['2026-11-02', '2026-11-30'],
  );
  const plain = parseJournalText('2026.11.06. \n15:20~16:20 내용 2026.11.17. \n16:00~17:00');
  assert.equal(plain.length, 2);
  assert.equal(plain[0].start, '15:20');
  assert.equal(plain[1].end, '17:00');
  assert.equal(parseJournalText('2026년 11월 2일 18:00~19:00').length, 1);
  assert.throws(() => parseJournalText('2026.11-31 18:00~19:00'));
});

test('writing date allows next month through day seven including year rollover', () => {
  const issues = (d) => journalWritingIssues('작성일 ' + d, '2026-11');
  assert.equal(issues('2026.12.01').length, 0);
  assert.equal(issues('2026.12.07').length, 0);
  assert.equal(issues('2026.12.08').length, 1);
  assert.equal(issues('2026.10.31').length, 1);
  assert.equal(issues('2026.   . 12 . 02').length, 0);
  assert.equal(journalWritingIssues('작성일 2027.01.07', '2026-12').length, 0);
  assert.equal(journalWritingIssues('작성일 2027.01.08', '2026-12').length, 1);
});

test('journal date typography and Korean clock variants share strict validation', () => {
  for (const date of [
    '2026/11/02',
    '2026-11-02',
    '2026. .11..02',
    '20261102',
    '202611-02',
    '2026년 11월 2일',
    '２０２６．１１．０２',
    '2026.\n11.02',
  ]) {
    const r = parseJournalText(date + ' (18:00~19:00)')[0];
    assert.equal(r.date, '2026-11-02');
    assert.equal(r.start, '18:00');
  }
  assert.equal(parseJournalText('2026.11.02 (월) 오후 6시~7시')[0].end, '19:00');
  assert.equal(parseJournalText('2026.11.02 오후 12시 30분~오후 1시 30분')[0].start, '12:30');
  assert.equal(parseJournalText('2026.11.02 오전 12:00~오전 1:00')[0].start, '00:00');
  assert.equal(journalWritingDates('작성일 20261202')[0].date, '2026-12-02');
  for (const input of [
    '2026.02.30 18:00~19:00',
    '2026.11.02 24:00~25:00',
    '2026.11.02 오후 18:00~19:00',
  ])
    assert.throws(() => parseJournalText(input));
});

test('writing date immediately below journal title is recognized without mistaking narrative dates', () => {
  const text =
    '멘토링 활동일지\n2026. 11. 29 .\n멘토명\n검증멘토\n멘티명\n검증멘티\n2026.11.04 (17:00~18:00)';
  assert.equal(journalWritingDates(text)[0].date, '2026-11-29');
  assert.equal(journalWritingIssues(text, '2026-11').length, 0);
  assert.equal(journalWritingDates('활동내용\n2026.11.29.에 다시 만나기로 했다.').length, 0);
  assert.throws(
    () => parseJournalText('22026.11.04 (17:00~18:00) 활동내용 2026.11.10 (18:00~19:00)'),
    /22026.*네 자리/,
  );
});

test('office activity labels standardize export without mutating source and recognizes coordinator activity', () => {
  const aliases = [
    ['멘토링활동(코디)', '멘토링 활동(코디)'],
    ['코디활동', '멘토링 활동(코디)'],
    ['멘토링활동(코디회의)', '멘토링 활동(코디 회의)'],
    [' 멘토링  활동 ', '멘토링 활동'],
  ];
  for (const [source, target] of aliases) assert.equal(standardActivityName(source), target);
  assert.equal(standardActivityName('체험활동(현장학습)'), '체험활동(현장학습)');
  const original = record('김코디', '코디활동');
  original.cells = original.values.map((v) => ({ v, t: 's' }));
  const result = finalData([excel([original])], [], '김코디', '2026-11');
  assert.equal(result.rows[0].values[4], '멘토링 활동(코디)');
  assert.equal(result.rows[0].cells[4].v, '멘토링 활동(코디)');
  assert.equal(original.values[4], '코디활동');
  assert.equal(original.cells[4].v, '코디활동');
  assert.equal(result.fees[0].amount, 14000);
  assert.equal(result.standardizations.length, 1);
});
test('different actual and Excel activity dates are reported, affiliations require manual verification', () => {
  const e = excel([record('홍길동', '멘토링 활동', '2026-11-02')]);
  e.info.person = '홍길동';
  const h = {
    file: { name: '홍길동(11월).hwp' },
    info: { kind: 'journal', person: '홍길동', issues: [] },
    records: [{ date: '2026-11-01', start: '14:00', end: '15:00', content: '' }],
    text: '작성일 2026.11.30',
  };
  assert(
    review([h, e], ['홍길동'], '2026-11').corrections.some(
      (i) => i.field === '활동일자' && i.to === '20261101',
    ),
  );
  assert.equal(finalData([h, e], ['홍길동'], '김코디', '2026-11').rows[0].date, '2026-11-01');
  e.records[0].values[9] = ' ';
  assert(review([e], ['홍길동'], '2026-11').issues.some((i) => i.category === '소속 확인'));
  const other = record('홍길동', '멘토링 활동', '2026-11-03');
  other.values[9] = '다른소속';
  e.records[0].values[9] = '소속A';
  e.records.push(other);
  assert(
    review([e], ['홍길동'], '2026-11').issues.some(
      (i) => i.category === '소속 확인' && i.text.includes('서로 다릅니다'),
    ),
  );
});
test('blocked workbook does not reserve duplicate keys from its earlier valid rows', () => {
  const row = record('홍길동', '멘토링 활동'),
    bad = excel([row, record('미등록', '멘토링 활동')]),
    good = excel([row]);
  const result = partialFinalData([bad, good], ['홍길동'], '김코디', '2026-11');
  assert.equal(result.blocked.length, 1);
  assert.equal(result.fees[0].amount, 14000);
});

test('PDF split digits normalize only date and clock fields', () => {
  const text =
    '2026 . 11 . 03 ( 1 3 : 3 0 ~ 1 4 : 30 ) 내용 2026 . 11 . 10 ( 1 3 : 3 0 ~ 1 4 : 30 )';
  assert.deepEqual(
    parseJournalText(text).map(({ date, start, end }) => ({ date, start, end })),
    [
      { date: '2026-11-03', start: '13:30', end: '14:30' },
      { date: '2026-11-10', start: '13:30', end: '14:30' },
    ],
  );
  assert.equal(journalWritingDates('2026 . 11 . 3 0 . 담당자 : 검증')[0].date, '2026-11-30');
  assert.throws(() => parseJournalText('2026.11.03 (2 4 : 0 0 ~ 2 5 : 0 0)'));
});
test('PDF signature colon reading order and duplicate date punctuation', () => {
  const text = '2026. 11 . 30..\n담당자 검증 인 서명 : ( / )';
  assert.equal(journalWritingDates(text)[0].date, '2026-11-30');
  assert.match(journalWritingIssues(text, '2026-11')[0], /마침표.*2026\.11\.30/);
  assert.equal(journalWritingIssues(text.replace('30..', '30.'), '2026-11').length, 0);
  assert.equal(journalWritingDates('활동 내용 2026.11.30에 다시 만나기로 했다.').length, 0);
});

test('correction detail separates date, change and true journal activity basis', () => {
  const item = {
    person: '가멘토',
    field: '시작시간',
    from: '1520 ',
    to: '1520',
    date: '2026-11-17',
    source: '가멘토(11월).hwp',
    row: 1,
    sourceRow: 3,
  };
  const view = reviewDetailFields({ person: item.person, correction: item });
  assert.equal(view.heading, '가멘토');
  assert.deepEqual(
    view.fields.map((f) => f[0]),
    ['날짜', '수정 내용', '수정 기준'],
  );
  assert.equal(view.fields[0][1], '2026년 11월 17일');
  assert.match(view.fields[1][1], /시작 시간 앞뒤 공백 제거/);
  assert.match(view.fields[2][1], /가멘토\(11월\) 한글파일 활동 3번째/);
  const standard = reviewDetailFields({
    person: '김코디',
    correction: {
      ...item,
      field: '활동내용',
      from: '멘토링 활동(코디 활동)',
      to: '멘토링 활동(코디)',
      source: '활동 명칭 표준',
    },
  });
  assert.equal(standard.fields[2][1], '활동 명칭 표준');
  assert.match(standard.fields[1][1], /활동 내용 양식 수정/);
  assert(!standard.fields[2][1].includes('활동 1번째'));
});
test('review fields retain missing submissions and structure numbered activity concerns', () => {
  const absent = reviewDetailFields({
    person: '가멘토',
    category: '미제출',
    text: '엑셀일지 미제출',
  });
  assert.equal(absent.plain, '엑셀일지 미제출');
  assert.equal(absent.fields.length, 0);
  const activity = reviewDetailFields({
    person: '가멘토',
    category: '활동 확인 필요',
    text: '2026-11-17: 종료 시간이 시작 시간보다 이르거나 같습니다.',
  });
  assert(activity.numbered);
  assert.equal(activity.fields[0][1], '2026년 11월 17일');
  assert.equal(activity.fields[1][1], '시작 시간이 종료 시간보다 늦거나 같습니다.');
  const content = reviewDetailFields({
    person: '가멘토',
    category: '활동 확인 필요',
    text: '2026-11-17: 엑셀의 ‘체험활동’과 일지의 학습 내용을 확인해주세요.',
  });
  assert.equal(content.fields[1][0], '확인 사항');
  assert.match(content.fields[1][1], /체험활동.*대조해주세요.*문제 없을 시/);
  const blank = reviewDetailFields(
    {
      person: '가멘토',
      category: '빈 작성 칸',
      text: '가멘토(11월).hwp: 11월 28일 활동 다음에 있는 빈 작성 행: 비어 있는 작성 박스를 삭제해주세요.',
    },
    '2026-11',
  );
  assert.equal(blank.heading, '가멘토(11월) 한글파일');
  assert.equal(blank.fields[0][1], '2026년 11월 28일');
  assert.equal(blank.fields[2][0], '수정 양식');
  assert.equal(
    reviewDetailFields({ person: '가멘토', category: '소속 확인', text: '소속 확인 필요' })
      .fields[0][1],
    '확인 필요',
  );
});
test('reordered Excel corrections cite journal row rather than Excel row', () => {
  const e = excel([
    record('가멘토', '멘토링 활동', '2026-11-02'),
    record('가멘토', '멘토링 활동', '2026-11-01'),
  ]);
  e.info.person = '가멘토';
  e.file.name = '가멘토(11월).xlsx';
  e.records[0].values[6] = '1400 ';
  const j = {
    file: { name: '가멘토(11월).hwp' },
    info: { kind: 'journal', person: '가멘토', month: 11, issues: [] },
    records: [
      { date: '2026-11-01', start: '14:00', end: '15:00' },
      { date: '2026-11-02', start: '14:00', end: '15:00' },
    ],
  };
  const before = JSON.stringify([e, j]),
    result = reconcilePerformance([e, j], '2026-11'),
    c = result.corrections.find((c) => c.field === '시작시간');
  assert.equal(c.row, 1);
  assert.equal(c.sourceRow, 2);
  assert.match(reviewDetailFields({ person: '가멘토', correction: c }).fields[2][1], /활동 2번째/);
  assert.equal(JSON.stringify([e, j]), before);
});

test('writing-date correction format shows only the requested sample value', () => {
  const view = reviewDetailFields(
    {
      person: '가멘토',
      file: '가멘토(11월).hwp',
      category: '작성일 확인',
      text: '일지 작성일자를 읽지 못했습니다.',
    },
    '2026-11',
  );
  assert.equal(view.fields.find(([label]) => label === '수정 양식')[1], '2026.11.30');
  assert.equal(view.fields.find(([label]) => label === '날짜')[1], '확인 필요');
});

test('standard activity correction uses the same visible spaces as other changes', () => {
  const view = reviewDetailFields(
    {
      person: '가멘토',
      correction: {
        field: '활동내용',
        from: '  멘토링 활동',
        to: '멘토링 활동',
        source: '활동 명칭 표준',
        date: '2026-11-19',
      },
    },
    '2026-11',
  );
  const text = view.fields.find(([label]) => label === '수정 내용')[1];
  assert.equal(text, '활동 내용 양식 수정 - “__멘토링_활동” → “멘토링_활동”');
  assert.ok(!text.includes('_: 공백'));
});

test('short year and compact hour ranges require a matching unambiguous document year', () => {
  const text =
    '멘토링 활동일지 2026.3.31. 담당자: 예시\n26.3.14 (19-20)\n26.3.20 (2030-2130)\n26.3.29 (14-15)';
  assert.deepEqual(
    parseJournalText(text).map((r) => [r.date, r.start, r.end]),
    [
      ['2026-03-14', '19:00', '20:00'],
      ['2026-03-20', '20:30', '21:30'],
      ['2026-03-29', '14:00', '15:00'],
    ],
  );
  assert.throws(() => parseJournalText('26.3.14 (19-20)'));
  assert.throws(() => parseJournalText('2025.3.1 (19:00~20:00)\n26.3.14 (19-20)'), /네 자리/);
  assert.throws(() => parseJournalText('2025.3.31 담당자: 예시\n26.3.14 (19-20)'));
  assert.throws(() =>
    parseJournalText('2026.3.31 담당자: 예시\n2025.3.31 담당자: 예시\n26.3.14 (19-20)'),
  );
});

test('missing minutes remain an error even when another activity can be read', () => {
  assert.throws(() => parseJournalText('2026.03.07 (11:00 ~ 12: )'), /시간과 분/);
  assert.throws(
    () => parseJournalText('2026.03.07 (11:00~12:00)\n2026.03.14 (10:00 ~ 11: )'),
    /14일/,
  );
});

test('signature date tolerates a weekday suffix and a missing month-day dot without reading narrative dates', () => {
  assert.equal(journalWritingDates('2026. 04 . 30 . 목\n담당자: 예시')[0].date, '2026-04-30');
  assert.equal(journalWritingDates('2026.   6   30 .\n담당자: 예시')[0].date, '2026-06-30');
  assert.equal(journalWritingDates('학습 계획 2026. 6 30 준비')[0], undefined);
});

test('journal accepts a location between date and time and semicolon clock punctuation', () => {
  const rows = parseJournalText(
    '2026.09.07.\n멘티 자택\n20:00~21:00\n학습 내용\n2026.09.14.\n멘티 자택\n20:00~21:00',
  );
  assert.equal(rows.length, 2);
  assert.equal(rows[1].date, '2026-09-14');
  assert.equal(parseJournalText('2026.10.12 (20:00~21;00)')[0].end, '21:00');
  assert.throws(() => parseJournalText('2026.10.12 (20:00~21;99)'));
  assert.throws(() => parseJournalText('2026.09.07.\n학습을 진행했습니다\n20:00~21:00'));
});

test('a missing month-day separator immediately before activity hours is readable without accepting impossible dates', () => {
  assert.equal(parseJournalText('2026.08 24. (15:00~16:00)')[0].date, '2026-08-24');
  assert.throws(() => parseJournalText('2026.02 30. (15:00~16:00)'));
  assert.throws(() => parseJournalText('2026.08 24 계획 수립 15:00~16:00'));
});

test('실적 엑셀은 XML 제어문자와 원래의 이스케이프 표기를 구분한다', () => {
  const values = ['한글\u000b기관', '_x000B_', '줄\r\n바꿈\t문자', 'A&B<1>', '😃', '=1+2'];
  const xml = xlsxBodyXML([{ cells: values.map((v) => ({ v, t: 's' })) }]);
  for (const expected of [
    '한글_x000B_기관',
    '_x005F_x000B_',
    '줄_x000D_\n바꿈\t문자',
    'A&amp;B&lt;1&gt;',
    '😃',
    '=1+2',
  ])
    assert.ok(xml.includes(expected), expected);
  assert.ok(!xml.includes('<f>'));
});
