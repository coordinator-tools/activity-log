import { HEADERS, norm, pad, validDate, activityDate, clock, minutes } from './common.mjs';
const blankExcelCell = (value) =>
  value == null || (typeof value === 'string' && /^[\s\u200b-\u200d\u2060]*$/.test(value));
export function excelRecords(bytes, XLSX, options) {
  return readExcelJournal(bytes, XLSX, options).records;
}

export function readExcelJournal(bytes, XLSX, { allowRepair = false } = {}) {
  const removedRows = [];
  // Keep numeric cells raw: cell format is stored separately, and identifiers
  // originally stored as strings keep their leading zeroes and whitespace.
  const wb = XLSX.read(bytes, { type: 'array', cellDates: false, cellNF: true, cellHTML: false });
  const records = [];
  for (const name of wb.SheetNames) {
    const sheet = wb.Sheets[name];
    if (!sheet?.['!ref']) continue;
    const bounds = XLSX.utils.decode_range(sheet['!ref']);
    // Some exports report the entire grid as used. Visit physical cells, not
    // a dense rectangle, preserving row numbers, column order and gaps.
    const rowIds = new Set(),
      headers = new Map();
    const wanted = HEADERS.map(norm),
      labels = new Set(wanted);
    for (const address of Object.keys(sheet)) {
      if (!/^[A-Z]+[1-9]\d*$/.test(address)) continue;
      const { r, c } = XLSX.utils.decode_cell(address);
      if (r < bounds.s.r || r > bounds.e.r || c < bounds.s.c || c > bounds.e.c) continue;
      const value = sheet[address]?.v;
      if (value == null) continue;
      rowIds.add(r);
      if (typeof value !== 'string') continue;
      const label = norm(value);
      if (!labels.has(label)) continue;
      if (!headers.has(r)) headers.set(r, new Map());
      const row = headers.get(r);
      if (!row.has(label) || row.get(label) > c) row.set(label, c);
    }
    const rows = [...rowIds].sort((a, b) => a - b);
    const header = rows.find((r) => headers.get(r)?.size === wanted.length);
    if (header === undefined) continue;
    const columns = wanted.map((label) => headers.get(header).get(label));
    for (const r of rows) {
      if (r <= header) continue;
      const addresses = columns.map((c) => XLSX.utils.encode_cell({ r, c }));
      const cells = addresses.map((address) => {
        const a = sheet[address];
        return { v: a?.v ?? null, t: a?.t ?? 'z', z: a?.z ?? null, formula: !!a?.f };
      });
      const values = cells.map((c) => c.v);
      if (values.every(blankExcelCell)) continue;
      if (/^[※＊*]/.test(String(values[0] ?? '').trim())) continue;
      if (cells.some((c) => c.formula && c.v === null))
        throw Error(`${r + 1}행: 계산 결과가 없는 수식이 있습니다. 엑셀에서 저장 후 넣어주세요.`);
      const location = { sheet: name, row: r + 1, columns: addresses };
      // Check raw, header-mapped cells before parsing or pairing with a journal.
      // A zero or an invalid entry is evidence of an attempted activity.
      if (blankExcelCell(values[5]) && blankExcelCell(values[6]) && blankExcelCell(values[7])) {
        removedRows.push({ sheet: name, row: r + 1, addresses: addresses.slice(5, 8) });
        continue;
      }
      let day = '',
        start = '',
        end = '';
      const parseErrors = [],
        parseProblems = [];
      const fail = (column, field, error) => {
        if (!allowRepair) throw error;
        parseErrors.push(`${location.row}행: ${error.message}`);
        parseProblems.push({
          field,
          column,
          address: location.columns[column],
          value: values[column],
          reason: error.message,
          ...(error.problem?.kind ? { kind: error.problem.kind } : {}),
        });
      };
      try {
        if (typeof values[5] === 'number' && values[5] < 100000) {
          const d = XLSX.SSF.parse_date_code(values[5], {
            date1904: !!wb.Workbook?.WBProps?.date1904,
          });
          if (!d) throw Error('활동일자 확인 필요');
          day = validDate(d.y, d.m, d.d);
        } else day = activityDate(values[5]);
      } catch (error) {
        fail(5, '활동일자', error);
      }
      let duration = '';
      try {
        start = clock(values[6]);
      } catch (error) {
        fail(6, '시작시간', error);
      }
      try {
        duration = clock(values[7], true);
      } catch (error) {
        fail(7, '활동시간', error);
      }
      if (start && duration) {
        try {
          const endMinutes = minutes(start) + minutes(duration);
          if (endMinutes >= 1440) {
            const diff = minutes(duration) - minutes(start);
            if (diff > 0 && minutes(duration) < 1440) {
              const elapsed = pad(Math.floor(diff / 60)) + pad(diff % 60);
              throw Error(
                start +
                  '~' +
                  duration +
                  ' 활동이라면 ' +
                  addresses[7] +
                  '에 종료 시각이 입력된 것으로 보입니다. 활동시간은 ' +
                  elapsed +
                  '입니다.',
              );
            }
            throw Error('자정을 넘는 활동 시간을 확인해주세요.');
          }
          end = `${pad(Math.floor(endMinutes / 60))}:${pad(endMinutes % 60)}`;
        } catch (error) {
          fail(7, '활동시간', error);
        }
      }
      const person = String(values[0] ?? '').trim();
      if (!person && !allowRepair) throw Error(`${r + 1}행: 봉사자명이 없습니다.`);
      records.push({
        person,
        date: day,
        start,
        end,
        activity: String(values[4] ?? ''),
        values,
        cells,
        location,
        ...(parseErrors.length ? { parseErrors, parseProblems } : {}),
      });
    }
  }
  if (!records.length && !removedRows.length)
    throw Error('실적 양식의 활동 기록을 찾지 못했습니다.');
  // Blank and instruction tabs do not identify a second performance sheet.
  const sheets = new Set(records.map((r) => r.location.sheet));
  for (const row of removedRows) sheets.add(row.sheet);
  if (sheets.size > 1) {
    for (const r of records) r.location.sheetCount = sheets.size;
    for (const row of removedRows) row.sheetCount = sheets.size;
  }
  return { records, removedRows };
}
