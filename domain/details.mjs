import { ext, pad, activityDate, clock } from './common.mjs';
import { dateExample } from './dates.mjs';
export function displayFileName(name) {
  const extension = ext(name),
    labels = {
      hwp: '한글파일',
      hwpx: '한글파일',
      hwtx: '한글파일',
      pdf: 'PDF파일',
      xls: '엑셀파일',
      xlsx: '엑셀파일',
    };
  return labels[extension] ? `${name.replace(/\.[^.]+$/, '')} ${labels[extension]}` : name;
}
export function readableIssueText(text) {
  return String(text ?? '').replace(
    /파일명 (\d+)월 \/ 내용 ([\d·]+)월: 월 확인 필요/g,
    (_, month, months) =>
      `${month}월 파일에 ${months
        .split('·')
        .filter((m) => +m !== +month)
        .map((m) => +m + '월')
        .join('·')} 내용 혼합. 수정 필요.`,
  );
}
export function detailIssue(issue) {
  const match = String(issue.text ?? '').match(/^(.+?\.(?:hwp|hwpx|hwtx|pdf|xls|xlsx)):\s*/i);
  const file = issue.file || match?.[1] || '';
  return {
    ...issue,
    file,
    title: file ? displayFileName(file) : '',
    text: readableIssueText(match ? issue.text.slice(match[0].length) : issue.text),
  };
}
export function correctionDescription(item) {
  if (item.kind === 'empty-activity-row')
    return '빈 활동 행을 삭제하고 실적과 활동비에서 제외했습니다.';
  const from = String(item.from ?? ''),
    to = String(item.to ?? '');
  const hidden = /[\u200b-\u200d\u2060\ufeff]/g;
  const clean = (s) => s.replace(hidden, '');
  const compact = (s) => clean(s).replace(/\s/g, '');
  const whitespace = compact(from) === compact(to) && from !== to;
  let reason = '값 수정';
  if (whitespace) {
    if (clean(from) !== from || clean(to) !== to) reason = '보이지 않는 문자 제거';
    else reason = from.trim() === to.trim() ? '앞뒤 공백 제거' : '띄어쓰기 정리';
  } else if (from.normalize('NFKC') === to.normalize('NFKC')) reason = '문자 표기 통일';
  else if (from.trim() !== from || to.trim() !== to) reason = '값 수정 및 앞뒤 공백 제거';
  else if (item.field === '활동일자' || item.field === '활동일자 형식') {
    try {
      if (activityDate(from) === activityDate(to)) reason = '날짜 형식 통일';
    } catch {
      /* 형식 변환이 불가능하면 기존 수정 사유를 유지한다. */
    }
  } else if (item.field === '시작시간' || item.field === '활동시간') {
    try {
      if (clock(from, item.field === '활동시간') === clock(to, item.field === '활동시간'))
        reason = '시간 표기 통일';
    } catch {
      /* 형식 변환이 불가능하면 기존 수정 사유를 유지한다. */
    }
  }
  const visible = (s) =>
    s
      .replace(/\r\n|[\r\n]/g, '↵')
      .replace(/\t/g, '⇥')
      .replace(/\s/g, '_')
      .replace(hidden, '[숨은 문자]');
  const marked = whitespace || reason.includes('공백');
  const display = (s) => (s ? (marked ? visible(s) : s) : '(빈 값)');
  const shown = display(from) + display(to),
    legend = marked
      ? [
          ['⇥', '탭'],
          ['↵', '줄바꿈'],
        ]
          .filter(([symbol]) => shown.includes(symbol))
          .map(([symbol, label]) => `${symbol}: ${label}`)
          .join(' · ')
      : '';
  return `${item.field}: ${reason} · “${display(from)}” → “${display(to)}”${legend ? ` (${legend})` : ''}`;
}
// Presentation metadata only: original records and correction values stay intact.
export function reviewDetailFields(raw, target = '') {
  const issue = detailIssue(raw),
    item = raw.correction;
  if (raw.monthMismatch) {
    const m = raw.monthMismatch;
    return {
      heading: displayFileName(raw.file),
      entryTitle: '활동 월 불일치',
      fields: [
        ['미흡 사항', m.problem],
        ['해당 기록', m.positions.join('\n')],
        ['수정 방법', m.advice],
        ['처리 결과', '해당 행은 실적과 활동비에서 제외됩니다.'],
      ],
      numbered: false,
    };
  }
  const formatDate = (value) => {
    const m = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? `${m[1]}년 ${m[2]}월 ${m[3]}일` : '확인 필요';
  };
  const person = issue.person || '파일 확인';
  const file = issue.file || item?.file || '',
    fileHeading = item
      ? file.replace(/\.xlsx?$/i, '') || person
      : file
        ? displayFileName(file)
        : person,
    location = raw.location || item?.location,
    knownDate = raw.date || item?.date || raw.repairHint?.date;
  const sheetPrefix =
    item && !(location?.sheetCount > 1) ? '' : (location?.sheet || '엑셀') + ' · ';
  const entryTitle = location
    ? `${sheetPrefix}${location.row}행${item?.columnAddress ? ' · ' + item.columnAddress : ''}${knownDate ? ' · ' + formatDate(knownDate) : ''}`
    : undefined;
  if (item?.kind === 'empty-activity-row') {
    return {
      heading: fileHeading,
      entryTitle: entryTitle + ' · 빈 활동 행 삭제',
      fields: [
        ['수정 내용', correctionDescription(item)],
        ['빈 셀', location.addresses.join(' · ')],
        ['수정 기준', item.source],
      ],
      numbered: false,
    };
  }
  if (raw.recordProblems) {
    const value = (v) =>
      v === null || v === undefined || !String(v).trim()
        ? '비어 있음'
        : String(v).replace(/\s/g, '_');
    const problems = raw.recordProblems,
      labels = problems.map((p) => `${p.field}(${p.address || '셀 확인'})`),
      current = problems.map((p) => `${p.field} [${p.address || '셀 확인'}]: ${value(p.value)}`);
    if (problems.some((p) => p.column === 7) && !problems.some((p) => p.column === 6))
      current.unshift(
        `시작시간 [${location?.columns?.[6] || 'G열'}]: ${value(raw.recordValues?.start)}`,
      );
    const allBlank = problems.every(
      (p) => p.value === null || p.value === undefined || !String(p.value).trim(),
    );
    const elapsedHint = problems
      .find((p) => p.column === 7)
      ?.reason.match(/활동시간은 (\d{4})입니다/);
    const suggestion = elapsedHint
      ? '활동시간 칸에는 실제 소요 시간을 입력합니다. 위 시간이 맞으면 ' +
        location.columns[7] +
        '에 ' +
        elapsedHint[1] +
        '을 입력해주세요.'
      : allBlank
        ? '원본 일지와 대조해 비어 있는 항목을 채워주세요.'
        : problems.some((p) => p.reason.includes('자정'))
          ? '시작시간과 활동시간을 원본 일지와 대조하고 날짜가 넘어가는 활동인지 확인해주세요.'
          : '원본 일지와 대조하여 활동일자는 숫자 8자리, 시작시간은 HHMM, 활동시간은 두 시각의 차이를 HHMM으로 기재해주세요.';
    return {
      heading: fileHeading,
      entryTitle,
      fields: [
        ...(raw.date ? [['날짜', formatDate(raw.date)]] : []),
        [
          '미흡 사항',
          problems
            .map(
              (p, i) =>
                `${labels[i]}: ${p.reason.replace(/^활동일자를 확인하세요:\s*/, '').replace(/^빈 값$/, '비어 있습니다.')}`,
            )
            .join('\n'),
        ],
        ['현재 값', current.join('\n')],
        ['수정 방법', suggestion],
      ],
      numbered: false,
    };
  }
  if (raw.rangeMismatch)
    return {
      heading: fileHeading,
      entryTitle,
      fields: [
        ['날짜', formatDate(raw.date)],
        ['미흡 사항', `선택한 제출 연월 ${raw.rangeMismatch.target} 이후의 활동일입니다.`],
        ['현재 값', `${raw.rangeMismatch.address || '활동일자'}: ${raw.rangeMismatch.value}`],
        [
          '수정 방법',
          '활동일자를 원본 일지와 대조해주세요. 다른 제출 월의 파일이라면 해당 월 작업에서 넣어주세요.',
        ],
      ],
      numbered: false,
    };
  if (raw.repairHint?.kind === 'invalid-date')
    return {
      heading: fileHeading,
      entryTitle: '활동일 오류 · ' + raw.repairHint.current,
      fields: [
        ['미흡 사항', issue.text],
        ['수정 방법', '일지의 활동일을 확인해 실제 날짜로 수정한 뒤 다시 넣어주세요.'],
      ],
      numbered: false,
    };
  if (raw.repairHint?.kind === 'source-unavailable')
    return {
      heading: fileHeading,
      entryTitle: '파일 읽기 실패',
      fields: [
        ['수정 방법', '2단계 일지 파일에서 이 파일만 빼고, 기기에 저장된 원본을 다시 넣어주세요.'],
      ],
      numbered: false,
    };
  if (raw.repairHint)
    return {
      heading: fileHeading,
      entryTitle,
      fields: [
        ['날짜', formatDate(raw.repairHint.date)],
        [
          '미흡 사항',
          String(issue.text).replace(/^\d{4}년\s*\d{1,2}월\s*\d{1,2}일\s*활동의\s*/, ''),
        ],
        ['현재 표기', raw.repairHint.current],
        ['수정 방법', raw.repairHint.suggestion],
      ],
      numbered: false,
    };
  if (raw.notation)
    return {
      heading: fileHeading,
      entryTitle,
      fields: [
        ['날짜', formatDate(raw.date)],
        ['미흡 사항', raw.text],
        ['현재 표기', raw.notation.from],
        ['수정 양식', raw.notation.to],
      ],
      numbered: false,
    };
  if (item) {
    const names = {
      시작시간: '시작 시간',
      활동시간: '활동 시간',
      활동내용: '활동 내용',
      활동일자: '활동 일자',
      '활동일자 형식': '활동 일자 형식',
    };
    const field = names[item.field] || item.field;
    const detail = correctionDescription(item).slice(item.field.length + 2);
    const description =
      item.source === '활동 명칭 표준'
        ? `활동 내용 양식 수정 - ${detail.slice(detail.indexOf(' · ') + 3)}`
        : `${field} ${detail.replace(' · ', ' - ')}`;
    const sourceFile = /\.(?:hwp|hwpx|hwtx|pdf)$/i.test(item.source || '');
    const basis = sourceFile
      ? `${displayFileName(item.source)} 활동 ${item.sourceRow || item.row}번째를 기준으로 변경했습니다.`
      : item.source || '표준 양식';
    return {
      heading: fileHeading,
      entryTitle,
      fields: [
        ['날짜', formatDate(item.date)],
        ['수정 내용', description],
        ['수정 기준', basis],
      ],
      numbered: false,
    };
  }
  const heading = fileHeading;
  if (issue.category === '활동 확인 필요' && String(issue.text).includes('오전·오후')) {
    const date = String(issue.text).match(/\d{4}-\d{2}-\d{2}/)?.[0];
    const times = [...String(issue.text).matchAll(/\d{2}:\d{2}~\d{2}:\d{2}/g)].map((m) => m[0]);
    return {
      heading: fileHeading,
      entryTitle,
      fields: [
        ['날짜', formatDate(date)],
        ...(raw.relatedFile ? [['대조 파일', displayFileName(raw.relatedFile)]] : []),
        ['미흡 사항', '일지의 오전·오후가 불명확합니다. 엑셀 시간을 자동 수정하지 않았습니다.'],
        ['현재 표기', times.length > 1 ? `일지 ${times[0]} / 엑셀 ${times[1]}` : issue.text],
        [
          '수정 양식',
          times.length > 1
            ? `${times[0]} 또는 ${times[1]} · 실제 활동 시간 확인 후 24시간제로 기재해주세요.`
            : '실제 활동 시간을 확인한 뒤 24시간제로 기재해주세요.',
        ],
      ],
      numbered: true,
    };
  }
  if (issue.category === '미제출')
    return { heading, plain: issue.text, fields: [], numbered: false };
  const text = String(issue.text || '');
  const iso = text.match(/\b\d{4}-\d{2}-\d{2}\b/),
    korean = text.match(/(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일/),
    day = text.match(/(\d{1,2})월\s*(\d{1,2})일/);
  const date =
    issue.date ||
    iso?.[0] ||
    (korean
      ? `${korean[1]}-${pad(korean[2])}-${pad(korean[3])}`
      : day && /^\d{4}-\d{2}$/.test(target)
        ? `${target.slice(0, 4)}-${pad(day[1])}-${pad(day[2])}`
        : '');
  let problem = text
    .replace(/^\d{4}-\d{2}-\d{2}\s*[:·]\s*/, '')
    .replace(
      '종료 시간이 시작 시간보다 이르거나 같습니다.',
      '시작 시간이 종료 시간보다 늦거나 같습니다.',
    );
  const activity = problem.match(/엑셀의\s*[‘“"'](.+?)[’”"']과 일지의 학습 내용을/);
  if (activity)
    problem = `엑셀의 “${activity[1]}”과 일지의 학습 내용을 대조해주세요. 문제 없을 시 넘어가셔도 좋습니다.`;
  const fields = [
    ['날짜', formatDate(date)],
    ...(raw.relatedFile ? [['대조 파일', displayFileName(raw.relatedFile)]] : []),
    [activity ? '확인 사항' : '미흡 사항', problem],
  ];
  if (/\.(?:hwp|hwpx|hwtx|pdf)$/i.test(issue.file || '')) {
    let template = '안내된 항목을 원본 일지에서 확인한 뒤 수정해주세요.';
    if (/필수 작성 항목/.test(problem))
      template = '해당 항목을 실제 활동 내용에 맞게 작성해주세요.';
    else if (/빈 작성|빈 활동/.test(problem))
      template =
        '사용하지 않는 빈 활동 행은 삭제하고, 작성이 필요한 칸은 실제 내용으로 채워주세요.';
    else if (/작성일/.test(problem)) template = dateExample(raw.writingMonth || target);
    else if (/날짜|시간/.test(problem))
      template = dateExample(knownDate?.slice(0, 7) || target) + ' / 15:00~16:00';
    if (issue.category !== '활동 확인 필요') fields.push(['수정 양식', template]);
  }
  return { heading, entryTitle, fields, numbered: issue.category === '활동 확인 필요' };
}
