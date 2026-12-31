import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { versionSources } from '../tools/revisions.mjs';
import site from '../tools/site.json' with { type: 'json' };
import * as core from '../core.mjs';
const read = (name) => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
test('업무 규칙은 화면 모듈을 참조하지 않으며 순환 의존성이 없다', () => {
  const done = new Set();
  function visit(name, path = []) {
    assert.ok(!path.includes(name), [...path, name].join(' -> '));
    if (done.has(name)) return;
    assert.match(name, /^domain\/[\w-]+\.mjs$/);
    assert.ok(site.source.includes(name));
    const source = read(name);
    assert.doesNotMatch(source, /\b(?:window|document|localStorage)\s*\./);
    for (const [, file] of source.matchAll(/from\s*['"]([^'"]+)['"]/g)) {
      assert.match(file, /^\.\/[\w-]+\.mjs$/);
      visit('domain/' + file.slice(2), [...path, name]);
    }
    done.add(name);
  }
  for (const name of site.source.filter((n) => n.startsWith('domain/'))) visit(name);
});
test('배포 대상에 원본 일지와 개발 도구가 포함되지 않는다', () => {
  assert.equal(new Set(site.source).size, site.source.length);
  for (const [file, hash] of Object.entries(site.assets)) {
    assert.match(file, /^(vendor|assets)\//);
    if (
      file !== 'assets/performance-template.xlsx' &&
      !(
        file.startsWith('vendor/rhwp/notices/assets/fonts/licenses/') &&
        file.endsWith('-LICENSE.pdf')
      )
    )
      assert.doesNotMatch(file, /\.(pdf|hwp[x]?|xls[x]?|zip)$/i);
    assert.match(hash, /^[0-9a-f]{64}$/);
  }
  assert.ok(!site.source.includes('eslint.config.mjs'));
});
test('Pages는 main 수동 실행에서 검증이 성공해야 배포된다', () => {
  const workflow = read('.github/workflows/pages.yml');
  assert.doesNotMatch(workflow, /base64|unzip|^\s*push:|site\.zip/m);
  assert.match(workflow, /npm run verify/);
  assert.match(
    workflow,
    /deploy:\s+needs: verify\s+if: github.event_name == 'workflow_dispatch' && github.ref == 'refs\/heads\/main'/,
  );
});
test('핵심 모듈의 공개 인터페이스는 v2.5.3과 같다', () => {
  assert.deepEqual(Object.keys(core), [
    'ALLOWED',
    'HEADERS',
    'activeMentorNames',
    'activityDate',
    'cafePostText',
    'calendarIssue',
    'carryoverCandidates',
    'carryoverKey',
    'carryoverStatus',
    'clipboardValues',
    'clock',
    'correctionDescription',
    'createFileIdentifier',
    'detailIssue',
    'displayFileName',
    'emptyWritingBoxes',
    'escapeXML',
    'excelIdentityIssue',
    'excelRecords',
    'expandConsolidatedExcels',
    'ext',
    'feeRecordKey',
    'fileReadingStatus',
    'finalData',
    'hwpImageFillIds',
    'hwpTables',
    'hwpText',
    'identifyFile',
    'isConsolidatedExcel',
    'isJournalContentProblem',
    'journalDownloadFiles',
    'journalMonth',
    'journalNotationIssues',
    'journalTableIssues',
    'journalWritingDates',
    'journalWritingIssues',
    'mentorActivityCounts',
    'monthlyJournals',
    'needsQuotePrefix',
    'norm',
    'normalizeJournalText',
    'parseJournalText',
    'partialFinalData',
    'participantNames',
    'preparePartialData',
    'readExcelJournal',
    'readableIssueText',
    'reconcilePerformance',
    'review',
    'reviewDetailFields',
    'selectJournal',
    'standardActivityName',
    'submissionComplete',
    'submissionRoster',
    'validDate',
    'xlsxBodyXML',
  ]);
});

test('일지 화면은 폼 전송과 기준 주소 변경을 차단하고 참조 주소를 보내지 않는다', () => {
  const html = read('index.html');
  for (const policy of [
    "base-uri 'none'",
    "form-action 'none'",
    "connect-src 'self' blob:",
    'name="referrer" content="no-referrer"',
  ])
    assert.ok(html.includes(policy), policy);
});

test('배포 파일에 소스 맵과 알려진 비밀키 형식을 포함하지 않는다', () => {
  // Only report the path, never a matched value.
  const credentials =
    /-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----|\b(?:github_pat_\w{40,}|gh[pousr]_\w{32,}|AKIA[A-Z0-9]{16}|AIza[\w-]{35}|sk-(?:proj-)?[A-Za-z0-9_-]{32,})\b/;
  for (const path of [...site.source, ...Object.keys(site.assets)]) {
    assert.ok(!/(?:^|\/)(?:\.env(?:\..*)?|[^/]+\.(?:map|pem|key|pfx|p12))$/i.test(path), path);
    if (/\.(?:m?js|html|css|svg|json|txt|md)$/i.test(path))
      assert.ok(!credentials.test(read(path)), path);
  }
});

test('하위 모듈을 변경하면 해당 모듈을 쓰는 모든 경로와 진입점만 갱신한다', () => {
  const source = new Map(site.source.map((name) => [name, read(name)]));
  const before = versionSources(source);
  source.set('upload-queue.mjs', source.get('upload-queue.mjs') + '\n// changed');
  const after = versionSources(source);
  for (const name of [
    'index.html',
    'app.mjs',
    'convert.mjs',
    'journal-reader.mjs',
    'submission.mjs',
    'ui/details.mjs',
  ])
    assert.notEqual(after.get(name), before.get(name), name);
  assert.equal(after.get('core.mjs'), before.get('core.mjs'));
  assert.match(after.get('pdf-ocr.mjs'), /vendor\/ocr\/tesseract\.esm\.min\.js['"]/);
  assert.equal(after.get('index.html'), versionSources(source).get('index.html'));
  const imports = [...after.values()].flatMap(
    (text) => text.match(/upload-queue\.mjs\?v=[\da-f]{16}/g) ?? [],
  );
  assert.equal(imports.length, 4);
  assert.equal(new Set(imports).size, 1);
});

test('배포 목록에서 빠진 참조나 순환 참조는 빌드 전에 감지한다', () => {
  const source = new Map([['app.mjs', "import './missing.mjs';"]]);
  assert.throws(() => versionSources(source), /Missing application file/);
  source.set('missing.mjs', "import './app.mjs';");
  assert.throws(() => versionSources(source), /Circular application import/);
});
