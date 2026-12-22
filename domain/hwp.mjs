import { validDate } from './common.mjs';
import { normalizeJournalText, journalDatePattern } from './dates.mjs';
// Read table cells separately from prose: blank paragraphs alone are not blank boxes.
export function hwpImageFillIds(bytes) {
  const ids = new Set();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 0,
    id = 0;
  while (pos + 4 <= bytes.length) {
    const header = view.getUint32(pos, true);
    pos += 4;
    let size = header >>> 20;
    if (size === 4095) {
      if (pos + 4 > bytes.length) break;
      size = view.getUint32(pos, true);
      pos += 4;
    }
    if (pos + size > bytes.length) break;
    if ((header & 1023) === 20) {
      id++;
      if (size >= 36 && view.getUint32(pos + 32, true) & 2) ids.add(id);
    }
    pos += size;
  }
  return ids;
}
export function hwpTables(records, imageFills = new Set()) {
  const tables = [],
    stack = [];
  const ascii = new TextDecoder('ascii');
  for (const r of records) {
    while (stack.length && r.level <= stack.at(-1).level) stack.pop();
    for (const table of stack)
      if (
        table.cell &&
        (r.level < table.cell.level || (r.level === table.cell.level && r.tag === 72))
      )
        table.cell = null;
    const control = r.tag === 71 && r.data.length >= 4 ? ascii.decode(r.data.subarray(0, 4)) : '';
    if (control === 'tbl ' || control === ' lbt') {
      const table = { level: r.level, cells: [], cell: null };
      tables.push(table);
      stack.push(table);
      continue;
    }
    const table = stack.at(-1);
    if (r.tag === 72 && table && r.level === table.level + 1 && r.data.length >= 16) {
      const v = new DataView(r.data.buffer, r.data.byteOffset, r.data.byteLength);
      const cell = {
        level: r.level,
        col: v.getUint16(8, true),
        row: v.getUint16(10, true),
        colSpan: v.getUint16(12, true) || 1,
        rowSpan: v.getUint16(14, true) || 1,
        text: '',
        hasObject: r.data.length >= 34 && imageFills.has(v.getUint16(32, true)),
      };
      table.cells.push(cell);
      table.cell = cell;
      continue;
    }
    for (const t of stack)
      if (t.cell) {
        if (r.tag === 67) t.cell.text += (r.text ?? '') + ' ';
        if (['gso ', ' osg', 'eqed', 'deqe'].includes(control) || [85, 88].includes(r.tag))
          t.cell.hasObject = true;
      }
  }
  return tables;
}
export function emptyWritingBoxes(tables) {
  const issues = [];
  const clean = (t) =>
    String(t ?? '')
      .normalize('NFKC')
      .replace(/[\s\u200b-\u200d\ufeff]/g, '');
  const field = /(?:활동|멘토링)(?:내용|일시|일자)|주요내용/;
  const date = /(?:\d{4}[.년/-]\s*\d{1,2}|\d{1,2}\s*월\s*\d{1,2}\s*일)/;
  tables.forEach((table) => {
    if (
      !table.cells.some((c) => field.test(clean(c.text))) &&
      !table.cells.some((c) => date.test(c.text ?? ''))
    )
      return;
    const rows = [...new Set(table.cells.map((c) => c.row))].sort((a, b) => a - b);
    for (const row of rows) {
      const cells = table.cells.filter((c) => c.row === row).sort((a, b) => a.col - b.col),
        blank = (c) => !clean(c.text) && !c.hasObject;
      const nearby = table.cells
        .filter((c) => c.row <= row && date.test(c.text ?? ''))
        .sort((a, b) => b.row - a.row)[0];
      const day = nearby?.text?.match(/\d{4}\s*[.년/-]\s*(\d{1,2})\s*[.월/-]\s*(\d{1,2})/);
      const shortDay = day || nearby?.text?.match(/(\d{1,2})\s*월\s*(\d{1,2})\s*일/);
      const anchor = shortDay ? `${+shortDay[1]}월 ${+shortDay[2]}일 활동` : '';
      const location = anchor ? `${anchor} 다음에 있는 빈 작성 행` : '활동 표의 빈 작성 행';
      if (
        cells.length &&
        cells.every(blank) &&
        !table.cells.some((c) => c.hasObject && c.row <= row && c.row + (c.rowSpan || 1) > row)
      ) {
        issues.push(`${location}:`);
        continue;
      }
      for (const c of cells) {
        if (!blank(c)) continue;
        const photoColumn = table.cells.some(
          (header) =>
            /사진/.test(clean(header.text)) &&
            header.row < row &&
            header.col <= c.col &&
            header.col + (header.colSpan || 1) > c.col,
        );
        if (photoColumn) continue;
        const left = cells
          .filter((other) => other.col < c.col)
          .map((other) => clean(other.text))
          .join(' ');
        if (field.test(left) || date.test(left)) {
          const header = table.cells
            .filter(
              (h) =>
                h.row < row && h.col <= c.col && h.col + (h.colSpan || 1) > c.col && clean(h.text),
            )
            .sort((a, b) => b.row - a.row)
            .find((h) => /내용|느낀점|평가|일시|일자/.test(clean(h.text)));
          const immediate = cells.filter((other) => other.col < c.col).at(-1);
          if (
            !header &&
            !/^(?:(?:활동|멘토링)(?:내용|일시|일자)|주요내용)$/.test(clean(immediate?.text))
          )
            continue;
          issues.push(
            `${anchor ? anchor + '의 ' : '활동 표의 '}${header ? clean(header.text) + ' ' : ''}빈 작성 칸:`,
          );
        }
      }
    }
  });
  const counts = new Map();
  for (const issue of issues) counts.set(issue, (counts.get(issue) || 0) + 1);
  const seen = new Map();
  return issues.map((issue) => {
    if (counts.get(issue) === 1) return issue;
    const n = (seen.get(issue) || 0) + 1;
    seen.set(issue, n);
    return issue.replace(/:$/, ` · 빈 행 ${n}/${counts.get(issue)}:`);
  });
}
export function journalTableIssues(tables) {
  const issues = [];
  for (const table of tables) {
    if (
      new Set(table.cells.map((c) => c.col)).size < 3 ||
      !table.cells.some((c) => c.col > 0 && /활동\s*내용|느낀\s*점/.test(c.text || ''))
    )
      continue;
    for (const cell of table.cells.filter((c) => c.col === 0)) {
      const text = normalizeJournalText(cell.text || ''),
        pattern = new RegExp(
          journalDatePattern +
            String.raw`\s*[.일]*\s*\(?\s*(?:오전|오후)?\s*\d{1,2}\s*:\s*\d{2}\s*[~\-〜]\s*(?:오전|오후)?\s*\d{1,2}\s*:\s*\d{2}`,
          'g',
        );
      const matches = [...text.matchAll(pattern)];
      if (matches.length < 2) continue;
      const dates = matches.map((m) => {
        try {
          return validDate(m[1], m[2], m[3]);
        } catch {
          return '';
        }
      });
      if (dates.some((d) => !d)) continue;
      issues.push({
        date: dates[0],
        text: `같은 활동 작성 칸에 날짜·시간이 ${matches.length}개 기재되어 있습니다 (${dates.join(', ')}). 중복 입력인지 별도 활동인지 확인해주세요.`,
        notation: {
          from: cell.text.trim(),
          to: '실제 활동을 확인한 뒤 중복 표기를 삭제하거나 회차별 작성 칸으로 분리해주세요.',
        },
      });
    }
  }
  return issues;
}
export function hwpText(bytes, CFB, pako, analysis = null) {
  const cfb = CFB.read(bytes, { type: 'array' });
  const stream = (path) => {
    const f = CFB.find(cfb, path);
    if (!f) throw Error('HWP 본문 스트림을 찾지 못했습니다.');
    return new Uint8Array(f.content);
  };
  const header = stream('FileHeader');
  if (
    header.length < 40 ||
    !new TextDecoder().decode(header.slice(0, 17)).startsWith('HWP Document File')
  )
    throw Error('HWP 5 문서가 아닙니다.');
  const flags = new DataView(header.buffer, header.byteOffset, header.byteLength).getUint32(
    36,
    true,
  );
  if (flags & 22) throw Error('암호·보안·배포용 HWP입니다. 일반 사본을 넣어주세요.');
  const docInfo = CFB.find(cfb, 'DocInfo');
  let imageFills = new Set();
  if (docInfo) {
    let data = new Uint8Array(docInfo.content);
    if (flags & 1) data = pako.inflateRaw(data);
    imageFills = hwpImageFillIds(data);
  }
  const paths = cfb.FullPaths.filter((s) => /BodyText\/Section\d+$/.test(s)).sort(
    (a, b) => +a.match(/\d+$/)[0] - +b.match(/\d+$/)[0],
  );
  const paragraphs = [],
    sections = [];
  const decoder = new TextDecoder('utf-16le');
  for (const path of paths) {
    const structure = [];
    let b = stream(path);
    if (flags & 1) b = pako.inflateRaw(b);
    const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
    let pos = 0;
    while (pos < b.length) {
      if (pos + 4 > b.length) throw Error('HWP 레코드 손상');
      const h = view.getUint32(pos, true);
      pos += 4;
      let length = h >>> 20;
      if (length === 4095) {
        if (pos + 4 > b.length) throw Error('HWP 길이 오류');
        length = view.getUint32(pos, true);
        pos += 4;
      }
      if (pos + length > b.length) throw Error('HWP 본문 길이 오류');
      const record = {
        tag: h & 1023,
        level: (h >>> 10) & 1023,
        data: b.subarray(pos, pos + length),
        text: '',
      };
      structure.push(record);
      if ((h & 1023) === 67) {
        const p = b.subarray(pos, pos + length);
        const v = new DataView(p.buffer, p.byteOffset, p.byteLength);
        let parts = [],
          offset = 0;
        while (offset + 2 <= p.length) {
          const c = v.getUint16(offset, true);
          if ((c >= 1 && c <= 9) || c === 11 || c === 12 || (c >= 14 && c <= 23)) {
            parts.push(' ');
            offset += 16;
          } else if (c < 32) {
            parts.push(' ');
            offset += 2;
          } else {
            let end = offset + 2;
            while (end + 2 <= p.length && v.getUint16(end, true) >= 32) end += 2;
            parts.push(decoder.decode(p.subarray(offset, end)));
            offset = end;
          }
        }
        record.text = parts.join('');
        paragraphs.push(record.text);
      }
      pos += length;
    }
    sections.push(structure);
  }
  if (analysis) {
    const tables = sections.flatMap((records) => hwpTables(records, imageFills));
    analysis.emptyBoxes = emptyWritingBoxes(tables);
    analysis.tableIssues = journalTableIssues(tables);
  }
  if (!paragraphs.length) throw Error('HWP에서 본문을 읽지 못했습니다.');
  return paragraphs.join('\n');
}
