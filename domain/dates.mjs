import { pad, validDate, clock } from './common.mjs';
// Normalize typography only; calendar and clock validation still reject invalid values.
export function normalizeJournalText(original = '') {
  const years = [
    ...new Set(
      [
        ...String(original).matchAll(
          /(?<!\d)(20\d{2})\s*[.년/-]\s*\d{1,2}\s*[.월/-]\s*\d{1,2}(?!\d)/g,
        ),
      ].map((m) => m[1]),
    ),
  ];
  return String(original)
    .normalize('NFKC')
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/[‐‑‒–—−]/g, '-')
    .replace(
      /(?<!\d)(\d(?:[ \t]*\d){3})\s*([./-]|년)\s*(\d(?:[ \t]*\d)?)\s*([./-]|월)\s*(\d(?:[ \t]*\d)?)(?!\d)/g,
      (_, y, a, m, b, d) =>
        `${y.replace(/\s/g, '')}${a}${m.replace(/\s/g, '')}${b}${d.replace(/\s/g, '')}`,
    )
    .replace(
      /(\(\s*(?:오전|오후)?\s*\d{1,2}\s*:\s*\d{2}\s*[~\-〜]\s*(?:오전|오후)?\s*\d{1,2}\s*:\s*)(\d)\s+(\d)(\s*\))/g,
      '$1$2$3$4',
    )
    .replace(
      /(?<!\d)(\d[ \t]+\d|\d{1,2})\s*:\s*(\d[ \t]+\d|\d{2})(?!\d)/g,
      (_, h, m) => `${h.replace(/\s/g, '')}:${m.replace(/\s/g, '')}`,
    )
    .replace(/(?<!\d)(\d{1,2})\s*[;；]\s*(\d{2})(?!\d)/g, '$1:$2')
    .replace(
      /(\(\s*(?:오전|오후)?\s*\d{1,2}:\d{2})\s*:\s*((?:오전|오후)?\s*\d{1,2}:\d{2}\s*\))/g,
      '$1~$2',
    )
    .replace(/(?<!\d)(\d{4})(\d{2})(\d{2})(?!\d)/g, '$1.$2.$3')
    .replace(/(?<!\d)(\d{4})(\d{2})([./-])(\d{1,2})(?!\d)/g, '$1.$2.$4')
    .replace(
      /(?<!\d)(\d{4})\s*[.년/-]\s*(\d{1,2})[ \t]+(\d{1,2})(?!\d)(?=\s*[.일]*\s*\()/g,
      '$1.$2.$3',
    )
    .replace(
      /(?<!\d)(\d{2,3})\s*[./-]\s*(\d{1,2})\s*[./-]\s*(\d{1,2})(?!\d)(?=\s*[.일]*\s*\()/g,
      (all, y, m, d) =>
        years.length === 1 && years[0].endsWith(y) ? `${years[0]}.${m}.${d}` : all,
    )
    .replace(
      /(\d{4}\s*[.년/-]\s*\d{1,2}\s*[.월/-]\s*\d{1,2}\s*[.일]*\s*)\(\s*(\d{1,4})\s*[~\-〜]\s*(\d{1,4})\s*\)/g,
      (_, date, start, end) => {
        const time = (v) => (v.length <= 2 ? `${v}:00` : `${v.slice(0, -2)}:${v.slice(-2)}`);
        return `${date}(${time(start)}~${time(end)})`;
      },
    )
    .replace(/(\d{1,2})\s*시(?:\s*(\d{1,2})\s*분)?/g, (_, h, m) => `${h}:${pad(m ?? 0)}`);
}
const journalDatePattern = String.raw`(?<!\d)(\d{4})\s*(?:[.\/-]\s*|년\s*)+(\d{1,2})\s*(?:[.\/-]\s*|월\s*)+(\d{1,2})(?!\d)`;
const yearlessActivityPattern = String.raw`(^|\n)[ \t]*(\d{1,2})\s*월\s*(\d{1,2})\s*일(?=\s*\(?\s*(?:오전|오후)?\s*\d{1,2}\s*:)`;
function restoreActivityYears(original) {
  const text = String(original || '');
  let dates;
  return text.replace(
    new RegExp(yearlessActivityPattern, 'g'),
    (raw, prefix, month, day, offset) => {
      if (/\d{4}\s*(?:년|[./-])\s*$/.test(text.slice(Math.max(0, offset - 24), offset))) return raw;
      dates ??= journalWritingDates(text).filter((d) => d.date);
      const years = new Set();
      for (const { date } of dates) {
        const [y, m, d] = date.split('-').map(Number);
        if (m === +month) years.add(y);
        else if (d <= 7) {
          const previous = new Date(Date.UTC(y, m - 1, 0));
          if (previous.getUTCMonth() + 1 === +month) years.add(previous.getUTCFullYear());
        }
      }
      if (years.size !== 1)
        throw journalContentError(
          `${month}월 ${day}일 활동의 연도가 빠져 있으며 작성일로 확정할 수 없습니다. 활동 날짜에 네 자리 연도를 기재해주세요.`,
        );
      return `${prefix}${[...years][0]}년 ${month}월 ${day}일`;
    },
  );
}
function journalContentError(message) {
  return Object.assign(Error(message), { problem: { kind: 'journal-content' } });
}
export function parseJournalText(original) {
  let text = normalizeJournalText(restoreActivityYears(original));
  if (/(?<!\d)\d{2,3}\s*[./-]\s*\d{1,2}\s*[./-]\s*\d{1,2}\s*[.일]*\s*\(/.test(text))
    throw journalContentError(
      '활동 날짜의 축약되거나 누락된 연도를 확정할 수 없습니다. 연도를 네 자리로 기재해주세요.',
    );
  const readable = text.replace(
    new RegExp(
      '(' +
        journalDatePattern +
        String.raw`\s*[.일]*)\s*(?:멘티\s*(?:자택|집)|멘토\s*(?:자택|집)|[가-힣]{0,16}(?:지역아동센터|복지관)|ZOOM|온라인)\s*(?=\(?\s*(?:오전|오후)?\s*\d{1,2}\s*:)`,
      'g',
    ),
    '$1 ',
  );
  const re = new RegExp(
    journalDatePattern +
      String.raw`\s*[.일]*\s*(?:\([월화수목금토일](?:요일)?\)\s*)?(?:\(\s*)?(오전|오후)?\s*(\d{1,2})\s*:\s*(\d{2})(?!\d)\s*[~\-〜]\s*(오전|오후)?\s*(\d{1,2})\s*:\s*(\d{2})(?!\d)\s*\)?`,
    'g',
  );
  text = readable;
  const invalidYear = text.match(
    /(?<!\d)(\d{5,})\s*[./-]\s*\d{1,2}\s*[./-]\s*\d{1,2}\s*[.일]*\s*\(?\s*(?:오전|오후)?\s*\d{1,2}\s*:/,
  );
  if (invalidYear)
    throw journalContentError(
      `활동 날짜의 연도가 ${invalidYear[1]}로 적혀 있습니다. 연도를 네 자리로 수정해주세요.`,
    );
  const matches = [...text.matchAll(re)];
  const candidates = [
    ...text.matchAll(
      new RegExp(
        journalDatePattern +
          String.raw`\s*[.일]*\s*(?:\([월화수목금토일](?:요일)?\)\s*)?\(\s*(?:오전|오후)?\s*\d{1,2}\s*:`,
        'g',
      ),
    ),
  ];
  const matchedPositions = new Set(matches.map((m) => m.index));
  const missing = candidates.find((c) => !matchedPositions.has(c.index));
  if (missing) {
    const date = validDate(missing[1], missing[2], missing[3]);
    const tail = text.slice(missing.index + missing[0].length),
      clockTail = tail.match(/^\s*\d{2}(?!\d)\s*[~\-〜]/);
    const partialEnd =
      clockTail && tail.slice(clockTail[0].length).match(/^\s*((?:오전|오후)?\s*\d{1,4})\s*\)/);
    if (partialEnd) {
      const current =
        missing[0].slice(missing[0].lastIndexOf('(') + 1) + clockTail[0] + partialEnd[1];
      const error = Error(
        `${missing[1]}년 ${+missing[2]}월 ${+missing[3]}일 활동의 종료 시간이 ‘${partialEnd[1].trim()}’으로만 적혀 있어 시각을 확인할 수 없습니다.`,
      );
      error.problem = {
        kind: 'incomplete-end',
        date,
        current: current.replace(/\s/g, ''),
        suggestion:
          '실제 종료 시각을 확인해 시와 분을 콜론으로 구분하여 적어주세요. 한글 원본 수정 후 파일을 다시 넣어주세요.',
      };
      throw error;
    }
    const afterSeparator = clockTail && tail.slice(clockTail[0].length).trimStart();
    if (
      clockTail &&
      (!/^(?:오전|오후)?\s*\d/.test(afterSeparator) ||
        new RegExp('^' + journalDatePattern).test(afterSeparator))
    ) {
      const error = Error(
        +missing[1] +
          '년 ' +
          Number(missing[2]) +
          '월 ' +
          Number(missing[3]) +
          '일 활동의 종료 시간이 비어 있습니다. 실제 종료 시간을 확인해 기재해주세요.',
      );
      error.problem = {
        date,
        current: (missing[0] + clockTail[0]).trim(),
        suggestion: '원본 일지에 실제 종료 시간을 시:분 형식으로 추가한 뒤 파일을 다시 넣어주세요.',
      };
      throw error;
    }
    throw journalContentError(
      `${missing[1]}년 ${+missing[2]}월 ${+missing[3]}일 활동의 시작·종료 시간에 빠진 값이나 잘못된 표기가 있습니다. 시간과 분을 모두 기재해주세요.`,
    );
  }

  if (!matches.length)
    throw Error(
      '활동 날짜·시간을 읽지 못했습니다. 활동 표의 날짜와 시작·종료 시간 표기를 확인해주세요.',
    );
  const time = (h, m, period) => {
    h = +h;
    if (period) {
      if (h < 1 || h > 12) throw Error('오전·오후 시간은 1~12시로 입력해주세요.');
      h = (h % 12) + (period === '오후' ? 12 : 0);
    }
    return clock(`${h}:${m}`);
  };
  return matches.map((m, i) => {
    const date = validDate(m[1], m[2], m[3]);
    function readTime(offset, period, label) {
      try {
        return time(m[offset], m[offset + 1], period);
      } catch (error) {
        const current = [m[offset - 1], m[offset] + ':' + m[offset + 1]].filter(Boolean).join(' ');
        const suggestion =
          '원본 일지에서 ' +
          label +
          '을 확인해주세요. ' +
          (period ? '오전·오후는 1~12시' : '시간은 0~23시') +
          ', 분은 0~59분으로 입력해주세요.';
        error.message =
          date + ' 활동의 ' + label + ' 표기 ‘' + current + '’가 잘못되었습니다. ' + suggestion;
        error.problem = { date, current, suggestion };
        throw error;
      }
    }
    return {
      periodExplicit: !!(m[4] || m[7]),
      date,
      start: readTime(5, m[4], '시작 시간'),
      end: readTime(8, m[7] || (+m[8] <= 12 ? m[4] : ''), '종료 시간'),
      content: text.slice(m.index + m[0].length, matches[i + 1]?.index ?? text.length).trim(),
    };
  });
}
// Preserve original notation for review even when the parser can recover it.
export function journalNotationIssues(original, records = []) {
  const text = String(original || '').normalize('NFKC'),
    issues = [],
    used = new Set();
  const dateRe =
    /(?<!\d)(\d{4}|\d{2,3})\s*([./-]|년)\s*(\d{1,2})(\s*[./-]\s*|\s*월\s*|[ \t]+)(\d{1,2})(?!\d)[ \t.일]*/g;
  const location = String.raw`멘티\s*(?:자택|집)|멘토\s*(?:자택|집)|[가-힣]{0,16}(?:지역아동센터|복지관)|ZOOM|온라인`;
  const following = new RegExp(
    String.raw`^\s*(?:\([월화수목금토일](?:요일)?\)\s*)?(?:(${location})\s*)?(\(?\s*(?:오전|오후)?\s*\d{1,4}(?:\s*[:;]\s*\d{1,2})?\s*(?:[~\-〜]|:(?=\s*(?:오전|오후)?\s*\d{1,2}\s*[:;]))\s*(?:오전|오후)?\s*\d{1,4}(?:\s*[:;]\s*\d{1,2})?(?!\d)\s*\)?)`,
  );
  for (const m of text.matchAll(dateRe)) {
    const tail = text.slice(m.index + m[0].length),
      next = tail.match(following);
    if (!next) continue;
    const index = records.findIndex(
      (r, i) =>
        !used.has(i) &&
        +r.date?.slice(5, 7) === +m[3] &&
        +r.date?.slice(8) === +m[5] &&
        r.date.slice(0, 4).endsWith(m[1]),
    );
    if (index < 0) continue;
    used.add(index);
    const r = records[index],
      reasons = [];
    if (next[1])
      reasons.push(
        '날짜와 시간 사이에 장소가 기재되어 있습니다. 날짜·시간·장소 순서로 정리해주세요.',
      );
    if (/\d{1,2}:\d{2}\s*:\s*\d{1,2}:\d{2}/.test(next[2]))
      reasons.push(
        '시작·종료 시간 사이 구분자가 콜론(:)으로 적혀 있습니다. 물결표(~)로 수정해주세요.',
      );
    if (next[2].includes(';'))
      reasons.push('시간 구분자에 세미콜론(;)이 있습니다. 콜론(:)으로 수정해주세요.');
    if (/^\s+$/.test(m[4])) reasons.push('활동 날짜의 월·일 사이 구분점이 빠져 있습니다.');
    if (m[1].length < 4)
      reasons.push(`활동 연도가 ${m[1].length}자리로 적혀 있습니다. 네 자리로 기재해주세요.`);
    if (!/[:;]/.test(next[2]))
      reasons.push('활동 시간이 축약되어 있습니다. 시작·종료 시간의 시와 분을 모두 기재해주세요.');
    if (!reasons.length) continue;
    const from = [m[0].trim(), next[1], next[2].trim()].filter(Boolean).join('\n');
    const to = [r.date.replaceAll('-', '.'), `(${r.start}~${r.end})`, next[1]]
      .filter(Boolean)
      .join('\n');
    issues.push({
      date: r.date,
      sourceRow: index + 1,
      text: reasons.join(' '),
      notation: { from, to },
    });
  }
  for (const m of text.matchAll(new RegExp(yearlessActivityPattern, 'g'))) {
    const next = text.slice(m.index + m[0].length).match(following);
    if (!next) continue;
    const index = records.findIndex(
      (r, i) => !used.has(i) && +r.date?.slice(5, 7) === +m[2] && +r.date?.slice(8) === +m[3],
    );
    if (index < 0) continue;
    used.add(index);
    const r = records[index];
    issues.push({
      date: r.date,
      sourceRow: index + 1,
      text: '활동 날짜에 연도가 없습니다. 작성일을 기준으로 읽었으므로 원본 활동 날짜에 네 자리 연도를 추가해주세요.',
      notation: {
        from: `${m[2]}월 ${m[3]}일\n${next[2].trim()}`,
        to: `${r.date.replaceAll('-', '.')}\n(${r.start}~${r.end})`,
      },
    });
  }
  return issues;
}

// Signature dates may appear before the activity table in PDF text order.
export function journalWritingDates(original = '') {
  const text = normalizeJournalText(original).replace(
      /(?<!\d)(\d{4})\s*[.년/-]\s*(\d{1,2})[ \t]+(\d{1,2})\s*[.일]*\s*(?=(?:담\s*당\s*자|작\s*성\s*자|확\s*인\s*자)\s*[:：])/g,
      '$1.$2.$3. ',
    ),
    found = [];
  const pattern = new RegExp(journalDatePattern, 'g');
  for (const match of text.matchAll(pattern)) {
    const before = text.slice(Math.max(0, match.index - 60), match.index);
    const after = text.slice(match.index + match[0].length, match.index + match[0].length + 150);
    const labeled = /(?:작\s*성\s*일(?:\s*자)?|제\s*출\s*일(?:\s*자)?)\s*[:：]?\s*$/.test(before);
    const signature =
      /^[\s.일]*(?:\(?[월화수목금토일](?:요일)?\)?\s*)?(?:담\s*당\s*자|작\s*성\s*자|확\s*인\s*자)(?:\s*[:：]|\s+)/.test(
        after,
      );
    const titleDate =
      /멘\s*토\s*링\s*활\s*동\s*일\s*지\s*$/.test(before) &&
      /^[\s.일]*(?:멘\s*토\s*명|멘\s*티\s*명|담\s*당\s*자)/.test(after);
    if (!labeled && !signature && !titleDate) continue;
    const label = `${match[1]}년 ${+match[2]}월 ${+match[3]}일`;
    let date = null,
      calendarError;
    try {
      date = validDate(match[1], match[2], match[3]);
    } catch (error) {
      calendarError = error.message;
    }
    if (!found.some((x) => x.label === label))
      found.push({
        date,
        label,
        ...(calendarError ? { calendarError } : {}),
        ...(/^\s*\.{2,}/.test(after) ? { formatIssue: true } : {}),
      });
  }
  return found;
}
// Display a date in the journal month, including previously submitted months.
function dateExample(month) {
  if (!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(month)) return 'YYYY.MM.DD';
  const [year, m] = month.split('-').map(Number);
  return new Date(Date.UTC(year, m, 0)).toISOString().slice(0, 10).replaceAll('-', '.');
}
const invalidWritingMessage = (writing) =>
  '작성일로 적힌 ' + writing.calendarError + ' 실제 작성일을 확인해주세요.';
// Only the extracted dates depend on the text alone. Month and activity
// checks must be run against the current submission, even for the same file.
const writingDateCache = new WeakMap();
function writingDatesFor(file) {
  const text = file.text ?? '';
  const cached = writingDateCache.get(file);
  if (cached?.text === text) return cached.dates;
  const dates = journalWritingDates(text);
  writingDateCache.set(file, { text, dates });
  return dates;
}
export function journalWritingIssues(text, target, records = []) {
  return checkWritingDates(journalWritingDates(text), target, records);
}
function checkWritingDates(dates, target, records) {
  if (!dates.length)
    return [
      '일지 작성일자를 확인할 수 없습니다. 한글일지 맨 아래 작성일 또는 서명란에 실제 작성일을 적어주세요. (예시 ' +
        dateExample(target) +
        ') PDF로 제출한다면 수정 후 PDF를 다시 저장해주세요.',
    ];
  const lastActivity = records
    .filter((r) => r.date?.startsWith(target + '-'))
    .map((r) => r.date)
    .sort()
    .at(-1);
  const expected = `${target.slice(0, 4)}년 ${+target.slice(5)}월`,
    issues = [];
  const [year, month] = target.split('-').map(Number);
  const next = new Date(Date.UTC(year, month, 7));
  const deadline = `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-07`;
  for (const writing of dates) {
    if (!writing.date) {
      issues.push(invalidWritingMessage(writing));
      continue;
    }
    if (writing.formatIssue)
      issues.push(
        `일지 작성일자의 마침표가 중복되어 있습니다. 작성 예시 ${writing.date.replaceAll('-', '.')}`,
      );
    if (writing.date < target + '-01' || writing.date > deadline)
      issues.push(
        `일지 작성일자가 ${writing.label}로 적혀 있습니다. ${expected} 일지이므로 작성일자를 확인해주세요.`,
      );
    else if (lastActivity && writing.date < lastActivity)
      issues.push(
        `일지 작성일자가 ${writing.label}로, 마지막 활동일 ${+lastActivity.slice(5, 7)}월 ${+lastActivity.slice(8)}일보다 빠릅니다. 작성일을 확인해주세요.`,
      );
  }
  return issues;
}
export {
  journalDatePattern,
  dateExample,
  invalidWritingMessage,
  writingDatesFor,
  checkWritingDates,
};
