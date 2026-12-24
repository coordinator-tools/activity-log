import { escapeXML } from './common.mjs';
export function clipboardValues(fees) {
  return { text: fees.map((r) => r.amount).join('\n') };
}
export const needsQuotePrefix = (cell) =>
  typeof cell.v === 'string' &&
  cell.t !== 'n' &&
  /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(cell.v.trim());
// SpreadsheetML reserves _xHHHH_ for escaped characters. Protect literal
// sequences first, then encode controls that XML 1.0 cannot represent.
function spreadsheetText(value) {
  const text = String(value ?? '').replace(/_(?=x[0-9a-f]{4}_)/gi, '_x005F_');
  return escapeXML(
    text.replace(
      /[^\t\n\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu,
      (ch) => '_x' + ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0') + '_',
    ),
  );
}
export function xlsxBodyXML(rows) {
  return rows
    .map((record, i) => {
      const number = i + 2;
      if (!record) return `<row r="${number}"/>`;
      const cells = record.cells
        .map((c, j) => {
          const style = Number.isSafeInteger(c.style) && c.style >= 0 ? ` s="${c.style}"` : '';
          const tag = `<c r="${String.fromCharCode(65 + j)}${number}"${style}`;
          if (c.v === null) return tag + '/>';
          if (c.t === 'n' && typeof c.v === 'number') return `${tag} t="n"><v>${c.v}</v></c>`;
          if (c.t === 'b') return `${tag} t="b"><v>${c.v ? 1 : 0}</v></c>`;
          return `${tag} t="inlineStr"><is><t xml:space="preserve">${spreadsheetText(c.v)}</t></is></c>`;
        })
        .join('');
      return `<row r="${number}" ht="20.1" customHeight="1">${cells}</row>`;
    })
    .join('');
}

// The cafe post describes activity in the submission month, independent of fees.
