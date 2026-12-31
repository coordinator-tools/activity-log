// Only the roster persists. The key is bound to this browser profile, not to a
// person: anyone who can run the app in that profile can still view the roster.
const legacyKey = 'mentoring-coordinator-v1';
const storageKey = 'mentoring-coordinator-v2';
const algorithm = 'AES-GCM';

async function profileKey(create) {
  // Generate outside the transaction. Concurrent tabs use the first committed key.
  const candidate = create
    ? await crypto.subtle.generateKey({ name: algorithm, length: 256 }, false, [
        'encrypt',
        'decrypt',
      ])
    : null;
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('activity-log-settings', 1);
    let expired = false;
    const timer = setTimeout(() => {
      expired = true;
      reject(Error('명단 저장소 응답 지연'));
    }, 5000);
    const fail = () => {
      clearTimeout(timer);
      reject(Error('명단 저장소 접근 실패'));
    };
    request.onupgradeneeded = () => request.result.createObjectStore('keys');
    request.onerror = fail;
    request.onsuccess = () => {
      const db = request.result;
      try {
        if (expired) return;
        const tx = db.transaction('keys', create ? 'readwrite' : 'readonly');
        const keys = tx.objectStore('keys');
        const read = keys.get('roster');
        read.onsuccess = () => {
          if (!read.result && candidate) keys.add(candidate, 'roster');
        };
        tx.onabort = fail;
        tx.oncomplete = () => {
          clearTimeout(timer);
          const key = read.result || candidate;
          if (key) resolve(key);
          else fail();
        };
      } catch {
        fail();
      } finally {
        db.close();
      }
    };
  });
}

function parseRoster(text) {
  const { coordinator, mentors } = JSON.parse(text);
  if (
    typeof coordinator !== 'string' ||
    !Array.isArray(mentors) ||
    !mentors.every((name) => typeof name === 'string' && name.trim())
  )
    throw Error('명단 형식 오류');
  return { coordinator, mentors: [...new Set(mentors)] };
}

async function seal(key, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const bytes = new TextEncoder().encode(value);
  const encrypted = await crypto.subtle.encrypt({ name: algorithm, iv }, key, bytes);
  const data = new Uint8Array(iv.length + encrypted.byteLength);
  data.set(iv);
  data.set(new Uint8Array(encrypted), iv.length);
  let binary = '';
  for (let offset = 0; offset < data.length; offset += 8192)
    binary += String.fromCharCode(...data.subarray(offset, offset + 8192));
  return btoa(binary);
}

async function unseal(key, value) {
  const data = Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
  const plain = await crypto.subtle.decrypt(
    { name: algorithm, iv: data.subarray(0, 12) },
    key,
    data.subarray(12),
  );
  return new TextDecoder().decode(plain);
}

export function createRosterStore(getStorage = () => localStorage) {
  let key,
    legacy,
    locked = false,
    revision = 0;
  async function save({ coordinator, mentors }) {
    if (locked) throw Error('기존 명단을 보호하기 위해 자동 저장을 중지했습니다.');
    const current = ++revision;
    const value = JSON.stringify({ coordinator, mentors });
    key ??= profileKey(true);
    try {
      const secret = await key;
      if (current !== revision) return;
      const sealed = await seal(secret, value);
      if (current !== revision) return;
      const storage = getStorage();
      storage.setItem(storageKey, sealed);
      const stored = storage.getItem(storageKey);
      if (stored !== sealed) throw Error('명단 저장 확인 실패');
      // Delete the previous plaintext only after a successful round trip.
      if (
        legacy != null &&
        (await unseal(secret, stored)) === value &&
        storage.getItem(legacyKey) === legacy
      ) {
        storage.removeItem(legacyKey);
        legacy = null;
      }
    } catch (error) {
      if (current === revision) key = null;
      throw error;
    }
  }
  async function load() {
    let roster = { coordinator: '', mentors: [] };
    try {
      const storage = getStorage();
      const encrypted = storage.getItem(storageKey);
      legacy = storage.getItem(legacyKey);
      if (encrypted !== null) {
        key = profileKey(false);
        const value = await unseal(await key, encrypted);
        roster = parseRoster(value);
        if (
          legacy !== null &&
          storage.getItem(legacyKey) === legacy &&
          JSON.stringify(parseRoster(legacy)) === JSON.stringify(roster)
        ) {
          storage.removeItem(legacyKey);
          legacy = null;
        } else if (legacy !== null) {
          // Another tab may still be using the older app. Do not remove its edits.
          throw Error('여러 버전의 명단이 있습니다.');
        }
      } else if (legacy !== null) {
        roster = parseRoster(legacy);
        try {
          await save(roster);
        } catch {
          return { ...roster, state: 'failed' };
        }
      } else return { ...roster, state: 'idle' };
      return { ...roster, state: 'saved' };
    } catch {
      // Never overwrite an unreadable roster with an empty one.
      locked = true;
      return { ...roster, state: 'unavailable' };
    }
  }
  return { load, save };
}
