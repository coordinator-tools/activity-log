export const participantNames = (mentors, coordinator = '') => [
  ...new Set([coordinator, ...mentors].map((n) => String(n).trim()).filter(Boolean)),
];
export const HEADERS = [
  '봉사자명',
  '주민번호',
  '1365포털 ID',
  '봉사코드',
  '활동내용',
  '활동일자',
  '시작시간',
  '활동시간',
  '수요처(자)ID',
  '소속',
];
export const ALLOWED = ['hwp', 'hwpx', 'hwtx', 'pdf', 'xls', 'xlsx'];
export const norm = (s) =>
  String(s ?? '')
    .normalize('NFKC')
    .replace(/[\s_()[\].-]/g, '');
export const ext = (name) => name.split('.').at(-1).toLowerCase();
export const escapeXML = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c],
  );
const pad = (n) => String(n).padStart(2, '0');
export function validDate(y, m, d) {
  const a = new Date(Date.UTC(+y, +m - 1, +d));
  if (a.getUTCFullYear() != +y || a.getUTCMonth() + 1 != +m || a.getUTCDate() != +d) {
    const label = `${y}년 ${+m}월 ${+d}일`;
    const rule =
      +m >= 1 && +m <= 12
        ? `${y}년 ${+m}월은 ${new Date(Date.UTC(+y, +m, 0)).getUTCDate()}일까지입니다.`
        : '월은 1월부터 12월까지입니다.';
    const error = Error(label + '은 존재하지 않는 날짜입니다. ' + rule);
    error.problem = { kind: 'invalid-date', current: label };
    throw error;
  }
  return `${y}-${pad(m)}-${pad(d)}`;
}
export function activityDate(v) {
  if (v instanceof Date) return validDate(v.getFullYear(), v.getMonth() + 1, v.getDate());
  const s = String(v ?? '')
    .trim()
    .replace(/^'/, '');
  const m =
    s.match(/^(\d{4})(\d{2})(\d{2})(?:\.0)?$/) || s.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})$/);
  if (!m) throw Error(`활동일자를 확인하세요: ${s || '빈 값'}`);
  return validDate(...m.slice(1));
}
export function clock(v, duration = false) {
  if (v instanceof Date) {
    if (duration) throw Error('활동시간은 시간 길이로 입력해주세요.');
    return `${pad(v.getHours())}:${pad(v.getMinutes())}`;
  }
  let s = String(v ?? '')
    .trim()
    .replace(/^'/, '');
  if (!s) throw Error('활동 시간 값이 비어 있습니다.');
  if (typeof v === 'number' && v > 0 && v < 1) {
    const n = Math.round(v * 1440);
    s = `${pad(Math.floor(n / 60))}${pad(n % 60)}`;
  }
  let m = s.match(/^(\d{1,2})\s*:\s*(\d{2})$/);
  if (!m) {
    s = s.replace(/\.0$/, '').padStart(4, '0');
    m = s.match(/^(\d{2})(\d{2})$/);
  }
  if (!m || +m[2] > 59 || (!duration && +m[1] > 23) || (duration && +m[1] * 60 + +m[2] <= 0))
    throw Error('활동 시간 표기를 확인하세요.');
  return `${pad(+m[1])}:${pad(+m[2])}`;
}
const minutes = (s) => +s.slice(0, 2) * 60 + +s.slice(3);
export { pad, minutes };
