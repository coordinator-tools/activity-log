import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import test from 'node:test';
import { createPdfOcr, pdfPageViewport } from '../pdf-ocr.mjs';

const page = (width, height) => ({
  getViewport({ scale }) {
    return {
      width: width * scale,
      height: height * scale,
      convertToViewportPoint: (x, y) => [x * scale, (height - y) * scale],
    };
  },
  render: () => ({ promise: Promise.resolve() }),
});

test('일반 PDF의 배율을 유지하고 대형 페이지는 표와 좌표를 함께 축소한다', () => {
  for (const scale of [1.5, 3]) {
    const normal = pdfPageViewport(page(600, 840), scale);
    assert.deepEqual([normal.width, normal.height], [600 * scale, 840 * scale]);
    for (const [width, height] of [
      [20000, 10000],
      [10000, 20000],
    ]) {
      const bounded = pdfPageViewport(page(width, height), scale);
      assert.equal(Math.max(bounded.width, bounded.height), 3200);
      assert.equal(Math.min(bounded.width, bounded.height), 1600);
      assert.deepEqual(bounded.convertToViewportPoint(width / 4, height / 4), [
        bounded.width / 4,
        (bounded.height * 3) / 4,
      ]);
    }
  }
});

async function mockOcr(t, recognize) {
  globalThis.self = globalThis;
  t.after(() => {
    delete globalThis.self;
    delete globalThis.document;
  });
  const { default: Tesseract } = await import('../vendor/ocr/tesseract.esm.min.js');
  const canvas = {
    getContext: () => ({
      getImageData: (_x, _y, width, height) => ({
        width,
        height,
        data: new Uint8ClampedArray(width * height * 4).fill(255),
      }),
    }),
  };
  globalThis.document = { createElement: () => canvas };
  const terminate = t.mock.fn(async () => {});
  let fail;
  t.mock.method(Tesseract, 'createWorker', async (_languages, _mode, options) => {
    fail = options.errorHandler;
    return { setParameters: async () => {}, recognize, terminate };
  });
  const engine = await createPdfOcr();
  t.after(() => engine.terminate());
  return { engine, canvas, terminate, fail };
}

test('OCR 반복 처리 후 완료된 작업의 오류 수신기를 해제하고 현재 작업만 중단한다', async (t) => {
  const listen = t.mock.method(AbortSignal.prototype, 'addEventListener');
  let pending = false;
  const { engine, canvas, fail } = await mockOcr(t, async () => {
    if (pending) return new Promise(() => {});
    return { data: { text: '일지', confidence: 96 } };
  });
  const signal = listen.mock.calls.at(-1).this;
  for (let i = 1; i <= 10; i++) {
    const result = await engine.readPage(page(2, 2), i, 11);
    assert.equal(result.text, '일지');
    assert.equal(getEventListeners(signal, 'abort').length, 0);
  }
  pending = true;
  const reading = engine.readPage(page(2, 2), 11, 11);
  await new Promise(setImmediate);
  assert.equal(getEventListeners(signal, 'abort').length, 1);
  fail(Error('인식 실패'));
  await assert.rejects(reading, /인식 실패/);
  assert.equal(getEventListeners(signal, 'abort').length, 0);
  assert.deepEqual([canvas.width, canvas.height], [0, 0]);
});

test('OCR 시간 초과 시 캔버스를 해제하고 엔진은 한 번만 종료한다', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { engine, canvas, terminate } = await mockOcr(t, () => new Promise(() => {}));
  const reading = engine.readPage(page(2, 2), 1, 1);
  await new Promise(setImmediate);
  t.mock.timers.tick(120000);
  await assert.rejects(reading, /시간이 초과/);
  await engine.terminate();
  assert.equal(terminate.mock.callCount(), 1);
  assert.deepEqual([canvas.width, canvas.height], [0, 0]);
});
