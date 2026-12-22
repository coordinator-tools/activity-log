import { submissionComplete } from './core.mjs?v=07-23';
export const isComplete = (row) => submissionComplete(row.h, row.x, row.coordinator);
const paths = {
  moon: '<path d="M20.8 13.4A9 9 0 0 1 10.6 3.2a9 9 0 1 0 10.2 10.2Z"/>',
  users:
    '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />\r\n  <path d="M16 3.128a4 4 0 0 1 0 7.744" />\r\n  <path d="M22 21v-2a4 4 0 0 0-3-3.87" />\r\n  <circle cx="9" cy="7" r="4" />\r\n',
  'file-text':
    '<path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z" />\r\n  <path d="M14 2v5a1 1 0 0 0 1 1h5" />\r\n  <path d="M10 9H8" />\r\n  <path d="M16 13H8" />\r\n  <path d="M16 17H8" />\r\n',
  'file-spreadsheet':
    '<path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z" />\r\n  <path d="M14 2v5a1 1 0 0 0 1 1h5" />\r\n  <path d="M8 13h2" />\r\n  <path d="M14 13h2" />\r\n  <path d="M8 17h2" />\r\n  <path d="M14 17h2" />\r\n',
  check: '<path d="M20 6 9 17l-5-5" />\r\n',
  'alert-circle':
    '<circle cx="12" cy="12" r="10" />\r\n  <line x1="12" x2="12" y1="8" y2="12" />\r\n  <line x1="12" x2="12.01" y1="16" y2="16" />\r\n',
  x: '<path d="M18 6 6 18" />\r\n  <path d="m6 6 12 12" />\r\n',
  'chevron-right': '<path d="m9 18 6-6-6-6" />\r\n',
  menu: '<path d="M4 5h16" />\r\n  <path d="M4 12h16" />\r\n  <path d="M4 19h16" />\r\n',
  'shield-check':
    '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />\r\n  <path d="m9 12 2 2 4-4" />\r\n',
  calendar:
    '<path d="M8 2v3" />\r\n  <path d="M16 2v3" />\r\n  <rect x="3" y="3" width="18" height="18" rx="2" />\r\n  <path d="M3 9h18" />\r\n',
  'folder-archive':
    '<circle cx="15" cy="19" r="2" />\r\n  <path d="M20.9 19.8A2 2 0 0 0 22 18V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h5.1" />\r\n  <path d="M15 11v-1" />\r\n  <path d="M15 17v-2" />\r\n',
  'arrow-left': '<path d="m12 19-7-7 7-7" />\r\n  <path d="M19 12H5" />\r\n',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  help: '<circle cx="12" cy="12" r="9.5"/><path d="M9 9a3 3 0 1 1 4 2.82c-.67.26-1 .7-1 1.68M12 17v.1"/>',
  info: '<circle cx="12" cy="12" r="9.5"/><path d="M12 11v5M12 7v.25"/>',
  history: '<path d="M3 4v5h5M3 9a9 9 0 1 1 0 6M12 7v5l3.5 2"/>',
};
function esc(s) {
  return String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
function icon(key, c = '') {
  return (
    '<svg aria-hidden="true" class="' +
    esc(c) +
    '" viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round">' +
    (paths[key] || '') +
    '</svg>'
  );
}
const arrow = icon('chevron-right', 'chevron');
const brand =
  '<div class="brand"><button class="square" id="sidebar-toggle" aria-controls="workspace-sidebar" aria-expanded="false" aria-label="작업 단계">' +
  icon('menu') +
  '</button>' +
  '<button type="button" id="workspace-home" aria-label="Activity Log 홈으로 돌아가기" title="홈으로 돌아가기"><span class="mark" aria-hidden="true"><b></b><b></b><b></b><b></b></span>Activity Log</button></div>';
const stages = ['담당 멘토', '일지 파일', '일지 검토', '활동비 확인', '다운로드 및 복사'];
function stepper(stage) {
  return (
    '<nav aria-label="작업 진행 단계"><ol class="stepper">' +
    stages
      .map(
        (s, j) =>
          '<li ' +
          (j + 1 === stage ? 'aria-current="step"' : j + 1 < stage ? 'class="finished"' : '') +
          '><span>' +
          (j + 1 < stage ? icon('check') + '<small class="sr">완료</small>' : j + 1) +
          '</span><b class="stage-name">' +
          s +
          '</b></li>',
      )
      .join('') +
    '</ol></nav>'
  );
}
function topbar(month, stage) {
  const changeMonth =
    '<button type="button" id="month-switch" aria-haspopup="dialog" aria-controls="month-picker" aria-expanded="false">' +
    icon('calendar', 'month-calendar') +
    '<span class="sr">제출 연월 </span><span id="current-month">' +
    esc(month) +
    '</span>' +
    icon('chevron-right', 'month-chevron') +
    '</button>';
  return (
    brand +
    stepper(stage) +
    '<div class="tools">' +
    changeMonth +
    '<i class="vline"></i><button id="theme-toggle" class="square" aria-label="테마 전환" title="테마 전환">' +
    icon('sun') +
    '</button></div>'
  );
}
function receipt(v) {
  return (
    '<span class="status ' +
    (v ? '' : 'danger') +
    '">' +
    icon(v ? 'check' : 'x') +
    (v ? '제출' : '미제출') +
    '</span>'
  );
}
function result(state) {
  return state === 'clear'
    ? '<span class="caption">이상 없음</span>'
    : state === 'missing'
      ? '<span class="badge danger">' + icon('x') + '파일 누락</span>'
      : '<span class="badge warning">' + icon('alert-circle') + '확인 필요</span>';
}
function summary(all) {
  const complete = all.filter(isComplete),
    review = complete.filter((r) => r.issue),
    pct = all.length ? Math.round((complete.length / all.length) * 100) : 0;
  const items = [
    ['전체 인원', all.length, ''],
    ['파일 제출 완료', complete.length, ''],
    ['미제출', all.length - complete.length, 'danger'],
    ['확인 필요', review.length, 'warning'],
  ];
  const stats = items
    .map(
      ([s, n, c], i) =>
        '<div class="stat"><div class="label">' +
        s +
        '</div><div class="statval"><strong class="' +
        c +
        '">' +
        n +
        '</strong>명' +
        (i === 3 ? '<span class="caption">제출 완료 ' + complete.length + '명 중</span>' : '') +
        '</div></div>',
    )
    .join('');
  const meter =
    all.length > 40
      ? '<progress max="' + all.length + '" value="' + complete.length + '"></progress>'
      : all.map((_, i) => '<b class="' + (i < complete.length ? 'full' : '') + '"></b>').join('');
  return (
    stats +
    '<div class="stat"><div class="row"><span class="strong">파일 제출률</span><strong class="ratio push">' +
    pct +
    '%</strong></div><div class="meter" role="meter" aria-label="파일 제출률" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' +
    pct +
    '" aria-valuetext="' +
    all.length +
    '명 중 ' +
    complete.length +
    '명 제출">' +
    meter +
    '</div></div>'
  );
}
function findingButtons(findings, name) {
  const buttons = findings.map((finding, index) => {
    const { label, carry, applied, missing } = finding;
    const tone = missing ? 'danger' : applied ? 'ok carry-applied' : 'warning';
    const symbol = missing ? 'x' : applied ? 'check' : carry ? 'calendar' : 'alert-circle';
    return (
      '<button type="button" class="finding badge ' +
      tone +
      '" data-finding="' +
      index +
      '" aria-haspopup="dialog" aria-label="' +
      esc(name + ' · ' + label + ' 상세 보기') +
      '">' +
      icon(symbol) +
      esc(label) +
      '</button>'
    );
  });
  return '<div class="finding-list">' + buttons.join('') + '</div>';
}
function tableRow(r) {
  const status = !isComplete(r) ? 'missing' : r.issue ? 'review' : 'clear';
  const findings = r.findings?.length ? findingButtons(r.findings, r.name) : result(status);
  return (
    '<tr role="row" data-person="' +
    esc(r.id) +
    '"><td role="cell">' +
    String(r.id + 1).padStart(2, '0') +
    '</td><td role="cell"><button class="person" type="button" aria-haspopup="dialog" aria-label="' +
    esc(r.name) +
    ' 상세 보기">' +
    esc(r.name) +
    (r.coordinator ? '<span class="role">코디</span>' : '') +
    '</button></td><td role="cell"><span class="mobile-field" aria-hidden="true">한글·PDF</span>' +
    (r.coordinator && !r.h ? '<span class="caption">선택</span>' : receipt(r.h)) +
    '</td><td role="cell"><span class="mobile-field" aria-hidden="true">엑셀일지</span>' +
    receipt(r.x) +
    '</td><td role="cell">' +
    findings +
    '</td><td role="cell">' +
    arrow +
    '</td></tr>'
  );
}
function tableMarkup(markup) {
  return (
    '<div class="tablebox"><table role="table" aria-label="멘토별 제출 및 자동 검토 결과"><colgroup><col class="number-col"><col class="mentor-col"><col class="receipt-col" span="2"><col><col class="arrow-col"></colgroup><thead role="rowgroup"><tr role="row"><th role="columnheader">번호</th><th role="columnheader">담당 멘토</th><th role="columnheader">한글·PDF</th><th role="columnheader">엑셀일지</th><th role="columnheader">검토 결과</th><th role="columnheader" aria-label="상세 보기"></th></tr></thead><tbody role="rowgroup">' +
    markup.join('') +
    '</tbody></table><div class="empty" ' +
    (markup.length ? 'hidden' : '') +
    '>해당하는 멘토가 없습니다.</div></div>'
  );
}

function table(data) {
  return tableMarkup(data.map(tableRow));
}

// The delegated handlers in submission.mjs always read the new report. Keep
// unchanged rows even if the details behind a visible finding have changed.
const previousRows = new WeakMap();
function renderTable(roster, data) {
  const markup = data.map(tableRow);
  const before = previousRows.get(roster);
  const body = before && roster.querySelector('tbody');
  if (!body || body.rows.length !== markup.length) {
    roster.innerHTML = tableMarkup(markup);
  } else {
    for (let i = 0; i < markup.length; i++) {
      if (before[i] !== markup[i]) body.rows[i].outerHTML = markup[i];
    }
  }
  previousRows.set(roster, markup);
}

// Grid layout can strip implicit table semantics in some accessibility trees.
function retainTableRoles(table) {
  const roles = {
    table: 'table',
    thead: 'rowgroup',
    tbody: 'rowgroup',
    tr: 'row',
    th: 'columnheader',
    td: 'cell',
  };
  table.setAttribute('role', roles.table);
  for (const el of table.querySelectorAll('thead,tbody,tr,th,td'))
    el.setAttribute('role', roles[el.localName]);
}
export {
  icon,
  arrow,
  esc,
  stages,
  stepper,
  topbar,
  receipt,
  result,
  summary,
  table,
  renderTable,
  findingButtons,
  retainTableRoles,
};
