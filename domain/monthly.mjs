import { pad } from './common.mjs';
import { selectJournal, isConsolidatedExcel } from './files.mjs';
const monthNotice = (text) => /^\d+월 파일에 /.test(text);
export function expandConsolidatedExcels(files) {
  return files.flatMap((f) => {
    if (!isConsolidatedExcel(f)) return [f];
    const groups = groupBy(f.records, (r) => carryoverKey(r.person, r.date?.slice(0, 7)));
    const issues = f.info.issues.filter(
      (t) => t !== '담당 멘토를 선택해주세요.' && !monthNotice(t),
    );
    return [...groups.values()].map((records) => {
      const { person, date } = records[0],
        month = date ? +date.slice(5, 7) : f.info.month;
      return { ...f, records, info: { ...f.info, person, month, issues, canonical: f.file.name } };
    });
  });
}

// Preserve upload and worksheet locations. Exclude only wrongly placed rows
// before matching, carryover approval, automatic corrections and fee calculation.
function monthlyExcel(file) {
  const records = file.records || [],
    expected = +file.info.month,
    issues = [];
  const months = groupBy(
    records.filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.date)),
    (r) => r.date.slice(0, 7),
  );
  if (months.size === 0 || (!expected && months.size === 1)) return { file, issues };
  const matching = [...months.keys()].filter((m) => +m.slice(5) === expected);
  const ambiguous = matching.length > 1;
  const excluded = new Set();
  for (const [month, rows] of months) {
    const actual = +month.slice(5);
    if (!ambiguous && actual === expected) continue;
    excluded.add(month);
    const problem =
      ambiguous || !expected
        ? `여러 연월의 실적이 섞여 있습니다. ${month} 실적 ${rows.length}건을 확인해주세요.`
        : `${expected}월 파일에 ${actual}월 실적 ${rows.length}건이 있습니다.`;
    const example = rows.some((r) => r.person === '홍길동' && r.person !== file.info.person);
    const advice =
      (example ? '홍길동이 양식의 예시라면 해당 행을 삭제해주세요. ' : '') +
      (ambiguous || !expected
        ? '활동 연월별로 파일을 나누어 제출해주세요.'
        : rows.length === records.length
          ? `모든 실적이 ${actual}월입니다. 활동일이 맞다면 파일명을 ${actual}월로 수정해 다시 넣어주세요.`
          : `${actual}월 실적은 ${actual}월 파일에만 넣어주세요.`);
    const positions = rows.map((r) =>
      [r.location?.sheet, r.location?.row ? r.location.row + '행' : '', r.date]
        .filter(Boolean)
        .join(' '),
    );
    const { date, location } = rows[0];
    issues.push({
      category: '활동 월 확인 필요',
      person: file.info.person || '파일 확인',
      file: file.file.name,
      date,
      location,
      text: problem + ' ' + advice,
      monthMismatch: { positions, excel: true, count: rows.length, month, advice, problem },
    });
  }
  if (!issues.length) return { file, issues };
  const kept = records.filter((r) => !excluded.has(r.date?.slice(0, 7)));
  const info = { ...file.info, issues: file.info.issues.filter((t) => !monthNotice(t)) };
  return { file: kept.length ? { ...file, info, records: kept } : null, issues };
}

function monthlySources(files) {
  const submitted = expandConsolidatedExcels(files),
    included = [],
    issues = [];
  for (const f of submitted) {
    if (f.info.kind !== 'excel' || f.error) {
      included.push(f);
      continue;
    }
    const result = monthlyExcel(f);
    issues.push(...result.issues);
    if (result.file) included.push(result.file);
  }
  return { submitted, included, issues };
}

const excelMonth = (file, target) => journalMonth(file, target) || target;
export function excelIdentityIssue(file) {
  if (file.info.kind !== 'excel' || !file.info.person) return '';
  const other = [
    ...new Set(
      (file.records || []).map((r) => r.person).filter((n) => n && n !== file.info.person),
    ),
  ];
  return other.length
    ? `${file.file.name}: 파일 담당자 ‘${file.info.person}’와 엑셀 봉사자명 ‘${other.join(', ')}’이 다릅니다. 파일 이름이나 내부 이름을 확인해주세요.`
    : '';
}
// Carryover approval is scoped to a person and the actual year/month.
export const carryoverKey = (person, month) => JSON.stringify([person, month]);
export function journalMonth(file, target) {
  const months = [
    ...new Set(
      (file.records || []).map((r) => r.date?.slice(0, 7)).filter((m) => /^\d{4}-\d{2}$/.test(m)),
    ),
  ];
  if (months.length === 1) return months[0];
  if (months.length > 1) return '';
  if (!file.info.month) return '';
  const [year, month] = target.split('-').map(Number);
  return `${year - (file.info.month > month ? 1 : 0)}-${pad(file.info.month)}`;
}
export function monthlyJournals(journals, target) {
  const groups = new Map();
  for (const file of journals) {
    const month = journalMonth(file, target);
    if (!groups.has(month)) groups.set(month, []);
    groups.get(month).push(file);
  }
  return [...groups]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, files]) => ({ month, files, ...selectJournal(files) }));
}
export function carryoverCandidates(files, target) {
  return eligibleCarryovers(monthlySources(files).included, target);
}
function eligibleCarryovers(files, target) {
  const groups = new Map();
  for (const file of files) {
    const person = file.info.person;
    if (!person) continue;
    const months =
      file.info.kind === 'journal'
        ? [journalMonth(file, target)]
        : [
            ...new Set(
              file.records
                .filter((r) => r.person === person)
                .map((r) => r.date?.slice(0, 7))
                .filter(Boolean),
            ),
          ];
    for (const month of months) {
      if (!/^\d{4}-\d{2}$/.test(month) || month >= target) continue;
      const key = carryoverKey(person, month);
      if (!groups.has(key))
        groups.set(key, { key, person, month, journals: [], excelNames: [], excelCount: 0 });
      const item = groups.get(key);
      if (file.info.kind === 'journal') item.journals.push(file);
      else {
        item.excelNames.push(file.file.name);
        item.excelCount += file.records.filter(
          (r) => r.person === person && r.date?.startsWith(month + '-'),
        ).length;
      }
    }
  }
  return [...groups.values()].sort(
    (a, b) => a.person.localeCompare(b.person, 'ko') || a.month.localeCompare(b.month),
  );
}
function submissionFiles(monthly, target, confirmed) {
  const carryovers = eligibleCarryovers(monthly.included, target),
    pending = carryovers.filter((c) => !confirmed.has(c.key));
  const included = monthly.included.flatMap((file) => {
    if (file.info.kind === 'journal') {
      const month = journalMonth(file, target);
      return month && month < target && !confirmed.has(carryoverKey(file.info.person, month))
        ? []
        : [file];
    }
    // Keep the current month's empty workbook for comparison only. A journal
    // activity with no matching Excel row still needs to be reported.
    if (!file.records.length && file.removedRows?.length && excelMonth(file, target) === target)
      return [file];
    const records = file.records.filter((r) => {
      const month = r.date?.slice(0, 7);
      return !month || month >= target || confirmed.has(carryoverKey(file.info.person, month));
    });
    return records.length || file.error ? [{ ...file, records }] : [];
  });
  return {
    files: included,
    carryovers,
    pending,
    monthIssues: monthly.issues,
    submitted: monthly.submitted,
  };
}
export function journalDownloadFiles(files, people, target, month, confirmed = new Set()) {
  if (month > target) throw Error('미래 월의 활동일지는 다운로드할 수 없습니다.');
  const selected = [];
  const byOwner = groupBy(
    files.filter((f) => f.info.kind === 'journal'),
    (f) => f.info.person,
  );
  for (const person of people) {
    if (month < target && !confirmed.has(carryoverKey(person, month))) continue;
    const own = (byOwner.get(person) || []).filter((f) => journalMonth(f, target) === month);
    if (!own.length) continue;
    const item = selectJournal(own),
      file = item.file;
    if (!file) throw Error(`${person}: ${month} 최종 일지를 한 개만 남겨주세요.`);
    if (file.problem?.kind === 'source-unavailable')
      throw Error(
        file.file.name +
          ' · 2단계 일지 파일에서 이 파일만 빼고, 기기에 저장된 원본을 다시 넣어주세요.',
      );
    if (
      file.error ||
      file.info.issues.length ||
      !file.records.length ||
      file.records.some((r) => !r.date?.startsWith(month + '-'))
    )
      throw Error(`${person}: ${month} 일지 분석 오류·활동 월을 확인해주세요.`);
    selected.push(file);
  }
  return selected;
}
function groupBy(items, keyOf) {
  const groups = new Map();
  for (const item of items) {
    const key = keyOf(item);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return groups;
}
export { monthNotice, monthlySources, excelMonth, submissionFiles, groupBy };
