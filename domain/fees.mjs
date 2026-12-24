import { participantNames } from './common.mjs';
import { monthlySources, excelIdentityIssue, carryoverKey, submissionFiles } from './monthly.mjs';
import { reconcileMonthly } from './reconcile.mjs';
import { carryoverStatus } from './roster.mjs';
import { displayFileName } from './details.mjs';
const FEE_PER_ACTIVITY = 14000;
const MENTOR_LIMIT = 8;
const COORDINATOR_EXTRA = 4;

function validatedExcelRecords(file, people, target, seen, acceptedMonths) {
  if (file.error) throw Error(`${file.file.name}: ${file.error}`);
  const mismatch = excelIdentityIssue(file);
  if (mismatch) throw Error(mismatch);
  if (file.info.issues.length) throw Error(`${file.file.name}: 파일명 확인이 필요합니다.`);
  const keys = new Set();
  for (const record of file.records) {
    if (record.parseErrors?.length) throw Error(record.parseErrors.join(' · '));
    if (!people.has(record.person)) throw Error(`${record.person}: 담당 멘토 목록에 없습니다.`);
    if (
      !record.date?.startsWith(target + '-') &&
      !acceptedMonths.has(carryoverKey(record.person, record.date?.slice(0, 7)))
    )
      throw Error(
        `${file.file.name}: 대상 월 ${target}과 다른 활동(${record.date || '날짜 미확인'})입니다. 같은 달의 필수 파일과 이월 승인을 확인해주세요.`,
      );
    const key = JSON.stringify(record.values);
    if (seen.has(key) || keys.has(key))
      throw Error(`${record.person} ${record.date}: 동일 실적이 중복됐습니다.`);
    keys.add(key);
  }
  for (const key of keys) seen.add(key);
  return file.records;
}
export const feeRecordKey = (r) =>
  JSON.stringify([r.person, r.date, r.start, r.end, r.activity, r.values]);
export function finalData(
  files,
  mentors,
  coordinator,
  target,
  approved = new Set(),
  confirmed = new Set(),
) {
  return preparePerformance(files, mentors, coordinator, target, confirmed, false)(approved);
}

function preparePerformance(files, mentors, coordinator, target, confirmed, partial) {
  const prepared = submissionFiles(monthlySources(files), target, confirmed),
    reconciled = reconcileMonthly(prepared.files, target);
  const acceptedMonths = new Set(
    prepared.carryovers
      .filter((c) => confirmed.has(c.key) && !carryoverStatus(c, coordinator.trim()).blocked)
      .map((c) => c.key),
  );
  const groups = new Map(),
    seen = new Set(),
    people = new Set(participantNames(mentors, coordinator)),
    blocked = [];
  const checkCoordinator = () => {
    if (!coordinator.trim()) throw Error('1단계에서 코디 이름을 입력해주세요.');
    if (/[<>:"/\\|?*]/.test(coordinator))
      throw Error('코디 이름에 파일명으로 사용할 수 없는 문자가 있습니다.');
  };
  if (!partial) checkCoordinator();
  for (const file of reconciled.files) {
    if (file.info.kind !== 'excel') continue;
    let records;
    try {
      records = validatedExcelRecords(file, people, target, seen, acceptedMonths);
    } catch (error) {
      if (!partial) throw error;
      blocked.push({ person: file.info.person || file.file.name, text: error.message });
      continue;
    }
    for (const record of records) {
      if (!groups.has(record.person)) groups.set(record.person, []);
      groups.get(record.person).push(record);
    }
  }
  if (!groups.size && blocked.length)
    return () => ({
      rows: [],
      fees: [],
      warnings: reconciled.unresolved,
      standardizations: [],
      blocked,
      pendingCarryovers: prepared.pending,
      corrections: reconciled.corrections,
    });
  if (partial) checkCoordinator();
  if (!groups.size && !prepared.pending.length) {
    const issue = prepared.monthIssues[0];
    if (issue) throw Error(displayFileName(issue.file) + ' · ' + issue.text);
    if (!reconciled.corrections.some((c) => c.kind === 'empty-activity-row'))
      throw Error('활동비와 실적을 확인하려면 엑셀일지를 넣어주세요.');
  }
  const order = [...groups.keys()].sort((a, b) =>
    a === coordinator ? -1 : b === coordinator ? 1 : a.localeCompare(b, 'ko'),
  );
  // reconcileMonthly has already normalized the copied values and cells.
  const rows = order.flatMap((person) => groups.get(person));
  const standardizations = reconciled.corrections
    .filter((c) => c.field === '활동내용')
    .map(({ person, from, to }) => ({ person, from, to }));
  const emptyCoordinatorBook = prepared.files.some(
    (f) =>
      f.info.kind === 'excel' &&
      f.info.person === coordinator &&
      !f.records.length &&
      f.removedRows?.length,
  );
  // Keys include all source values. Reuse them only within this prepared calculation.
  const decisionKeys = new WeakMap();
  function decisionKey(record, defaultChecked) {
    if (!decisionKeys.has(record)) {
      decisionKeys.set(record, (defaultChecked ? 'exclude:' : '') + feeRecordKey(record));
    }
    return decisionKeys.get(record);
  }
  // Approval toggles only affect the monthly fee breakdown, never the source cells.
  return function calculate(approved = new Set()) {
    const fees = [],
      warnings = [];
    if (!groups.has(coordinator) && !emptyCoordinatorBook)
      warnings.push({
        person: coordinator,
        category: '실적 확인',
        text: '코디 본인의 실적이 업로드되지 않아 통합 파일에 포함되지 않습니다.',
      });
    for (const person of order) {
      const records = groups.get(person),
        excluded = [],
        confirmations = [],
        months = new Map();
      for (const r of records) {
        const month = r.date.slice(0, 7);
        if (!months.has(month))
          months.set(month, {
            month,
            mentoring: { eligible: 0, accepted: 0, limit: MENTOR_LIMIT },
            coordinator: {
              eligible: 0,
              accepted: 0,
              limit: person === coordinator ? COORDINATOR_EXTRA : 0,
            },
            special: { accepted: 0 },
            amount: 0,
          });
        const summary = months.get(month);
        const label = r.activity,
          coord =
            person === coordinator &&
            ['멘토링 활동(코디)', '멘토링 활동(코디 회의)'].includes(label);
        const automatic = label === '멘토링 활동';
        const defaultChecked = person === coordinator && label === '멘토링 활동(코디)';
        // Store only deviations from the default, separate from explicit approvals.
        const key = automatic ? null : decisionKey(r, defaultChecked);
        const included = automatic || defaultChecked !== approved.has(key);
        if (!automatic)
          confirmations.push({
            defaultChecked,
            key,
            date: r.date,
            start: r.start,
            end: r.end,
            activity: r.activity.trim() || '활동내용 없음',
            approved: included,
          });
        if (included) {
          if (!automatic && !coord) summary.special.accepted++;
          else summary[coord ? 'coordinator' : 'mentoring'].eligible++;
        } else if (!defaultChecked) {
          const text = `${+month.slice(0, 4)}년 ${+month.slice(5)}월 ${+r.date.slice(8)}일 ‘${label || '활동내용 없음'}’ 활동은 활동비 미포함 · 추가 확인 필요`;
          excluded.push(text);
          warnings.push({ person, category: '활동비 확인 필요', text });
        }
      }
      const limits = [];
      for (const summary of months.values())
        for (const [key, label] of [
          ['mentoring', '멘토링'],
          ['coordinator', '코디활동'],
        ]) {
          const bucket = summary[key];
          bucket.accepted = Math.min(bucket.eligible, bucket.limit);
          summary.amount += bucket.accepted * FEE_PER_ACTIVITY;
          if (bucket.eligible > bucket.limit) {
            const text = `${summary.month} ${label}: 월 최대 ${bucket.limit}회이며 산정 대상 ${bucket.eligible}회 중 ${bucket.eligible - bucket.limit}회(${((bucket.eligible - bucket.limit) * FEE_PER_ACTIVITY).toLocaleString('ko-KR')}원)를 활동비에서 제외합니다. 실적 기록은 유지됩니다.`;
            limits.push(text);
            excluded.push(text);
            warnings.push({ person, category: '활동비 한도 초과', text });
          }
        }
      for (const summary of months.values()) {
        summary.amount += summary.special.accepted * FEE_PER_ACTIVITY;
        const count =
            summary.mentoring.accepted + summary.coordinator.accepted + summary.special.accepted,
          limit = summary.mentoring.limit + summary.coordinator.limit;
        if (count > limit) {
          const text = `${summary.month} 활동비 인정 ${count}회로 기본 한도 ${limit}회를 초과했습니다. 특별활동 ${summary.special.accepted}회를 포함한 ${summary.amount.toLocaleString('ko-KR')}원을 반영했습니다. 지급 대상과 금액을 확인해주세요.`;
          limits.push(text);
          warnings.push({ person, category: '활동비 한도 초과', text });
        }
      }
      const breakdown = [...months.values()].sort((a, b) => a.month.localeCompare(b.month));
      fees.push({
        person,
        amount: breakdown.reduce((sum, m) => sum + m.amount, 0),
        excluded,
        confirmations,
        months: breakdown,
        limits,
      });
    }
    warnings.push(...reconciled.unresolved);
    return {
      rows,
      fees,
      warnings,
      standardizations,
      corrections: reconciled.corrections,
      pendingCarryovers: prepared.pending,
      ...(partial ? { blocked } : {}),
    };
  };
}

// Keep this calculator only while files, roster, month and carryover choices are unchanged.
export function preparePartialData(files, mentors, coordinator, target, confirmed = new Set()) {
  return preparePerformance(files, mentors, coordinator, target, confirmed, true);
}
export function partialFinalData(
  files,
  mentors,
  coordinator,
  target,
  approved = new Set(),
  confirmed = new Set(),
) {
  return preparePartialData(files, mentors, coordinator, target, confirmed)(approved);
}
// Plain numeric text keeps the destination workbook's number format and borders.
