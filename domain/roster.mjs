import { monthlySources, carryoverKey, journalMonth } from './monthly.mjs';
export function carryoverStatus(item, coordinator) {
  const hasJournal = item.journals.some((f) => !f.error && f.records.length);
  const isCoordinator = item.person === coordinator;
  const reasons = [];
  if (!hasJournal && !isCoordinator)
    reasons.push(item.journals.length ? '한글·PDF 활동 읽기 실패' : '한글·PDF 일지 없음');
  if (!item.excelCount) reasons.push('엑셀 실적 없음');
  return {
    blocked: !submissionComplete(hasJournal, item.excelCount, isCoordinator),
    reason: reasons.join(' · ') || '이월 미선택',
  };
}

export function submissionComplete(journal, excel, isCoordinator) {
  return Boolean(excel && (isCoordinator || journal));
}

// Index by owner AND activity month. Keep unpaired originals available to review.
export function submissionRoster(files, target, coordinator = '') {
  return rosterFromSources(monthlySources(files).included, target, coordinator);
}
function rosterFromSources(sources, target, coordinator) {
  const index = new Map();
  for (const file of sources) {
    const person = file.info.person;
    if (!person) continue;
    const month = journalMonth(file, target) || target,
      key = carryoverKey(person, month);
    if (!index.has(key)) index.set(key, { person, month, journal: false, excel: false, files: [] });
    const group = index.get(key);
    group[file.info.kind] = true;
    group.files.push(file);
  }
  const eligible = [],
    excluded = [];
  for (const item of index.values()) {
    item.complete = submissionComplete(item.journal, item.excel, item.person === coordinator);
    if (item.complete) eligible.push(...item.files);
    else if (item.month === target) excluded.push(item.person);
  }
  return { index, eligible, excluded };
}

export { rosterFromSources };
