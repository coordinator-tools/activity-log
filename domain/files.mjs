import { norm, ext } from './common.mjs';
export function identifyFile(name, mentors, dates = [], override = '') {
  return createFileIdentifier(mentors)(name, dates, override);
}
// Reuse one roster per batch. Distinct names can have the same normalized form.
export function createFileIdentifier(mentors) {
  const roster = new Set(mentors),
    names = mentors.map((person) => ({ person, key: norm(person) }));
  function findOwner(stem, override) {
    if (override && roster.has(override)) return override;
    const key = norm(stem);
    let match;
    for (const candidate of names) {
      if (!key.includes(candidate.key)) continue;
      if (match) return '';
      match = candidate;
    }
    return match ? match.person : '';
  }
  return (name, dates = [], override = '') => {
    const extension = ext(name),
      stem = name.normalize('NFKC').replace(/\.[^.]+$/, '');
    const person = findOwner(stem, override);
    const raw = [...stem.matchAll(/(?<!\d)(\d{1,2})\s*월/g)].map((m) => +m[1]);
    if (!raw.length) raw.push(...[...stem.matchAll(/[[(]\s*(\d{1,2})\s*[\])]/g)].map((m) => +m[1]));
    if (!raw.length)
      raw.push(...[...stem.matchAll(/\d{4}[-._](\d{1,2})(?!\d)/g)].map((m) => +m[1]));
    const named = [...new Set(raw.filter((n) => n >= 1 && n <= 12))];
    const actual = [
      ...new Set(dates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).map((d) => +d.slice(5, 7))),
    ];
    let month = named.length === 1 ? named[0] : actual.length === 1 ? actual[0] : null;
    const issues = [];
    if (!person) issues.push('담당 멘토를 선택해주세요.');
    if (!month) issues.push('활동 월을 확인해주세요.');
    if (month && actual.some((m) => m !== month))
      issues.push(
        `${month}월 파일에 ${actual
          .filter((m) => m !== month)
          .map((m) => m + '월')
          .join('·')} 내용 혼합. 수정 필요.`,
      );
    return {
      person,
      month,
      kind: ['xls', 'xlsx'].includes(extension) ? 'excel' : 'journal',
      extension,
      canonical: person && month ? `${person}(${month}월).${extension}` : name,
      issues,
    };
  };
}
export function selectJournal(journals) {
  const pdfs = journals.filter((f) => (f.info.extension || ext(f.file.name)) === 'pdf');
  const originals = journals.filter((f) =>
    ['hwp', 'hwpx', 'hwtx'].includes(f.info.extension || ext(f.file.name)),
  );
  if (
    pdfs.length === 1 &&
    originals.length <= 1 &&
    pdfs.length + originals.length === journals.length
  )
    return { file: pdfs[0], original: originals[0] || null, duplicate: false };
  return {
    file: journals.length === 1 ? journals[0] : null,
    original: null,
    duplicate: journals.length > 1,
  };
}
export function isConsolidatedExcel(file) {
  if (file.info.kind !== 'excel' || !/_실적(?:파일)?(?:\s*\(\d+\))?\.xlsx?$/i.test(file.file.name))
    return false;
  const rows = file.records || [];
  // A final export may have a single participant and several activity months.
  return (
    new Set(rows.map((r) => r.person)).size > 1 ||
    new Set(rows.filter((r) => r.date).map((r) => r.date.slice(0, 7))).size > 1
  );
}
// A final workbook may contain several months. Split its rows virtually, so each
// group is verified against that person's journal for the same calendar month.
