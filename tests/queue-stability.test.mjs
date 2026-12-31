import test from 'node:test';
import assert from 'node:assert/strict';
import { createUploadQueue, findCanonicalDuplicate, OCR_REQUIRED } from '../upload-queue.mjs';

test('분석과 OCR 중 이름이 바뀌어도 등록 당시의 중복 잠금을 해제한다', async () => {
  const names = [];
  const queue = createUploadQueue({
    key(file) {
      names.push(file.name);
      return file.name;
    },
    process(file) {
      if (file.name === 'scan') return OCR_REQUIRED;
      file.name = 'renamed';
    },
    processOcr(file) {
      file.name = 'recognized';
    },
  });
  const batch = () => [{ name: 'text' }, { name: 'scan' }];
  queue.enqueue(batch());
  await new Promise(setImmediate);
  assert.equal(queue.running, false);
  assert.deepEqual(names, ['text', 'scan']);
  assert.deepEqual(queue.enqueue(batch()), { added: 2, duplicates: 0 });
  await queue.whenIdle();
});

for (const ocr of [false, true]) {
  test(`${ocr ? 'OCR' : '파일 분석'} 중 연속 동기 오류가 나도 완료 후 진행 상태를 다시 보내지 않는다`, async () => {
    const errors = [],
      events = [];
    const fail = () => {
      throw Error('읽기 실패');
    };
    const queue = createUploadQueue({
      key: (name) => name,
      process: ocr ? () => OCR_REQUIRED : fail,
      processOcr: fail,
      onError: (_, name) => errors.push(name),
      onState: ({ running }) => events.push(running ? 'progress' : 'stopped'),
      onIdle: () => events.push('idle'),
    });
    const batch = ['a', 'b', 'c'];
    queue.enqueue(batch);
    await queue.whenIdle();
    assert.deepEqual(errors, batch);
    assert.deepEqual(
      events.filter((event) => event !== 'progress'),
      ['idle'],
    );
    assert.equal(events.at(-1), 'idle');
  });
}

test('같은 파일 정보를 수정하면 변경된 이름과 월을 기준으로 중복을 다시 검사한다', () => {
  const item = { info: { person: '가멘토', month: 1, canonical: '가멘토(１월).PDF' } };
  const target = { ...item.info, canonical: '가멘토(1월).pdf' };
  const find = () => findCanonicalDuplicate([item], target);
  assert.equal(find(), item);
  item.info.canonical = '가멘토(1월).hwp';
  assert.equal(find(), null);
  target.canonical = '가멘토(1월).HWP';
  assert.equal(find(), item);
  item.info.month = null;
  assert.equal(find(), null);
});
