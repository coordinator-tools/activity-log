import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

test('다크·라이트 공통 디자인 규격과 실제 CSS 토큰 일치', () => {
  const { shared, modes } = JSON.parse(read('tokens.json'));
  const [dark, light] = read('tokens.css').split(/:root\[data-theme=["']?light["']?\]/);
  for (const [block, spec] of [
    [dark, { ...shared, ...modes.dark }],
    [light, modes.light],
  ]) {
    const declarations = new Map(
      [...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]]),
    );
    for (const [name, value] of Object.entries(spec)) {
      assert.equal(declarations.get(name), String(value), name);
    }
  }
});

test('멘토 제출 팝업의 글자와 조작 요소가 두 테마에서 AA 대비를 유지한다', () => {
  const { modes } = JSON.parse(read('tokens.json'));
  const luminance = (hex) => {
    const [r, g, b] = hex
      .slice(1)
      .match(/../g)
      .map((pair) => {
        const c = parseInt(pair, 16) / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  for (const [theme, colors] of Object.entries(modes)) {
    const verify = (fg, bg, min = 4.5) => {
      const [a, b] = [fg, bg].map((key) =>
        luminance(colors[key === 'danger' ? key : 'review-' + key]),
      );
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      assert.ok(ratio >= min, [theme, fg, bg, ratio.toFixed(2)].join(' '));
    };
    for (const surface of ['bg', 'surface', 'hover', 'border']) {
      const state = surface === 'hover' || surface === 'border' ? '-strong' : '';
      for (const fg of ['text', 'secondary' + state, 'warning' + state, 'danger'])
        verify(fg, surface);
      verify('control-border', surface, 3);
    }
    for (const button of ['primary', 'primary-hover', 'primary-active']) verify('bg', button);
  }
});

test('Pages 산출물에 모든 정적 모듈·폰트·양식이 포함되고 검사 도구는 제외', () => {
  const { source, assets } = JSON.parse(read('tools/site.json'));
  const files = new Set([...source, ...Object.keys(assets)]);
  const verify = (path) => {
    assert.ok(existsSync(new URL(path, root)), path + ' 파일 없음');
    assert.ok(files.has(path), path + ' 배포 목록 누락');
  };
  for (const path of [
    'index.html',
    '.nojekyll',
    'assets/performance-template.xlsx',
    'vendor/fonts/PretendardVariable.woff2',
    'vendor/ocr/lang/kor.traineddata.gz',
  ])
    verify(path);
  for (const path of source) {
    assert.match(path, /^(?:index\.html|\.nojekyll|(?:(?:domain|ui)\/)?[\w-]+\.(?:css|m?js))$/);
    verify(path);
    if (!/\.(?:html|css|m?js)$/.test(path)) continue;
    for (const match of read(path).matchAll(
      /(?:src=|href=|from\s*|import\s*\(?|url\()\s*["']?\.\/([^'"?#)\s]+)/g,
    ))
      verify(new URL(match[1], new URL(path, root)).pathname.slice(root.pathname.length));
  }
  assert.ok(read('index.html').includes("connect-src 'self' blob:;"));
});

test('두 줄 시간의 OCR 오류는 같은 일자의 정상 범위가 다시 읽혔을 때만 교체', async () => {
  const { readOcrCell } = await import('../pdf-ocr.mjs');
  const input = '2026.08.13. (19:00 ~\n20 1 00)';
  const result = '2026.08.13. (19:00 ~\n20 : 00)';
  assert.equal(await readOcrCell(input, () => result), '2026.08.13. (19:00 ~ 20:00)');
  assert.equal(await readOcrCell(input, () => result.replace('13.', '17.')), input);
  assert.equal(await readOcrCell(result, () => assert.fail()), result);
});

test('여러 화면에서 공유하는 모듈은 한 URL로만 불러온다', () => {
  const versions = new Map();
  function visit(url) {
    const file = url.pathname;
    if (versions.has(file)) {
      assert.equal(url.href, versions.get(file), file + ' 모듈 버전이 달라 중복 로드됩니다.');
      return;
    }
    versions.set(file, url.href);
    const source = readFileSync(url, 'utf8');
    for (const [, path] of source.matchAll(
      /(?:src=|from\s+|^import\s+(?:[^'\n]+?\s+from\s+)?)["'](\.\.?\/[^"']+?\.mjs(?:\?[^"']+)?)["']/gm,
    )) {
      if (!path.startsWith('./vendor/')) visit(new URL(path, url));
    }
  }
  visit(new URL('index.html', root));
  for (const name of ['components', 'core', 'upload-queue', 'pdf-ocr', 'journal-reader']) {
    assert.ok(versions.has(new URL(name + '.mjs', root).pathname), name);
  }
});
