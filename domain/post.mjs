import { participantNames } from './common.mjs';
import { selectJournal } from './files.mjs';
import { journalMonth, groupBy } from './monthly.mjs';
// Use the final journal when available. Coordinator Excel rows alone do not count.
export function mentorActivityCounts(files, rows, target, coordinator = '') {
  const inMonth = (r) => r.date?.startsWith(target + '-');
  const sessions = groupBy(
    rows.filter((r) => r.person !== coordinator && inMonth(r)),
    (r) => r.person,
  );
  const journals = files.filter(
    (f) => f.info.kind === 'journal' && f.info.person && journalMonth(f, target) === target,
  );
  for (const [person, own] of groupBy(journals, (f) => f.info.person)) {
    const { file } = selectJournal(own);
    if (!file || file.error) continue;
    const current = file.records.filter(inMonth);
    if (current.length) sessions.set(person, current);
  }
  const counts = new Map();
  for (const [person, records] of sessions) {
    counts.set(person, new Set(records.map((r) => [r.date, r.start, r.end].join('|'))).size);
  }
  return counts;
}

export function activeMentorNames(files, rows, target, coordinator = '') {
  return [...mentorActivityCounts(files, rows, target, coordinator).keys()];
}

export function cafePostText(mentors, coordinator, activity = new Map()) {
  coordinator = String(coordinator).trim();
  const people = participantNames(mentors, coordinator).sort((a, b) =>
    a === coordinator ? -1 : b === coordinator ? 1 : a.localeCompare(b, 'ko'),
  );
  // Older name-only lists establish participation but do not give a session count.
  const counts =
    activity instanceof Map ? activity : new Map([...activity].map((name) => [name, null]));
  const label = (name) => (name === coordinator ? name + '(코디)' : name);
  const sections = [
    ['담당 멘토', people],
    ['활동 멘토', people.filter((n) => counts.has(n))],
    ['미활동 멘토', people.filter((n) => !counts.has(n))],
  ];
  const singleSession = people.filter((name) => counts.get(name) === 1);
  if (singleSession.length) sections.push(['2회 미만 활동 멘토', singleSession]);
  const lines = sections.map(([title, list]) => {
    const heading = title + '(' + list.length + '명)';
    return list.length ? heading + '\n' + list.map(label).join(', ') : heading;
  });
  return [...lines, '특이사항\n-'].join('\n\n');
}
