import test from 'node:test';
import assert from 'node:assert/strict';
import {
  submissionModel,
  submissionTasks,
  revisionSlots,
  revisionPlan,
  reviseFiles,
  revisionFeedback,
} from '../submission.mjs';
import {
  createFileIdentifier,
  review,
  carryoverStatus,
  parseJournalText,
  fileReadingStatus,
  reviewDetailFields,
  journalWritingIssues,
} from '../core.mjs';
import { summary, table } from '../components.mjs';

test('submission rates and review badges count people independently, not the number of issues', () => {
  const report = {
    status: [
      { person: '가예시', journal: true, excel: true },
      { person: '나코디', journal: false, excel: true },
      { person: '다예시', journal: true, excel: false },
      { person: '라예시', journal: true, excel: true },
    ],
    issues: [
      { person: '가예시', category: '작성일' },
      { person: '가예시', category: '파일명' },
      { person: '파일 확인', category: '파일명' },
    ],
  };
  const m = submissionModel(report, '나코디');
  assert.deepEqual(
    m.review.map((r) => r.name),
    ['가예시'],
  );
  assert.equal(m.missing.length, 1);
  assert.equal(m.byCategory.get('파일명').size, 2);
  assert.equal(m.rows[1].coordinator, true);
  assert.match(table(m.rows), /선택/);
  assert.match(summary(m.rows), /aria-valuenow="75"/);
  assert.match(table(m.rows), /나코디<span class="role">코디/);
});
test('empty submission, large list and untrusted labels render safely', () => {
  assert.match(summary([]), /aria-valuenow="0"/);
  assert.match(
    summary(Array.from({ length: 41 }, () => ({ h: true, x: true }))),
    /<progress max="41" value="41"/,
  );
  const html = table([{ name: '<script>"', id: 0, h: false, x: true, coordinator: false }]);
  assert.doesNotMatch(html, /<script>|class="role"/);
  assert.match(html, /&lt;script&gt;/);
});

function pendingTasks(files, issues, carryovers = [], confirmed = new Set()) {
  const status = [
    { person, journal: true, excel: true },
    { person: other, journal: false, excel: true },
  ];
  const { rows } = submissionModel({ status, issues, carryovers }, other, confirmed, target);
  return submissionTasks(rows, files, target, other);
}

test('할 일은 필수 자료가 빠진 사람만 표시하고 코디의 선택 제출은 제외한다', () => {
  const files = [source('나코디(11월).xlsx', target, other)];
  files[0].records[0].values[9] = '예시 소속';
  const report = review(files, [person, other], target, new Set(), other);
  const { rows } = submissionModel(report, other, new Set(), target);
  const tasks = submissionTasks(rows, files, target, other);
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].row.name, person);
  assert.match(tasks[0].text, /한글·PDF.*엑셀/);
  assert.ok(tasks[0].openFiles);
  assert.equal(tasks[0].slot, undefined);
});

test('엑셀 한 가지가 누락되면 원래 멘토와 월을 유지한 파일 추가만 제안한다', () => {
  const file = source('가멘토(11월).hwp');
  const [task] = pendingTasks(
    [file],
    [{ person, category: '미제출', text: '엑셀일지 미제출', missingKind: 'excel' }],
  );
  assert.equal(task.action, '엑셀 추가');
  assert.deepEqual(task.slot, { person, month: target, kind: 'excel' });
  assert.match(task.text, /11월 엑셀/);
});

test('작성일 문제는 해당 월의 한글 원본과 연결하고 대조·중복에는 교체 대상을 추측하지 않는다', () => {
  const file = source('가멘토(11월).hwp'),
    old = source('가멘토(10월).hwp', '2026-10');
  const excel = source('가멘토(11월).xlsx'),
    files = [old, file, excel];
  const issue = {
    person,
    file: file.file.name,
    category: '작성일 확인 필요',
    text: '작성일이 없습니다.',
  };
  const [task] = pendingTasks(files, [issue]);
  assert.equal(task.slot.original, file);
  assert.equal(task.action, '한글 수정본 교체');
  for (const otherIssue of [
    { ...issue, comparisonFiles: [file.file.name, excel.file.name] },
    { ...issue, category: '중복 제출' },
    { ...issue, relatedFile: old.file.name },
  ]) {
    const [ambiguous] = pendingTasks(files, [otherIssue]);
    assert.equal(ambiguous.slot, undefined);
    assert.equal(ambiguous.action, '내용 확인');
  }
});

test('승인한 이월은 할 일에서 제외하고 다른 오류가 있으면 계속 표시한다', () => {
  const candidate = { month: '2026-10', key: 'key', person, journals: [], excelCount: 1 };
  const confirmed = new Set(['key']);
  const [check] = pendingTasks([], [], [candidate]);
  assert.ok(check.carry);
  assert.match(check.text, /10월/);
  assert.deepEqual(pendingTasks([], [], [candidate], confirmed), []);
  const issue = { person, category: '활동 확인 필요', text: '시간 불일치' };
  const [multiple] = pendingTasks([], [issue], [candidate]);
  assert.match(multiple.text, /시간 불일치.*10월 이월/);
  assert.equal(pendingTasks([], [issue], [candidate], confirmed).length, 1);
});

const person = '가멘토',
  other = '나코디',
  target = '2026-11',
  identify = createFileIdentifier([person, other]);
function source(name, month = target, owner = person) {
  const file = { name },
    date = month + '-12';
  const records = [
    {
      date,
      person: owner,
      start: '14:00',
      end: '15:00',
      activity: '멘토링 활동',
      values: [],
      content: '',
    },
  ];
  return { file, records, info: identify(name, [date]), text: date + ' (14:00~15:00)' };
}
const slots = (files, owner = person) => revisionSlots(files, owner, target);
const apply = (files, slot, f) => reviseFiles(files, slot, f, target, identify);

test('미제출 파일을 지정한 멘토에게 추가하면 즉시 같은 달 제출 기준을 충족한다', () => {
  const journal = source('가멘토(11월).hwp'),
    files = [journal];
  const slot = slots(files)[0];
  assert.equal(slot.kind, 'excel');
  assert.equal(slot.original, undefined);
  const { updated } = apply(files, slot, source('활동일지.xlsx'));
  assert.equal(updated[1].override, person);
  assert.equal(updated[1].info.canonical, '가멘토(11월).xlsx');
  assert.equal(review(updated, [person], target).status[0].complete, true);
  assert.equal(files.length, 1);
});

test('동일 파일명과 확장자를 바꾼 수정본 모두 선택한 원본만 대체한다', () => {
  const pdf = source('가멘토(11월).pdf'),
    excel = source('가멘토(11월).xls');
  const files = [
    pdf,
    excel,
    source('가멘토(10월).xls', '2026-10'),
    source('나코디(11월).xls', target, other),
  ];
  const slot = slots(files).find((s) => s.original === excel);
  for (const name of [excel.file.name, '가멘토 (11월)(1).xls', '가멘토(11월).xlsx']) {
    const file = source(name);
    const { updated } = apply(files, slot, file);
    assert.equal(updated.length, files.length);
    assert.equal(updated[1].file, file.file);
    assert.equal(files[1], excel);
    for (const i of [0, 2, 3]) assert.equal(updated[i], files[i]);
  }
});

test('잘못된 종류·담당자·연월·읽기 실패 시 교체 전 파일을 보호한다', () => {
  const original = source('가멘토(11월).xls'),
    files = [original];
  const slot = slots(files).find((s) => s.original === original);
  const previous = JSON.stringify(files);
  for (const [file, reason] of [
    [source('가멘토(11월).pdf'), /XLS/],
    [source('나코디(11월).xls'), /나코디/],
    [source('가멘토(11월).xls', target, other), /나코디/],
    [source('가멘토(10월).xls', '2026-10'), /11월 파일/],
    [source('가멘토(11월).xls', '2025-11'), /2025년/],
    [source('가멘토(11월).xls', '2026-10'), /파일명/],
    [{ ...original, error: '읽기 실패' }, /읽기 실패/],
  ])
    assert.throws(() => apply(files, slot, file), reason);
  const mixed = source(original.file.name);
  mixed.records.push(...source(original.file.name, '2026-10').records);
  assert.throws(() => apply(files, slot, mixed), /한 달/);
  assert.equal(JSON.stringify(files), previous);
});

test('관련 파일을 우선 표시하고 이월 누락 보완 후에는 별도로 이월 확인을 받는다', () => {
  const files = [source('가멘토(11월).pdf'), source('가멘토(10월).xls', '2026-10')];
  const issues = [{ text: '가멘토(10월).xls: 파일 확인' }];
  assert.deepEqual(
    revisionSlots(files, person, target, issues, { focused: true }).map((s) => s.original),
    [files[1]],
  );
  const slot = slots(files).find((s) => s.kind === 'journal' && s.month === '2026-10');
  assert(carryoverStatus(review(files, [person], target).carryovers[0], other).blocked);
  const { updated } = apply(files, slot, source('가멘토(10월).hwpx', '2026-10'));
  const report = review(updated, [person], target);
  assert(!carryoverStatus(report.carryovers[0], other).blocked);
  assert(report.issues.some((i) => i.category === '이월 제출 확인 필요'));
  assert.equal(report.status[0].complete, false);
});

test('담당자 미지정 파일은 수정된 이름으로 연결하고 같은 달 기존 자료와 충돌하면 보존한다', () => {
  const f = source('일지(11월).xlsx'),
    files = [f];
  const slot = revisionSlots(files, '', target, [
    { text: '일지(11월).xlsx: 담당 멘토를 선택해주세요.' },
  ])[0];
  assert.throws(() => apply(files, slot, f), /이름/);
  const correction = source('가멘토(11월).xlsx');
  assert.equal(apply(files, slot, correction).person, person);
  assert.throws(() => apply([f, source('가멘토(11월).xls')], slot, correction), /이미 등록/);
});

test('공유 실적을 개인 파일로 덮어쓰거나 한글 원본으로 PDF 최종본을 중복 생성할 수 없다', () => {
  const shared = source('나코디(11월)_실적.xlsx', target, other);
  shared.records.push(...source('가멘토(11월).xls').records);
  const files = [shared, source('가멘토(11월).hwp'), source('가멘토(11월).pdf')];
  const options = slots(files);
  assert.throws(
    () =>
      apply(
        files,
        options.find((s) => s.shared),
        source('가멘토(11월).xls'),
      ),
    /통합 실적/,
  );
  const slot = options.find((s) => s.original === files[1]);
  assert.throws(() => apply(files, slot, source('가멘토(11월).pdf')), /이미 등록/);
  const { updated } = apply(files, slot, source('가멘토(11월).hwpx'));
  assert.equal(updated[2], files[2]);
});

test('달력상 존재하지 않는 일자는 작성일과 활동일 모두 거부하고 실제 월말을 안내한다', () => {
  for (const [month, day, last] of [
    ['2026-11', 31, 30],
    ['2026-04', 31, 30],
    ['2026-02', 29, 28],
    ['2024-02', 30, 29],
    ['2100-02', 29, 28],
    ['2000-02', 30, 29],
  ]) {
    const bad = month + '-' + day;
    const message = journalWritingIssues('작성일 ' + bad, month)[0];
    assert.match(message, /존재하지 않는 날짜/);
    assert.ok(message.includes(last + '일까지'));
    assert.throws(
      () => parseJournalText(bad + ' (14:00~15:00)'),
      (e) => e.problem?.kind === 'invalid-date' && e.message.includes(last + '일까지'),
    );
    assert.deepEqual(journalWritingIssues('작성일 ' + month + '-' + last, month), []);
  }
  for (const d of ['2026.00.01', '2026.13.01', '2026.11.00', '20261131', '2026년 11월 31일']) {
    assert.match(journalWritingIssues('작성일 ' + d, target)[0], /존재하지 않는 날짜/);
  }
  assert.deepEqual(journalWritingIssues('작성일 2026.12.07', target), []);
  assert.equal(journalWritingIssues('작성일 2026.12.08', target).length, 1);
});

test('11월 31일 서명란은 업로드부터 경고하고 같은 이름의 수정본으로 교체하면 해당 경고만 없어진다', () => {
  const journal = source('가멘토(11월).hwp'),
    excel = source('가멘토(11월).xlsx');
  excel.records[0].values[9] = '소속';
  journal.text += '\n2026. 11 .  31 . \n  담당자:  예 시 (인 또는 서명)';
  const corrected = {
    ...journal,
    file: { ...journal.file },
    text: journal.text.replace('31', '30'),
  };
  const files = [journal, excel],
    slot = slots(files).find((s) => s.original === journal);
  const check = (list) => review(list, [person], target);
  const before = check(files);
  assert.equal(before.issues.length, 1);
  const status = fileReadingStatus(journal);
  assert.equal(status.label, '읽기 완료');
  assert.equal(status.statusText, '읽기 완료');
  assert.doesNotMatch(status.statusText, /이상없음|2026/);
  assert.equal(submissionModel(before, other).review.length, 1);
  const fields = new Map(reviewDetailFields(before.issues[0], target).fields);
  assert.match(fields.get('미흡 사항'), /11월 31일.*존재하지 않는 날짜.*30일까지/);
  assert.equal(fields.get('수정 양식'), '2026.11.30');
  assert.equal(revisionFeedback(before.issues, person, journal).error, true);
  const { updated } = apply(files, slot, corrected);
  assert.equal(updated.length, 2);
  assert.equal(fileReadingStatus(updated[0]).label, '읽기 완료');
  const after = check(updated);
  assert.deepEqual(after.issues, []);
  assert.equal(submissionModel(after, other).review.length, 0);
  assert.match(revisionFeedback(after.issues, person, corrected).text, /이상 없음/);
  assert.match(
    revisionFeedback(check([corrected]).issues, person, corrected).text,
    /엑셀일지 미제출/,
  );
  const pdf = source('가멘토(11월).pdf');
  pdf.text = journal.text;
  const mixed = check([...updated, pdf]);
  assert.equal(mixed.issues.length, 1);
  assert.match(revisionFeedback(mixed.issues, person, corrected).text, /PDF파일 작성일 확인 필요/);
});

test('한글 활동일과 작성일이 모두 잘못된 경우 두 오류를 구분한다', () => {
  const journal = source('가멘토(11월).hwpx');
  journal.text = '2026.11.31 (15:00~16:00)\n작성일 2026년 11월 31일';
  journal.records = [];
  try {
    parseJournalText(journal.text);
  } catch (e) {
    journal.error = e.message;
    journal.problem = e.problem;
  }
  assert.equal(fileReadingStatus(journal).statusText, '읽기 완료');
  const issues = review([journal], [person], target).issues;
  const activity = issues.find((i) => i.category === '분석 오류');
  assert.match(reviewDetailFields(activity, target).entryTitle, /활동일 오류.*31일/);
  assert.ok(issues.some((i) => i.category === '작성일 확인 필요' && i.text.includes('31일')));
});

test('작성일 오류가 있는 원본만 우선 배치하고 동월 PDF 및 이월 한글과 구분한다', () => {
  const old = source('가멘토(10월).hwp', '2026-10'),
    pdf = source('가멘토(11월).pdf');
  const book = source('가멘토(11월).xlsx'),
    hwp = source('가멘토 (11월)(1).hwp');
  const files = [old, book, pdf, hwp];
  const issue = {
    person,
    category: '작성일 확인 필요',
    text: hwp.file.name + ': 작성일을 확인해주세요.',
  };
  const plan = revisionPlan(slots(files), [issue], target, other);
  const first = plan.rows[0];
  assert.equal(first.slot.original, hwp);
  assert.equal(first.state, 'repair');
  assert.equal(first.type, '한글');
  assert.deepEqual(plan.links.get(issue).rows, [first]);
  assert.equal(plan.rows.filter((r) => r.state === 'repair').length, 1);
  assert.equal(plan.rows.find((r) => r.slot.original === old).state, 'normal');
  assert.equal(plan.rows.find((r) => r.slot.original === pdf).type, 'PDF');
  const corrected = source('가멘토(11월).hwp');
  assert.equal(
    revisionFeedback([], person, corrected, hwp, [issue]).resolved,
    '작성일 오류 해결 완료',
  );
  const unresolved = { ...issue, file: corrected.file.name };
  assert.ok(!revisionFeedback([unresolved], person, corrected, hwp, [issue]).resolved);
  assert.ok(!revisionFeedback([], person, corrected, old, [issue]).resolved);
});
test('대조가 필요한 원본 양쪽을 연결하고 별도 오류가 있는 파일만 수정 대상으로 강조한다', () => {
  const journal = source('가멘토(11월).pdf'),
    book = source('가멘토(11월).xlsx');
  const files = [journal, book, source('가멘토(10월).xlsx', '2026-10')];
  const mismatch = {
    person,
    category: '활동 확인 필요',
    file: book.file.name,
    relatedFile: journal.file.name,
    text: '시간 불일치',
  };
  const focused = revisionSlots(files, person, target, [mismatch], { focused: true });
  const compare = revisionPlan(focused, [mismatch], target, other);
  assert.deepEqual(
    compare.rows.map((r) => r.state),
    ['compare', 'compare'],
  );
  assert.equal(compare.links.get(mismatch).rows.length, 2);
  const specific = { person, category: '분석 오류', file: book.file.name };
  for (const issues of [
    [specific, mismatch],
    [mismatch, specific],
  ]) {
    const plan = revisionPlan(slots(files), issues, target, other);
    assert.equal(plan.rows[0].slot.original, book);
    assert.equal(plan.rows[0].state, 'repair');
    assert.equal(plan.links.get(specific).rows.length, 1);
    assert.equal(plan.links.get(mismatch).state, 'compare');
    assert.equal(plan.rows.find((r) => r.slot.original === journal).state, 'compare');
  }
});
test('한글 원본과 PDF 간 불일치는 엑셀을 포함하지 않고 두 파일에 연결한다', () => {
  const hwp = source('가멘토(11월).hwp'),
    pdf = source('가멘토(11월).pdf');
  hwp.records[0].start = '13:30';
  const files = [source('가멘토(11월).xlsx'), hwp, pdf];
  const issue = review(files, [person], target).issues.find((i) => i.text.includes('PDF가 최종본'));
  const plan = revisionPlan(
    revisionSlots(files, person, target, [issue], { focused: true }),
    [issue],
    target,
    other,
  );
  assert.deepEqual(
    plan.rows.map((r) => r.type),
    ['한글', 'PDF'],
  );
  assert.ok(plan.rows.every((r) => r.state === 'compare'));
});
test('미제출은 해당 월의 추가 칸만 연결하고 코디의 선택 제출 칸은 강조하지 않는다', () => {
  const files = [source('가멘토(10월).xls', '2026-10')];
  const issues = review(files, [person, other], target, new Set(), other).issues.filter(
    (i) => i.category === '미제출',
  );
  for (const who of [person, other]) {
    const mine = issues.filter((i) => i.person === who);
    const plan = revisionPlan(slots(files, who), mine, target, other);
    assert.equal(plan.links.size, who === person ? 2 : 1);
    for (const issue of mine) {
      const rows = plan.links.get(issue).rows;
      assert.equal(rows.length, 1);
      assert.equal(rows[0].slot.month, target);
      assert.equal(rows[0].slot.kind, issue.missingKind);
      assert.equal(rows[0].slot.original, undefined);
    }
    if (who === other)
      assert.equal(plan.rows.find((r) => r.slot.kind === 'journal').state, 'optional');
  }
});

test('한 행에 누락과 구체적인 오류를 함께 표시하고 팝업과 같은 기준으로 개수를 센다', () => {
  const empty = (n) => ({
    person,
    category: '빈 작성 칸',
    file: '가멘토(11월).hwp',
    text: '활동 ' + n + '번째 빈 작성 칸: 내용을 작성해주세요.',
  });
  const issues = [
    { person, category: '미제출', missingKind: 'excel', text: '엑셀일지 미제출' },
    {
      person,
      category: '작성일 확인 필요',
      text: '작성일로 적힌 2026년 11월 31일은 존재하지 않는 날짜입니다.',
    },
    empty(1),
    empty(2),
    empty(2),
    {
      person,
      category: '활동 확인 필요',
      text: '2026-11-02: 시간 불일치 — 일지 10:00~11:00 / 엑셀 09:00~10:00',
    },
    { person, category: '활동 확인 필요', text: '2026-11-11: 같은 날짜의 활동이 여러 건입니다.' },
  ];
  const model = submissionModel(
    { status: [{ person, journal: true, excel: false }], issues },
    other,
    new Set(),
    target,
  );
  assert.equal(model.review.length, 0);
  assert.equal(model.missing.length, 1);
  const items = model.rows[0].findings;
  assert.deepEqual(
    items.map((f) => f.label),
    ['파일 누락', '작성일 오류', '빈 작성 칸 2건', '시간 불일치', '활동일 중복'],
  );
  assert.deepEqual(items[3].issues, [issues[5]]);
  const html = table(model.rows);
  assert.match(html, /빈 작성 칸 2건/);
  assert.doesNotMatch(html, /이상 없음/);
});

test('확인 전·후 이월 자료는 연월별로 한 번만 표시하고 이월 반영 후 다시 열 수 있다', () => {
  const carryovers = [
    { person, key: 'prev', month: '2025-10' },
    { person, key: 'cur', month: '2026-10' },
  ];
  const status = [{ person, journal: true, excel: true }];
  const issues = [{ person, category: '이월 제출 확인 필요', text: '10월 이월' }];
  const m = submissionModel({ status, carryovers, issues }, other, new Set(['prev']), target);
  assert.equal(m.review.length, 1);
  assert.deepEqual(
    m.rows[0].findings.map((f) => f.label),
    ['2025년 10월 이월 반영됨', '10월 이월 확인'],
  );
  const applied = submissionModel(
    { status, carryovers, issues: [] },
    other,
    new Set(['prev', 'cur']),
    target,
  );
  assert.equal(applied.review.length, 0);
  assert.equal(applied.rows[0].findings.length, 2);
  assert.ok(applied.rows[0].findings.every((f) => f.applied));
  assert.match(table(applied.rows), /carry-applied/);
});

test('명단 밖의 자료는 인원 집계에서 제외하고 원본 파일과 이월 내용을 각각 유지한다', () => {
  const unassigned = ['미지정A.hwp', '미지정B.xlsx'].map((file) => ({
    file,
    category: '파일명 확인 필요',
    person: '파일 확인',
    text: '담당 멘토를 선택해주세요.',
  }));
  const carry = { person: '명단밖', month: '2026-10', key: 'outside' };
  const m = submissionModel(
    {
      status: [{ person, journal: true, excel: true }],
      carryovers: [carry],
      issues: [
        ...unassigned,
        { person: '명단밖', category: '이월 제출 확인 필요', text: '10월 이월' },
      ],
    },
    other,
  );
  assert.deepEqual(
    m.unassigned.map((r) => r.file),
    ['미지정A.hwp', '미지정B.xlsx', ''],
  );
  assert.equal(m.unassigned[0].findings[0].issues[0], unassigned[0]);
  assert.equal(m.unassigned[2].findings[0].carry, carry);
  assert.equal(m.review.length, 0);
  assert.equal(m.rows.length, 1);
  assert.match(table(m.rows), /이상 없음/);
  assert.doesNotMatch(table([{ ...m.rows[0], findings: [{ label: '<img src=x>' }] }]), /<img/);
});

test('작성일 추출 결과를 다시 써도 원문 변경과 마지막 활동일을 재검사한다', () => {
  const file = source(person + '(11월).hwp');
  const dates = () =>
    review([file], [person], target).issues.filter((i) => i.category === '작성일 확인 필요');
  file.text += '\n작성일 2026.11.31';
  assert.equal(fileReadingStatus(file).statusText, '읽기 완료');
  assert.match(dates()[0].text, /31일/);
  file.text = file.text.replace('11.31', '11.15');
  assert.deepEqual(dates(), []);
  assert.doesNotMatch(fileReadingStatus(file).statusText, /작성일 오류/);
  file.records[0].date = '2026-11-16';
  assert.match(dates()[0].text, /마지막 활동일 11월 16일/);
  file.text = file.text.replace('11.15', '11.31');
  assert.equal(fileReadingStatus(file).statusText, '읽기 완료');
});

test('제출 표는 첫 표시와 부분 갱신에 필요한 접근성 역할을 함께 생성한다', () => {
  const html = table([
    { id: 0, name: person, h: true, x: true },
    { id: 1, name: other, h: false, x: false },
  ]);
  assert.match(html, /<table role="table"/);
  assert.equal((html.match(/role="rowgroup"/g) || []).length, 2);
  assert.equal((html.match(/role="columnheader"/g) || []).length, 6);
  assert.equal((html.match(/role="row"/g) || []).length, 3);
  assert.equal((html.match(/role="cell"/g) || []).length, 12);
});
