import assert from 'node:assert/strict';
export async function runOcrCheck(page) {
  const report = await page.evaluate(async () => {
    const { journalText } = await import('/journal-reader.mjs');
    const { createPdfOcr } = await import('/pdf-ocr.mjs');
    const { parseJournalText, journalWritingDates } = await import('/core.mjs');
    const ocr = await createPdfOcr(),
      results = [];
    try {
      for (const kind of ['standard', 'faint', 'page-number', 'table', 'table']) {
        const pdf = await globalThis.PDFLib.PDFDocument.create();
        const pg = pdf.addPage([600, 800]);
        const c = document.createElement('canvas');
        c.width = 1800;
        c.height = 2400;
        const ctx = c.getContext('2d');
        ctx.fillStyle = 'white';
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.fillStyle = kind === 'faint' ? '#aaa' : 'black';
        ctx.font = '42px Arial';
        ctx.fillText('멘토링 활동일지', 400, 160);
        if (kind === 'table') {
          ctx.lineWidth = 4;
          for (const x of [90, 530, 900, 1300, 1710]) ctx.fillRect(x, 400, 4, 804);
          for (const y of [400, 800, 1200]) ctx.fillRect(90, y, 1624, 4);
          for (const [y, d] of [
            [560, '15'],
            [960, '16'],
          ]) {
            ctx.fillText('2026.10.' + d + '.', 140, y);
            ctx.fillText('(14:00 ~ 15:00)', 140, y + 60);
            ctx.fillText('멘토링 활동', 940, y);
          }
        } else ctx.fillText('2026.10.15. (14:00 ~ 15:00)', 200, 520);
        ctx.fillText('작성일 2026.10.31.', 650, 1800);
        const img = await pdf.embedPng(c.toDataURL());
        pg.drawImage(img, { x: 0, y: 0, width: 600, height: 800 });
        if (kind === 'page-number') pg.drawText('1', { x: 300, y: 20, size: 10 });
        const bytes = await pdf.save(),
          analysis = {},
          t = performance.now();
        const text = await journalText({ name: 'sample.pdf' }, bytes, analysis, undefined, {
          acquireOcr: async () => ocr,
        });
        const records = parseJournalText(analysis.ocrActivityText || text).map((r) => [
          r.date,
          r.start,
          r.end,
        ]);
        results.push([
          kind,
          Math.round(performance.now() - t),
          records,
          journalWritingDates(text).map((d) => d.date),
        ]);
      }
    } finally {
      await ocr.terminate();
    }
    return results;
  });

  for (const [kind, ms, records, dates] of report) {
    const expected = [['2026-10-15', '14:00', '15:00']];
    if (kind === 'table') expected.push(['2026-10-16', '14:00', '15:00']);
    assert.deepEqual(records, expected, kind);
    assert.deepEqual(dates, ['2026-10-31'], kind);
    console.log('OCR', kind, ms + 'ms', records.length + ' activities');
  }
}
