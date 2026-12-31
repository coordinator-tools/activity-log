import {
  ALLOWED,
  calendarIssue,
  detailIssue,
  reviewDetailFields,
  ext,
  expandConsolidatedExcels,
  isConsolidatedExcel,
  journalMonth,
  norm,
} from './core.mjs?v=2.8.3';
import { findCanonicalDuplicate } from './upload-queue.mjs?v=06-11';
import { isComplete, icon, summary, renderTable, findingButtons } from './components.mjs?v=2.8.3';

// Match by the actual upload name, never by the shortened title in the UI.
function issueSources(issue) {
  return [
    ...new Set(
      [detailIssue(issue).file, issue.relatedFile, ...(issue.comparisonFiles || [])].filter(
        Boolean,
      ),
    ),
  ];
}

// Keep a reference to the actual upload, including files excluded by review.
// Virtual rows of a shared workbook are never individual replacement targets.
export function revisionSlots(files, person, target, issues = [], { focused = false } = {}) {
  const related = new Set(issues.flatMap(issueSources));
  const months = new Map();
  if (person) months.set(target, []);
  for (const original of files) {
    const shared = isConsolidatedExcel(original);
    for (const f of shared ? expandConsolidatedExcels([original]) : [original]) {
      if (person && f.info.person !== person) continue;
      if (!person && (f.info.person || !related.has(f.file.name))) continue;
      const actual = journalMonth(f, target);
      const named = journalMonth({ info: f.info }, target);
      // A wrong-month Excel may have no rows left in the submission roster.
      const wrongExcelMonth = f.info.kind === 'excel' && named && +actual.slice(5) !== f.info.month;
      const month = wrongExcelMonth ? named : actual || named || target;
      if (!months.has(month)) months.set(month, []);
      months.get(month).push({ person, month, kind: f.info.kind, original, shared });
    }
  }
  const slots = [];
  for (const [month, items] of months) {
    if (person && month <= target) {
      for (const kind of ['journal', 'excel']) {
        if (!items.some((item) => item.kind === kind)) items.push({ person, month, kind });
      }
    }
    slots.push(...items.sort((a, b) => Number(!!a.original) - Number(!!b.original)));
  }
  // From a specific finding, keep other months out of the way of its details.
  const matches = slots.filter((s) => related.has(s.original?.file.name));
  if (focused && matches.length) return matches;
  return slots;
}

export const revisionExtensions = (kind) =>
  ALLOWED.filter((x) => ['xls', 'xlsx'].includes(x) === (kind === 'excel'));
export function checkRevisionType(slot, name) {
  const allowed = revisionExtensions(slot.kind);
  if (!allowed.includes(ext(name)))
    throw Error(allowed.join(', ').toUpperCase() + ' 파일을 선택해주세요.');
}

// Build a new list only after checking the replacement. The old upload stays
// available if reading, identification or validation fails.
export function reviseFiles(files, slot, candidate, target, identify) {
  const { original, kind, month } = slot;
  checkRevisionType(slot, candidate.file.name);
  if (original && !files.includes(original))
    throw Error('파일 목록이 바뀌었습니다. 일지 검토에서 다시 선택해주세요.');
  if (candidate.error)
    throw Error(
      candidate.problem?.kind === 'source-unavailable'
        ? '파일을 열 수 없습니다. 기기에 저장한 뒤 다시 선택해주세요.'
        : candidate.error,
    );
  if (!candidate.records.length)
    throw Error('활동 기록을 찾지 못했습니다. 수정한 파일을 확인해주세요.');
  if (slot.shared || isConsolidatedExcel(candidate))
    throw Error('통합 실적 파일은 일지 파일 단계에서 관리해주세요.');
  const person = slot.person || candidate.info.person;
  if (!person) throw Error('파일명에 등록한 멘토 이름을 넣어주세요.');
  if (candidate.info.person && candidate.info.person !== person)
    throw Error(candidate.info.person + ' 파일입니다. ' + person + ' 파일을 선택해주세요.');
  if (kind === 'excel') {
    const other = candidate.records.find((r) => r.person && norm(r.person) !== norm(person));
    if (other)
      throw Error(
        '엑셀에 ‘' + other.person + '’의 실적이 있습니다. ' + person + ' 파일을 확인해주세요.',
      );
  }
  const actual = journalMonth(candidate, target);
  if (!candidate.records.some((r) => r.date))
    throw Error('활동일을 읽지 못했습니다. 원본의 활동 날짜를 확인해주세요.');
  if (!actual) {
    const months = [
      ...new Set(candidate.records.filter((r) => r.date).map((r) => r.date.slice(0, 7))),
    ];
    throw Error(
      months.join(', ') + ' 활동이 섞여 있습니다. 한 달의 활동만 담긴 파일을 선택해주세요.',
    );
  }
  if (candidate.info.month !== +actual.slice(5))
    throw Error(
      '파일명은 ' +
        candidate.info.month +
        '월이지만 활동은 ' +
        Number(actual.slice(5)) +
        '월입니다. 파일명과 활동일을 확인해주세요.',
    );
  const expected = month > target ? target : month;
  // When repairing a filename/content mismatch, either the filename or the
  // recorded month may be the typo. A normal slot accepts exactly one month.
  const validMonths = new Set([expected]);
  if (original) {
    const oldMonth = journalMonth(original, target);
    if (oldMonth && original.info.month && Number(oldMonth.slice(5)) !== original.info.month) {
      validMonths.add(oldMonth);
      validMonths.add(journalMonth({ info: original.info }, target));
    }
  }
  if (actual > target || !validMonths.has(actual))
    throw Error(
      actual.replace('-', '년 ') +
        '월 활동입니다. ' +
        expected.replace('-', '년 ') +
        '월 파일을 선택해주세요.',
    );
  const replacement = { ...candidate };
  if (!candidate.info.person) {
    replacement.override = person;
    replacement.info = identify(
      candidate.file.name,
      candidate.records.map((r) => r.date),
      person,
    );
  }
  const conflict = revisionSlots(files, person, target).some((other) => {
    if (
      !other.original ||
      other.original === original ||
      other.kind !== kind ||
      other.month !== actual
    )
      return false;
    // A single HWP source and a single PDF final may coexist.
    if (kind === 'excel' || !original) return true;
    return (other.original.info.extension === 'pdf') === (replacement.info.extension === 'pdf');
  });
  if (conflict || findCanonicalDuplicate(files, replacement.info, original))
    throw Error('같은 달에 이미 등록된 파일입니다. 해당 파일의 수정본 교체를 선택해주세요.');
  const updated = files.slice();
  if (original) updated[updated.indexOf(original)] = replacement;
  else updated.push(replacement);
  return { updated, person, month: actual };
}

// One slot may have several findings. A comparison never overrides a
// definite repair, and may not nominate either file as the wrong one.
export function revisionPlan(slots, issues, target, coordinator) {
  const rows = slots.map((slot) => {
    const { kind, original, person } = slot;
    const optional = !original && kind === 'journal' && person === coordinator;
    const type =
      kind === 'excel'
        ? '엑셀'
        : !original
          ? '한글·PDF'
          : ext(original.file.name) === 'pdf'
            ? 'PDF'
            : '한글';
    return { slot, type, state: original ? 'normal' : optional ? 'optional' : 'missing' };
  });
  const links = new Map();
  for (const issue of issues) {
    const sources = issueSources(issue);
    const matches = rows.filter(({ slot }) =>
      slot.original
        ? sources.includes(slot.original.file.name)
        : issue.missingKind === slot.kind && slot.month === target,
    );
    if (!matches.length) continue;
    const compare = !!issue.comparisonFiles || sources.length > 1 || matches.length > 1;
    const state = issue.missingKind ? 'missing' : compare ? 'compare' : 'repair';
    for (const row of matches) if (row.state !== 'repair') row.state = state;
    links.set(issue, { state, rows: matches });
  }
  const rank = { repair: 0, missing: 1, compare: 2, normal: 3, optional: 4 };
  rows.sort((a, b) => rank[a.state] - rank[b.state]);
  return { rows, links };
}

// Explain the rechecked result, including findings on a different file.
// A bad Excel date may already have been corrected by reconciliation.
export function revisionFeedback(issues, person, candidate, original, previous = []) {
  const remaining = issues.filter((i) => i.person === person).map(detailIssue);
  // Only announce resolution for a finding on the replaced upload. Other
  // months and a coexisting HWP/PDF can still have the same category.
  const prior = original
    ? previous.filter((i) => issueSources(i).includes(original.file.name))
    : [];
  const current = remaining.filter((i) => issueSources(i).includes(candidate.file.name));
  let resolved = '';
  if (
    prior.some((i) => i.category === '작성일 확인 필요') &&
    !current.some((i) => i.category === '작성일 확인 필요')
  )
    resolved = '작성일 오류 해결 완료';
  else if (prior.length && !current.length)
    resolved = prior.some((i) => i.category === '빈 작성 칸')
      ? '빈 작성 칸 수정 완료'
      : !remaining.length
        ? '파일 오류 해결 완료'
        : '';
  if (!remaining.length) return { text: '재검토 결과 이상 없음', error: false, resolved };
  const invalid = calendarIssue(candidate);
  if (
    invalid &&
    remaining.some((i) => i.file === candidate.file.name && i.text.includes(invalid.reason))
  )
    return { text: invalid.field + ' 오류 · ' + invalid.reason, error: true };
  const reasons = [
    ...new Set(
      remaining.map((i) => {
        if (i.category === '미제출') return i.text;
        if (i.relatedFile || i.comparisonFiles) return '파일 비교 필요';
        return i.title && i.file !== candidate.file.name ? i.title + ' ' + i.category : i.category;
      }),
    ),
  ];
  const more = reasons.length > 2 ? ' 외 ' + (reasons.length - 2) + '종' : '';
  return {
    text: '남은 확인 사항 · ' + reasons.slice(0, 2).join(', ') + more,
    error: false,
    resolved,
  };
}

export function groupedDetails(issues, target, plain, reviewMode) {
  const grouped = new Map(),
    seenByHeading = new Map();
  for (const raw of issues) {
    const view = plain
      ? { heading: raw.person, plain: raw.text, fields: [] }
      : reviewDetailFields(raw, target);
    view.isCorrection = !!raw.correction;
    if (reviewMode) {
      view.category = raw.category;
      view.person = raw.person;
    }
    if (!grouped.has(view.heading)) {
      grouped.set(view.heading, []);
      seenByHeading.set(view.heading, new Set());
    }
    const seen = seenByHeading.get(view.heading),
      key = JSON.stringify([view, raw.comparisonFiles]);
    if (!seen.has(key)) {
      seen.add(key);
      if (reviewMode) view.issue = raw;
      grouped.get(view.heading).push(view);
    }
  }
  return grouped;
}

// Summaries use existing findings only. A general activity check can refer
// to dates, missing records or content as well as a time mismatch.
function findingLabel(issue) {
  const { category, text = '' } = issue;
  if (category === '작성일 확인 필요')
    return text.includes('확인할 수 없습니다') ? '작성일 확인' : '작성일 오류';
  if (category === '활동 월 확인 필요') return '활동 월 불일치';
  if (category === '활동 확인 필요') {
    if (text.includes('시간 불일치')) return '시간 불일치';
    if (text.includes('오전·오후')) return '오전·오후 확인';
    if (text.includes('종료 시간이 시작 시간')) return '시간 순서 오류';
    if (text.includes('활동 기록이 없습니다')) return '활동 기록 누락';
    if (text.includes('같은 날짜의 활동')) return '활동일 중복';
    if (text.includes('학습 내용')) return '활동 내용 확인';
    if (issue.rangeMismatch) return '활동일 확인';
  }
  return category.replace(/ 확인 필요$/, ' 확인');
}

function findingsFor(issues, carryovers, confirmed, target) {
  const groups = new Map();
  for (const issue of issues) {
    if (issue.category === '이월 제출 확인 필요') continue;
    const label = findingLabel(issue);
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(issue);
  }
  const results = [];
  const missing = groups.get('미제출');
  if (missing) {
    results.push({ label: '파일 누락', missing: true, issues: missing });
    groups.delete('미제출');
  }
  for (const [label, items] of groups) {
    // One popup entry may cover several Excel rows or repeated diagnostics.
    const count =
      items.length === 1
        ? 1
        : [...groupedDetails(items, target, false, true).values()].flat().length;
    results.push({ label: label + (count > 1 ? ' ' + count + '건' : ''), issues: items });
  }
  for (const c of carryovers) {
    const applied = confirmed.has(c.key);
    const month =
      (target && target.slice(0, 4) === c.month.slice(0, 4) ? '' : c.month.slice(0, 4) + '년 ') +
      Number(c.month.slice(5)) +
      '월';
    results.push({ label: month + ' 이월 ' + (applied ? '반영됨' : '확인'), carry: c, applied });
  }
  return results;
}

export function submissionModel(report, coordinator, confirmed = new Set(), target = '') {
  const byPerson = new Map(),
    byCategory = new Map(),
    carryByPerson = new Map();
  const owners = new Set(report.status.map((s) => s.person));
  const outside = new Map();
  // A workbook can also contain people outside this month's roster.
  function extra(person, file = '') {
    const key = JSON.stringify([person, file]);
    if (!outside.has(key)) outside.set(key, { name: person, file, issues: [], carryovers: [] });
    return outside.get(key);
  }
  for (const issue of report.issues) {
    const { person, category } = issue;
    if (!byPerson.has(person)) byPerson.set(person, []);
    byPerson.get(person).push(issue);
    if (!byCategory.has(category)) byCategory.set(category, new Map());
    const group = byCategory.get(category);
    if (!group.has(person)) group.set(person, []);
    group.get(person).push(issue);
    if (!owners.has(person) && category !== '이월 제출 확인 필요') {
      const owner = person === '파일 확인' ? '' : person || '';
      extra(owner, detailIssue(issue).file).issues.push(issue);
    }
  }
  for (const c of report.carryovers || []) {
    if (!owners.has(c.person)) {
      extra(c.person).carryovers.push(c);
      continue;
    }
    if (!carryByPerson.has(c.person)) carryByPerson.set(c.person, []);
    carryByPerson.get(c.person).push(c);
  }
  const rows = report.status.map(({ person, journal, excel }, id) => {
    const carryovers = carryByPerson.get(person) || [];
    const findings = findingsFor(byPerson.get(person) || [], carryovers, confirmed, target);
    return {
      id,
      name: person,
      coordinator: person === coordinator,
      h: journal,
      x: excel,
      issue: byPerson.has(person),
      findings,
      carryovers,
    };
  });
  const unassigned = [...outside.values()];
  for (const item of unassigned)
    item.findings = findingsFor(item.issues, item.carryovers, confirmed, target);
  const missing = rows.filter((r) => !isComplete(r));
  const review = rows.filter((r) => isComplete(r) && r.issue);
  return { rows, missing, review, byPerson, byCategory, unassigned };
}

// A single clear target can go straight to the file picker. Ambiguous
// comparisons and shared workbooks must still go through the full review.
export function submissionTasks(rows, files, target, coordinator) {
  const tasks = [];
  const month = Number(target.slice(5)) + '월';
  for (const row of rows) {
    const pending = row.findings.filter((f) => !f.applied);
    if (!pending.length) continue;
    const issues = pending.flatMap((f) => f.issues || []);
    const task = { row, label: pending[0].label, action: '내용 확인' };
    if (issues.length === 0) {
      task.action = '이월 제출 확인';
      task.label = '이월 제출';
      task.carry = true;
      task.text =
        pending.map((f) => f.label.replace(/ 이월 확인$/, '')).join(', ') +
        ' 활동을 이번 실적에 포함할지 확인하세요.';
    } else if (issues.length > 1 || pending.length > 1) {
      task.label = pending[0].missing ? '미제출' : '확인 필요';
      const actions = pending.map((f) => {
        if (f.missing) return f.issues.map((i) => i.text).join(' · ');
        if (f.carry) return f.label.replace(/이월 확인$/, '이월 제출 확인');
        const sources = [...new Set(f.issues.map((i) => detailIssue(i).title).filter(Boolean))];
        return [...sources, f.label].join(' ');
      });
      task.text = actions
        .map((label, i, list) => (list.length > 1 ? i + 1 + '. ' + label : label))
        .join(' → ');
      if (pending.length === 1 && pending[0].missing) {
        task.action = '파일 추가';
        task.openFiles = true;
      }
    } else {
      const issue = issues[0],
        detail = detailIssue(issue);
      const slots = revisionSlots(files, row.name, target, issues, { focused: true });
      const link = revisionPlan(slots, issues, target, coordinator).links.get(issue);
      const item = link?.rows.length === 1 ? link.rows[0] : null;
      const writingError =
        issue.category === '작성일 확인 필요' &&
        item?.slot.original &&
        calendarIssue(item.slot.original);
      if (writingError?.field === '작성일') {
        task.text = item.type + '일지 · ' + writingError.reason;
      } else {
        task.text = [detail.title, detail.text].filter(Boolean).join(' · ');
      }
      if (issue.missingKind) {
        task.label = '미제출';
        task.text =
          month +
          (issue.missingKind === 'excel'
            ? ' 엑셀일지가 빠졌어요.'
            : ' 한글 또는 PDF 일지가 빠졌어요.');
      }
      if (
        item &&
        !item.slot.shared &&
        issue.category !== '중복 제출' &&
        ['repair', 'missing'].includes(link.state)
      ) {
        task.slot = item.slot;
        task.action = item.type + (item.slot.original ? ' 수정본 교체' : ' 추가');
      }
    }
    tasks.push(task);
  }
  return tasks;
}

// Retain resolved types only for the current review, never across submission months.
export function reviewGroups(model, target) {
  const groups = new Map();
  function add(type, entry) {
    if (!groups.has(type)) groups.set(type, []);
    groups.get(type).push(entry);
  }
  for (const row of [...model.rows, ...model.unassigned]) {
    for (const finding of row.findings) {
      if (finding.carry) {
        if (!finding.applied) add('이월 확인', { row, finding });
        continue;
      }
      if (finding.missing) {
        add('미제출', { row, finding });
        continue;
      }
      for (const views of groupedDetails(finding.issues, target, false, true).values()) {
        for (const { issue } of views) {
          const label = findingLabel(issue);
          const type =
            issue.category === '작성일 확인 필요'
              ? '작성일 오류'
              : ['시간 불일치', '오전·오후 확인', '시간 순서 오류'].includes(label)
                ? '활동 시간 오류'
                : label;
          add(type, { row, finding: { label, issues: [issue] } });
        }
      }
    }
  }
  return groups;
}

function reviewIcon(type) {
  if (type === '미제출') return 'alert-circle';
  if (type === '이월 확인') return 'history';
  if (/작성일|날짜|월|활동일/.test(type)) return 'calendar';
  if (/시간/.test(type)) return 'history';
  return /엑셀|실적/.test(type) ? 'file-spreadsheet' : 'file-text';
}

function renderTasks(
  section,
  model,
  { files, target, coordinator, openFiles, openCarryovers, quickUpload, reviewState, navigate },
) {
  const { rows, missing } = model;
  const groups = reviewGroups(model, target);
  const find = (id) => section.querySelector('#' + id);
  const list = find('review-tasks'),
    grid = find('review-grid'),
    title = find('review-title');
  const lead = find('review-lead'),
    back = find('review-return'),
    all = find('all-submissions');
  const order = reviewState.order;
  const priority = ['미제출', '작성일 오류', '빈 작성 칸', '활동 시간 오류'];
  for (const type of [...priority, ...groups.keys()]) {
    if (groups.has(type) && !order.includes(type)) order.push(type);
  }
  const button = (label, cls, action) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.textContent = label;
    b.onclick = action;
    return b;
  };
  function draw(view) {
    const roster = view === '@all';
    const overview = !view;
    back.hidden = overview;
    find('review-overview').hidden = !overview;
    list.hidden = overview || roster;
    section.querySelector('.review-extras').hidden = !roster;
    section.querySelector('.unassigned').hidden = !roster || !model.unassigned.length;
    all.open = roster;
    title.textContent = overview ? '일지 검토' : roster ? '전체 제출 현황' : view;
    lead.hidden = overview || roster;
    list.replaceChildren();
    if (overview) {
      const submitted = rows.length - missing.length;
      const percent = rows.length ? Math.round((100 * submitted) / rows.length) : 0;
      const people = find('review-people');
      find('submitted-count').textContent = submitted;
      find('roster-count').textContent = rows.length;
      find('submitted-percent').textContent = percent + '%';
      people.style.setProperty('--submitted', percent + '%');
      people.setAttribute(
        'aria-label',
        '전체 제출 현황, 전체 ' +
          rows.length +
          '명 중 ' +
          submitted +
          '명 제출 완료, ' +
          percent +
          '%, 전체 명단 보기',
      );
      people.querySelector('.overview-name').innerHTML = icon('users') + '전체 제출 현황';
      people.querySelector('.overview-link').innerHTML = '전체 명단 보기' + icon('chevron-right');
      find('review-prompt').textContent = groups.size ? '확인할 항목' : '확인할 항목이 없어요';
      grid.replaceChildren();
      for (const type of order) {
        const n = groups.get(type)?.length || 0;
        const card = button('', 'review-card', () => navigate(type));
        card.dataset.type = type;
        card.dataset.tone = !n
          ? 'done'
          : type === '미제출'
            ? 'missing'
            : type === '이월 확인'
              ? 'carry'
              : 'warn';
        card.innerHTML =
          icon(n ? reviewIcon(type) : 'check') + '<span></span><b></b>' + icon('chevron-right');
        card.querySelector('span').textContent = type;
        card.querySelector('b').textContent = n
          ? n + (type === '미제출' ? '명' : '건')
          : '확인 완료';
        grid.append(card);
      }
      return;
    }
    if (roster) return;
    const entries = groups.get(view) || [];
    lead.textContent = entries.length
      ? view === '이월 확인'
        ? '이번 실적과 활동비에 포함할 이전 달 활동을 확인하세요.'
        : '이름을 누르면 자세히 볼 수 있어요. 수정한 파일은 해당 줄에 끌어놓으세요.'
      : '이 항목에 남은 문제가 없습니다.';
    if (!entries.length) list.append(button('다른 항목 보기', 'outline', () => navigate('')));
    for (const { row, finding } of entries) {
      const issues = finding.issues || [];
      const open = () =>
        finding.carry
          ? openCarryovers(row.name, new Map(), true)
          : openFiles(row.name, issues, finding.label, { focused: true, expandFiles: true });
      const tasks = issues.map(
        (issue) =>
          submissionTasks(
            [{ ...row, findings: [{ ...finding, issues: [issue] }] }],
            files,
            target,
            coordinator,
          )[0],
      );
      const item = document.createElement('div');
      item.className = 'review-task';
      item.setAttribute('role', 'listitem');
      const copy = button('', 'task-description', open);
      copy.setAttribute('aria-haspopup', 'dialog');
      const name = document.createElement('strong'),
        text = document.createElement('span');
      name.textContent = row.name || row.file || '담당자 확인';
      text.textContent = finding.carry
        ? finding.carry.month.replace('-', '년 ') +
          '월 · 한글·PDF ' +
          finding.carry.journals.length +
          '개 · 엑셀 활동 ' +
          finding.carry.excelCount +
          '회'
        : finding.missing
          ? issues.map((i) => i.text).join(' · ')
          : tasks[0].text;
      copy.append(name, text);
      item.append(copy);
      const actions = document.createElement('div');
      actions.className = 'task-actions';
      item.append(actions);
      const direct = tasks.filter((t) => t.slot);
      if (!direct.length) {
        actions.append(
          button(finding.carry ? '이월 확인' : '내용 확인', 'outline task-action', open),
        );
      } else {
        for (const { slot, action } of direct) {
          const picker = document.createElement('input');
          picker.type = 'file';
          picker.hidden = true;
          picker.accept = revisionExtensions(slot.kind)
            .map((x) => '.' + x)
            .join(',');
          picker.onchange = () => {
            const selected = [...picker.files];
            picker.value = '';
            if (selected.length && item.isConnected) quickUpload(slot, selected);
          };
          const b = button(action, 'outline task-action', () => picker.click());
          b.dataset.kind = slot.kind;
          b.setAttribute('aria-label', name.textContent + ' ' + action);
          actions.append(b, picker);
        }
        item.ondragover = (e) => {
          e.preventDefault();
          item.classList.add('dragging');
        };
        item.ondragleave = (e) => {
          if (!item.contains(e.relatedTarget)) item.classList.remove('dragging');
        };
        item.ondrop = (e) => {
          e.preventDefault();
          item.classList.remove('dragging');
          const selected = [...e.dataTransfer.files];
          const kind =
            e.target.closest('[data-kind]')?.dataset.kind ||
            (/\.xlsx?$/i.test(selected[0]?.name) ? 'excel' : 'journal');
          const task = direct.find((t) => t.slot.kind === kind) || direct[0];
          if (item.isConnected) quickUpload(task.slot, selected);
        };
      }
      list.append(item);
    }
  }
  back.onclick = () => navigate('');
  find('review-people').onclick = () => navigate('@all');
  find('people-title').textContent = '전체 제출 현황';
  draw(reviewState.view);
  return draw;
}

// Detached rows drop their file pickers. Persistent controls also retain the
// previous model through their click handlers until the next review is drawn.
export function clearSubmission() {
  const section = document.getElementById('step-2');
  for (const control of section.querySelectorAll(
    '.filter, .roster, #review-return, #review-people',
  ))
    control.onclick = null;
  for (const container of section.querySelectorAll(
    '.summary, .filter, .roster, .unassigned-list, #review-grid, #review-tasks, #status',
  ))
    container.replaceChildren();
}

export function renderSubmission(
  report,
  {
    coordinator,
    confirmed,
    target,
    files,
    quickUpload,
    openCarryovers,
    openFiles,
    reviewState,
    navigate,
    keepFilter = false,
  },
) {
  const section = document.getElementById('step-2');
  const find = (selector) => section.querySelector(selector);
  const model = submissionModel(report, coordinator, confirmed, target);
  const { rows, missing, review, byPerson, unassigned } = model;
  const draw = renderTasks(section, model, {
    files,
    target,
    coordinator,
    openFiles,
    openCarryovers,
    quickUpload,
    reviewState,
    navigate,
  });
  find('.summary').innerHTML = summary(rows);
  const roster = find('.roster');
  renderTable(roster, rows);
  const filters = find('.filter');
  const selected = keepFilter && filters.querySelector('[aria-pressed=true]')?.dataset.filter;
  const groups = {
    all: ['전체', rows],
    missing: ['미제출', missing],
    review: ['확인 필요', review],
  };
  filters.innerHTML = Object.entries(groups)
    .map(
      ([key, [label, list]]) =>
        `<button type="button" class="chip" data-filter="${key}" aria-pressed="${key === 'all'}">${label} <b>${list.length}</b></button>`,
    )
    .join('');
  const rowNodes = roster.querySelectorAll('tr[data-person]');
  const empty = roster.querySelector('.empty'),
    status = find('#status');
  let active;
  function selectFilter(key, announce = true) {
    if (key === active) return;
    active = key;
    const [label, list] = groups[key];
    const visible = key === 'all' ? null : new Set(list);
    for (const button of filters.children)
      button.setAttribute('aria-pressed', button.dataset.filter === key);
    empty.hidden = !!list.length;
    rowNodes.forEach((tr, index) => {
      const hidden = visible !== null && !visible.has(rows[index]);
      if (tr.hidden !== hidden) tr.hidden = hidden;
    });
    status.textContent = announce ? label + ' ' + list.length + '명' : '';
  }
  selectFilter(selected || 'all', !!selected && selected !== 'all');
  filters.onclick = (e) => {
    const button = e.target.closest('button[data-filter]');
    if (button) selectFilter(button.dataset.filter);
  };

  function openFinding(row, button, expandFiles = false) {
    const finding = button && row.findings[Number(button.dataset.finding)];
    if (finding?.carry || (!finding && !expandFiles && row.carryovers.length))
      return openCarryovers(row.name);
    if (finding) return openFiles(row.name, finding.issues, finding.label, { focused: true });
    openFiles(row.name, byPerson.get(row.name) || [], row.name + ' · 제출 확인', { expandFiles });
  }
  roster.onclick = (e) => {
    const tr = e.target.closest('tr[data-person]');
    if (tr) openFinding(rows[tr.dataset.person], e.target.closest('button[data-finding]'));
  };
  const extras = find('.unassigned-list');
  find('.unassigned').hidden = reviewState.view !== '@all' || !unassigned.length;
  extras.replaceChildren();
  for (const row of unassigned) {
    const line = document.createElement('div'),
      title = document.createElement('strong');
    line.className = 'unassigned-file';
    title.textContent = [row.name, row.file].filter(Boolean).join(' · ') || '담당자 확인';
    line.append(title);
    line.insertAdjacentHTML('beforeend', findingButtons(row.findings, title.textContent));
    line.onclick = (e) => {
      const button = e.target.closest('button[data-finding]');
      if (button) openFinding(row, button);
    };
    extras.append(line);
  }
  const changes = document.getElementById('correction-details');
  changes.innerHTML =
    icon('history') + '자동 수정 내역 <span class="num">' + report.corrections.length + '건</span>';
  changes.hidden = section.hidden || !report.corrections.length;
  changes.disabled = !report.corrections.length;
  return () => {
    selectFilter('all', false);
    draw(reviewState.view);
  };
}
