import { pad, minutes } from './common.mjs';
import { monthlySources, excelMonth, monthlyJournals, groupBy } from './monthly.mjs';
import { standardActivityName } from './labels.mjs';
// Work on copies only. The selected final journal is the source of truth.
export function reconcilePerformance(files, target) {
  const monthly = monthlySources(files),
    result = reconcileMonthly(monthly.included, target, files);
  result.unresolved.push(...monthly.issues);
  return result;
}
function removedActivityCorrections(uploads) {
  const seen = new Set(),
    corrections = [];
  for (const f of uploads) {
    // A consolidated workbook can appear once per person and month.
    if (!f.removedRows?.length || seen.has(f.file)) continue;
    seen.add(f.file);
    for (const location of f.removedRows) {
      corrections.push({
        kind: 'empty-activity-row',
        field: '빈 활동 행',
        file: f.file.name,
        person: f.info.person,
        location,
        source: '활동일자·시작시간·활동시간이 모두 비어 있습니다.',
      });
    }
  }
  return corrections;
}
function reconcileMonthly(files, target, uploads = files) {
  const corrections = removedActivityCorrections(uploads),
    unresolved = [];
  const journalsByOwner = groupBy(
    files.filter((f) => f.info.kind === 'journal'),
    (f) => f.info.person,
  );
  const mapped = files.map((file) => {
    if (file.info.kind !== 'excel' || file.error) return file;
    const person = file.info.person;
    const monthKey = excelMonth(file, target);
    const batches = monthlyJournals(journalsByOwner.get(person) || [], target).filter(
      (b) => !b.month || b.month === monthKey,
    );
    const source = batches.flatMap((b) => {
      const journalFile = b.file;
      if (
        !journalFile ||
        journalFile.error ||
        journalFile.ocrUsed ||
        !journalFile.records.length ||
        (!b.month && b.duplicate) ||
        !journalFile.records.every(
          (r) => r.date && r.start && r.end && minutes(r.end) > minutes(r.start),
        )
      )
        return [];
      return journalFile.records.flatMap((r, index) => {
        const month = r.date.slice(0, 7);
        if (month > target || month !== monthKey) return [];
        return [{ ...r, sourceFile: journalFile, sourceRow: index + 1 }];
      });
    });
    const journal = source[0]?.sourceFile;
    const usable = source.length > 0;
    const pairs = new Map(),
      remaining = new Set(source.map((_, i) => i));
    if (usable) {
      // Require a unique match on both sides. A mistyped date must not
      // steal a later row's exact match or depend on input order.
      const unmatched = new Set(file.records.keys());
      function pairUnique(key) {
        const left = groupBy(remaining, (i) => key(source[i]));
        const right = groupBy(unmatched, (i) => key(file.records[i]));
        for (const [value, indices] of right) {
          const candidates = left.get(value);
          if (!value || indices.length !== 1 || candidates?.length !== 1) continue;
          const [i] = indices,
            [j] = candidates;
          pairs.set(i, source[j]);
          unmatched.delete(i);
          remaining.delete(j);
        }
      }
      pairUnique((r) => r.date && r.start && r.end && [r.date, r.start, r.end].join('|'));
      pairUnique((r) => r.date);
      // One remaining pair is unambiguous, including an incorrect Excel date.
      if (unmatched.size === 1 && remaining.size === 1) {
        const [i] = unmatched,
          [j] = remaining,
          candidate = source[j];
        const originalMonth = file.records[i].date?.slice(0, 7);
        if (!originalMonth || originalMonth === candidate.date.slice(0, 7)) {
          pairs.set(i, candidate);
          unmatched.delete(i);
          remaining.delete(j);
        }
      }
      if (unmatched.size || remaining.size) {
        const missingExcel = Array.from(unmatched, (i) => file.records[i]);
        const missingJournal = Array.from(remaining, (j) => source[j]);
        const describe = (r) =>
          `${r.location ? `${r.location.sheet} ${r.location.row}행` : '활동 행'} · ${r.date || '활동일자 비어 있음'}`;
        unresolved.push({
          person,
          file: file.file.name,
          relatedFile: journal?.file.name,
          category: '자동 수정 확인',
          text: `${file.file.name}: ${missingExcel.length ? '원본과 연결되지 않은 엑셀 행: ' + missingExcel.map(describe).join(', ') + '. ' : ''}${missingJournal.length ? '엑셀과 연결되지 않은 원본 활동: ' + missingJournal.map((r) => `${r.sourceFile.file.name} · ${r.date} ${r.start}~${r.end}`).join(', ') + '. ' : ''}엑셀 ${file.records.length}행 / 원본 활동 ${source.length}회입니다. 여분 행은 삭제하고 실제 활동은 원본과 대조해주세요.`,
        });
      }
    }
    const records = file.records.map((original, index) => {
      const r = {
        ...original,
        values: [...original.values],
        cells: original.values.map((v, i) => ({
          ...original.cells?.[i],
          v,
          t: original.cells?.[i]?.t ?? (typeof v === 'number' ? 'n' : 's'),
        })),
      };
      const change = (column, value, field, reason) => {
        const before = r.values[column];
        if (String(before ?? '') !== String(value))
          corrections.push({
            person: person || r.person,
            field,
            from: String(before ?? ''),
            to: String(value),
            source: reason,
            file: file.file.name,
            row: index + 1,
            sourceRow: pairs.get(index)?.sourceRow,
            date: pairs.get(index)?.date || r.date,
            location: r.location,
            columnAddress: r.location?.columns?.[column],
          });
        r.values[column] = value;
        r.cells[column] = { ...r.cells[column], v: value, t: 's', z: '@', formula: false };
      };
      let activity = pairs.get(index);
      if (
        activity &&
        activity.periodExplicit === false &&
        [activity.start, activity.end].every((t) => +t.slice(0, 2) >= 1 && +t.slice(0, 2) <= 12) &&
        r.start &&
        r.end &&
        Math.abs(minutes(activity.start) - minutes(r.start)) === 720 &&
        Math.abs(minutes(activity.end) - minutes(r.end)) === 720
      ) {
        unresolved.push({
          person,
          file: file.file.name,
          date: activity.date,
          location: r.location,
          relatedFile: activity.sourceFile.file.name,
          category: '활동 확인 필요',
          text: `${activity.date}: 일지 ${activity.start}~${activity.end} / 엑셀 ${r.start}~${r.end}: 오전·오후가 불명확하여 시간을 자동 수정하지 않았습니다. 일지의 시간 표기를 확인해주세요.`,
        });
        activity = null;
      }
      const sourceName = activity?.sourceFile.file.name || journal?.file.name;
      if (usable && person) {
        change(0, person, '이름', sourceName);
        r.person = person;
      }
      if (activity) {
        r.date = activity.date;
        r.start = activity.start;
        r.end = activity.end;
        change(5, r.date.replaceAll('-', ''), '활동일자', sourceName);
        change(6, r.start.replace(':', ''), '시작시간', sourceName);
        const duration = minutes(r.end) - minutes(r.start);
        change(7, `${pad(Math.floor(duration / 60))}${pad(duration % 60)}`, '활동시간', sourceName);
        r.parseErrors = [];
        r.parseProblems = [];
        r.carryoverVerified = r.date.slice(0, 7) < target;
      } else if (r.date)
        change(5, r.date.replaceAll('-', ''), '활동일자 형식', '숫자 8자리 표준 형식');
      // Journal prose is not a standardized activity label. Use an explicit label
      // when available, otherwise normalize the existing Excel label only.
      const explicit = activity?.content
        ?.match(/(?:^|\n)\s*활동(?:내용|명|종류)\s*[:：]\s*([^\n]{1,40})(?:\n|$)/)?.[1]
        ?.trim();
      const label = activity?.activity || explicit || r.activity;
      r.activity = standardActivityName(label);
      change(
        4,
        r.activity,
        '활동내용',
        activity?.activity || explicit ? sourceName : '활동 명칭 표준',
      );
      return r;
    });
    return {
      ...file,
      records,
      info: {
        ...file.info,
        issues: file.info.issues.filter(
          (text) =>
            !/^(?:파일명 |\d+월 파일에 )/.test(text) ||
            records.some((r) => r.date && !r.date.startsWith(target + '-') && !r.carryoverVerified),
        ),
      },
    };
  });
  return { files: mapped, corrections, unresolved };
}
export { reconcileMonthly };
