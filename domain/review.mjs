import { norm, minutes } from './common.mjs';
import {
  journalNotationIssues,
  invalidWritingMessage,
  writingDatesFor,
  checkWritingDates,
} from './dates.mjs';
import { isConsolidatedExcel } from './files.mjs';
import {
  monthNotice,
  monthlySources,
  excelMonth,
  excelIdentityIssue,
  carryoverKey,
  journalMonth,
  monthlyJournals,
  submissionFiles,
  groupBy,
} from './monthly.mjs';
import { reconcileMonthly } from './reconcile.mjs';
import { rosterFromSources } from './roster.mjs';
export function review(files, mentors, target, confirmed = new Set(), coordinator = '') {
  const monthly = monthlySources(files);
  const roster = rosterFromSources(monthly.included, target, coordinator);
  const originalFiles = files,
    prepared = submissionFiles(monthly, target, confirmed),
    submitted = prepared.submitted;
  const reconciled = reconcileMonthly(prepared.files, target, originalFiles);
  files = reconciled.files;
  const issues = [...prepared.monthIssues];
  const add = (person, category, text, extra = {}) =>
    issues.push({ person: person || '파일 확인', category, text, ...extra });
  const active = (f) => f.date && f.date.slice(0, 7) <= target;
  for (const f of originalFiles.filter((f) => f.info.kind === 'excel' && !isConsolidatedExcel(f)))
    for (const r of f.records || [])
      if (r.person === '홍길동' && f.info.person && f.info.person !== '홍길동')
        add(
          f.info.person,
          '예시 행 확인 필요',
          `${f.file.name}: ${f.info.month}월 파일에 ${r.date ? +r.date.slice(5, 7) + '월' : '날짜 미확인'} 실적(봉사자명: 홍길동)이 포함되어 있습니다. 양식의 예시 행인지 확인하고, 예시라면 이 행을 삭제해주세요. 실제 활동이라면 담당 멘토 이름과 활동일자를 확인해주세요.`,
          { file: f.file.name, date: r.date, location: r.location },
        );
  // A consolidated workbook can be included for one person and pending for another.
  const includedOwners = new Map();
  for (const f of prepared.files) {
    if (!includedOwners.has(f.file)) includedOwners.set(f.file, new Set());
    includedOwners.get(f.file).add(f.info.person);
  }
  for (const f of submitted) {
    if (includedOwners.get(f.file)?.has(f.info.person)) continue;
    for (const text of f.info.issues)
      if (f.info.kind !== 'excel' || !monthNotice(text))
        add(f.info.person, '파일명 확인 필요', `${f.file.name}: ${text}`);
    if (f.error)
      add(f.info.person, '분석 오류', `${f.file.name}: ${f.error}`, { repairHint: f.problem });
  }
  for (const f of files) {
    for (const text of f.info.issues)
      add(f.info.person, '파일명 확인 필요', `${f.file.name}: ${text}`);
    if (f.error)
      add(f.info.person, '분석 오류', `${f.file.name}: ${f.error}`, { repairHint: f.problem });
    if (
      f.info.month &&
      f.info.month !== +target.slice(5, 7) &&
      !(f.info.kind === 'journal'
        ? journalMonth(f, target) < target
        : f.records.every((r) => r.date?.slice(0, 7) <= target))
    )
      add(f.info.person, '파일명 확인 필요', `${f.file.name}: 제출 월과 다릅니다.`);
  }
  for (const f of submitted)
    for (const r of f.records || [])
      if (r.date && !active(r))
        add(
          f.info.person,
          '활동 확인 필요',
          `${f.file.name}: 제출 연월 ${target} 이후의 활동입니다. 실제 활동일 ${r.date}을 확인해주세요.`,
          {
            file: f.file.name,
            date: r.date,
            location: r.location,
            rangeMismatch: { target, value: r.date, address: r.location?.columns[5] },
          },
        );
  for (const f of files) {
    for (const r of f.records || []) {
      if (!r.parseErrors?.length) continue;
      if (r.parseProblems?.length) {
        add(f.info.person, '분석 오류', `${f.file.name}: ${r.parseErrors.join(' · ')}`, {
          file: f.file.name,
          date: r.date,
          location: r.location,
          recordProblems: r.parseProblems,
          recordValues: { start: r.values?.[6], duration: r.values?.[7] },
        });
      } else
        for (const text of r.parseErrors) {
          const repairHint =
            f.info.kind === 'excel' && r.date && text.includes('활동 시간 값이 비어')
              ? {
                  date: r.date,
                  current: `시작 시간: ${r.start || String(r.values?.[6] ?? '').trim() || '비어 있음'}\n활동 시간: ${String(r.values?.[7] ?? '').trim() || '비어 있음'}`,
                  suggestion:
                    '원본 일지의 실제 시작·종료 시간을 확인한 뒤 엑셀의 시작 시간과 활동 시간을 채우고 다시 넣어주세요.',
                }
              : undefined;
          add(f.info.person, '분석 오류', `${f.file.name}: ${text}`, {
            repairHint,
            file: f.file.name,
            location: r.location,
          });
        }
    }
    const mismatch = excelIdentityIssue(f);
    if (mismatch) add(f.info.person, '이름 확인 필요', mismatch);
  }
  // Group by the name inside each corrected row. Report in roster and input order.
  const affiliationsByPerson = new Map();
  for (const f of files) {
    if (f.info.kind !== 'excel' || f.error) continue;
    for (const r of f.records) {
      if (!affiliationsByPerson.has(r.person))
        affiliationsByPerson.set(r.person, { names: new Set(), missing: [], files: new Set() });
      const item = affiliationsByPerson.get(r.person),
        affiliation = String(r.values?.[9] ?? '').trim();
      if (affiliation) {
        item.names.add(affiliation);
        item.files.add(f.file.name);
      } else item.missing.push({ f, r });
    }
  }
  for (const person of mentors) {
    const item = affiliationsByPerson.get(person);
    if (!item) continue;
    for (const { f, r } of item.missing)
      add(
        person,
        '소속 확인',
        `${f.file.name}: ${r.location?.columns?.[9] || '소속 칸'}의 소속이 비어 있습니다. 1365에 등록된 소속과 동일하게 입력해주세요. 여분 행이면 행을 삭제해주세요.`,
        { file: f.file.name, date: r.date, location: r.location },
      );
    if (item.names.size > 1)
      add(
        person,
        '소속 확인',
        `실적 파일 안의 소속이 서로 다릅니다: ${[...item.names].join(', ')}. 1365 등록 소속을 확인해주세요.`,
        { comparisonFiles: [...item.files] },
      );
  }
  for (const f of submitted.filter((f) => f.info.kind === 'journal')) {
    if (!f.error)
      for (const note of [...journalNotationIssues(f.text, f.records), ...(f.tableIssues || [])])
        issues.push({
          person: f.info.person || '파일 확인',
          category: '일지 표기 확인',
          file: f.file.name,
          ...note,
        });
    for (const box of f.emptyBoxes ?? [])
      add(
        f.info.person,
        '빈 작성 칸',
        `${f.file.name}: ${box} ${/빈 작성 칸/.test(box) ? '필수 작성 항목이 비어 있습니다. 실제 활동에 맞게 내용을 작성해주세요.' : '사용하지 않는 빈 활동 행을 삭제해주세요.'}`,
      );
    // A failed activity parse must not hide a separately readable invalid signature.
    if (f.error && !f.text) continue;
    const writingMonth = journalMonth(f, target) || target;
    const writingErrors = f.error
      ? writingDatesFor(f)
          .filter((d) => d.calendarError)
          .map(invalidWritingMessage)
      : checkWritingDates(writingDatesFor(f), writingMonth, f.records || []);
    for (const text of writingErrors)
      add(f.info.person, '작성일 확인 필요', f.file.name + ': ' + text, {
        file: f.file.name,
        writingMonth,
      });
  }
  for (const f of submitted.filter((f) => f.info.kind === 'journal' && !f.error)) {
    for (const r of f.records || [])
      if (r.start && r.end && minutes(r.end) <= minutes(r.start))
        add(
          f.info.person,
          '활동 확인 필요',
          `${r.date}: 종료 시간이 시작 시간보다 이르거나 같습니다.`,
          { file: f.file.name, date: r.date },
        );
  }
  const filesByOwner = groupBy(files, (f) => f.info.person);
  const status = mentors.map((person) => {
    const own = filesByOwner.get(person) || [],
      journals = own.filter((f) => f.info.kind === 'journal'),
      excels = own.filter((f) => f.info.kind === 'excel');
    const entry = roster.index.get(carryoverKey(person, target));
    const hasJournal = !!entry?.journal,
      hasExcel = !!entry?.excel;
    if (!hasJournal && person !== coordinator)
      add(person, '미제출', '한글·PDF 일지 미제출', { missingKind: 'journal' });
    if (!hasExcel) add(person, '미제출', '엑셀일지 미제출', { missingKind: 'excel' });
    const byMonth = groupBy(excels, (f) => excelMonth(f, target));
    for (const [month, books] of byMonth)
      if (books.length > 1)
        add(
          person,
          '중복 제출',
          `${month} 엑셀 파일이 ${books.length}개입니다. 최종본을 확인해주세요.`,
          { comparisonFiles: books.map((b) => b.file.name) },
        );
    for (const selected of monthlyJournals(journals, target)) {
      const journal = selected.file;
      if (selected.duplicate)
        add(
          person,
          '중복 제출',
          `${selected.month || '활동 월 확인 필요'} 한글·PDF 파일이 여러 개입니다. 최종본을 확인해주세요.`,
          { comparisonFiles: selected.files.map((f) => f.file.name) },
        );
      if (selected.original && !journal.error && !selected.original.error) {
        const signature = (f) =>
          JSON.stringify(
            f.records
              .filter(active)
              .map((r) => [r.date, r.start, r.end])
              .sort(),
          );
        if (signature(journal) !== signature(selected.original))
          add(
            person,
            '활동 확인 필요',
            '한글 원본과 PDF의 활동 날짜·시간이 다릅니다. PDF가 최종본인지 확인해주세요.',
            { comparisonFiles: [selected.original.file.name, journal.file.name] },
          );
      }
      const books = byMonth.get(selected.month || target) || [],
        book = books[0];
      if (
        journal &&
        books.length === 1 &&
        !journal.error &&
        !book.error &&
        !excelIdentityIssue(book)
      ) {
        const h = journal.records.filter(
            (r) => active(r) && r.date.slice(0, 7) === (selected.month || target),
          ),
          e = book.records.filter((r) => r.date);
        const journalDays = groupBy(h, (r) => r.date),
          excelDays = groupBy(e, (r) => r.date);
        const dates = [...new Set([...journalDays.keys(), ...excelDays.keys()])].sort();
        for (const day of dates) {
          const a = journalDays.get(day) || [],
            b = excelDays.get(day) || [];
          const context = {
            file: book.file.name,
            relatedFile: journal.file.name,
            date: day,
            location: b[0]?.location,
          };
          if (a.length > 1 || b.length > 1) {
            add(person, '활동 확인 필요', `${day}: 같은 날짜의 활동이 여러 건입니다.`, context);
            continue;
          }
          if (!a.length || !b.length) {
            add(
              person,
              '활동 확인 필요',
              `${day}: ${a.length ? '엑셀' : '일지'}에 활동 기록이 없습니다.`,
              context,
            );
            continue;
          }
          if (a[0].start !== b[0].start || a[0].end !== b[0].end)
            add(
              person,
              '활동 확인 필요',
              `${day}: 시간 불일치 — 일지 ${a[0].start}~${a[0].end} / 엑셀 ${b[0].start}~${b[0].end}${minutes(a[0].start) < 720 && minutes(b[0].start) >= 720 ? ' (일지의 오전·오후 확인 필요)' : ''}`,
              context,
            );
          if (
            b[0].activity.includes('체험') &&
            norm(a[0].content).includes('멘티집') &&
            /영어|수학|단어/.test(a[0].content)
          )
            add(
              person,
              '활동 확인 필요',
              `${day}: 엑셀의 ‘${b[0].activity.trim()}’과 일지의 학습 내용을 확인해주세요.`,
              context,
            );
        }
      }
    }
    return { person, journal: hasJournal, excel: hasExcel, complete: !!entry?.complete };
  });
  issues.push(
    ...reconciled.unresolved.filter(
      (issue) =>
        !issue.text.includes('오전·오후가 불명확') ||
        !issues.some(
          (existing) =>
            existing.person === issue.person &&
            existing.text.startsWith(issue.text.slice(0, 10)) &&
            existing.text.includes('오전·오후'),
        ),
    ),
    ...prepared.pending.map((c) => ({
      person: c.person,
      category: '이월 제출 확인 필요',
      text: `${c.month} 활동은 이월 제출 여부를 확인한 뒤 실적·활동비·PDF에 포함됩니다.`,
    })),
  );
  return { status, issues, corrections: reconciled.corrections, carryovers: prepared.carryovers };
}
