// Read the selected file once. A File backed by bytes is independent of the
// original path and stays intact when PDF.js transfers the input to its worker.
export async function readUpload(file, keepCopy = false) {
  try {
    const buffer = await file.arrayBuffer();
    const source = keepCopy
      ? new File([buffer], file.name, { type: file.type, lastModified: file.lastModified })
      : file;
    return { source, bytes: new Uint8Array(buffer) };
  } catch (cause) {
    const error = Error(
      '파일을 읽지 못했습니다. 원본을 기기에 저장한 뒤 목록에서 이 파일만 빼고 다시 넣어주세요.',
      { cause },
    );
    error.problem = { kind: 'source-unavailable' };
    throw error;
  }
}

// The intake lane releases the PDF document before parking a File for OCR.
export const OCR_REQUIRED = Symbol('OCR required');
export function ocrCapacity(device = {}) {
  return device.hardwareConcurrency >= 6 && device.deviceMemory >= 8 ? 2 : 1;
}
export function createUploadQueue({
  process,
  processOcr,
  slots = 1,
  exists = () => false,
  key = (file) => JSON.stringify([file.name, file.size, file.lastModified]),
  onStart = () => {},
  onState = () => {},
  onIdle = () => {},
  onError = () => {},
}) {
  const pending = [],
    waiting = [],
    active = new Map(),
    keys = new Set();
  let running = false,
    current = null,
    draining,
    resolveIdle,
    completed = 0,
    total = 0;
  const emit = () =>
    onState({
      running,
      current: current?.file ?? null,
      pending: pending.length,
      completed,
      total,
      waiting: waiting.map((job) => job.file),
      active: Array.from(active.values(), ({ file, status }) => ({ file, status })),
    });
  function finish(job) {
    keys.delete(job.id);
    completed++;
  }
  // A synchronous throw must not re-enter pump() before it publishes this state.
  const invoke = async (fn, ...args) => fn(...args);
  async function intake(job) {
    let deferred = false;
    try {
      deferred = (await invoke(process, job.file)) === OCR_REQUIRED && !!processOcr;
    } catch (error) {
      onError(error, job.file);
    } finally {
      if (deferred) waiting.push(job);
      else finish(job);
      current = null;
      pump();
    }
  }
  async function recognize(job, slot) {
    try {
      await invoke(processOcr, job.file, slot, (status) => {
        if (active.get(slot) === job && job.status !== status) {
          job.status = status;
          emit();
        }
      });
    } catch (error) {
      onError(error, job.file);
    } finally {
      active.delete(slot);
      finish(job);
      pump();
    }
  }
  function pump() {
    if (!keys.size) {
      const resolve = resolveIdle;
      running = false;
      try {
        onIdle();
      } finally {
        resolve();
      }
      return;
    }
    if (!current && pending.length) {
      current = pending.shift();
      void intake(current);
    }
    for (let slot = 0; slot < slots && waiting.length; slot++) {
      if (active.has(slot)) continue;
      const job = waiting.shift();
      job.status = '인식 준비 중';
      active.set(slot, job);
      void recognize(job, slot);
    }
    emit();
  }
  function enqueue(files) {
    let added = 0,
      duplicates = 0;
    for (const file of files) {
      const id = key(file);
      if (keys.has(id) || exists(file)) {
        duplicates++;
        continue;
      }
      keys.add(id);
      pending.push({ file, id });
      added++;
    }
    if (added) {
      if (!running) {
        running = true;
        completed = total = 0;
        draining = new Promise((resolve) => {
          resolveIdle = resolve;
        });
        onStart();
      }
      total += added;
      pump();
    }
    return { added, duplicates };
  }
  return {
    get running() {
      return running;
    },
    get pending() {
      return pending.length;
    },
    enqueue,
    async whenIdle() {
      while (running) await draining;
    },
  };
}

// Reuse comparisons while the name is unchanged, without retaining removed uploads.
const canonicalNames = new WeakMap();
function canonicalKey(info) {
  const name = info.canonical;
  const cached = canonicalNames.get(info);
  if (cached && cached.name === name) return cached.key;
  const key = name.normalize('NFKC').toLowerCase();
  canonicalNames.set(info, { name, key });
  return key;
}

// Only resolved names are safe to compare; format remains part of the identity.
export function findCanonicalDuplicate(files, info, exclude = null) {
  if (!info?.person || !info?.month) return null;
  const key = canonicalKey(info);
  return (
    files.find(
      (f) => f !== exclude && f.info?.person && f.info?.month && canonicalKey(f.info) === key,
    ) ?? null
  );
}

// Classic vendor builds expose browser globals. Only local, pinned assets are
// eligible. Concurrent callers share a load, and a failed load can be retried.
const libraryPaths = new Map([
  ['XLSX', 'xlsx.full.min.js'],
  ['CFB', 'cfb.min.js'],
  ['pako', 'pako_inflate.min.js'],
  ['JSZip', 'jszip.min.js'],
  ['PDFLib', 'pdf-lib.min.js'],
]);
const loading = new Map();
export function loadLibrary(name) {
  if (!libraryPaths.has(name)) throw Error('지원하지 않는 파일 처리 도구입니다.');
  if (globalThis[name]) return Promise.resolve(globalThis[name]);
  if (loading.has(name)) return loading.get(name);
  const request = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = new URL('./vendor/' + libraryPaths.get(name), import.meta.url).href;
    const failed = () => {
      script.remove();
      reject(
        Error(name + ' 파일 처리 도구를 불러오지 못했습니다. 연결을 확인하고 다시 시도해주세요.'),
      );
    };
    script.onload = () => (globalThis[name] ? resolve(globalThis[name]) : failed());
    script.onerror = failed;
    document.head.append(script);
  }).finally(() => loading.delete(name));
  loading.set(name, request);
  return request;
}
export function loadReaders(extension) {
  switch (extension) {
    case 'xls':
    case 'xlsx':
      return loadLibrary('XLSX');
    case 'hwp':
      return Promise.all([loadLibrary('CFB'), loadLibrary('pako')]);
    case 'hwpx':
    case 'hwtx':
      return loadLibrary('JSZip');
    default:
      return Promise.resolve();
  }
}
