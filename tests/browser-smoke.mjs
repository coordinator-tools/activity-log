// Manual browser regression. Synthetic in-memory inputs and captured downloads only.
const start = document.querySelector('#start');
const report = document.querySelector('#report');
const preview = document.querySelector('#preview');
const local =
  location.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
const coord = '나코디',
  mentor = '가멘토';
const accountKey = 'mentoring-coordinator-v1';
const sealedKey = 'mentoring-coordinator-v2';
let passed = 0;

function log(text) {
  report.textContent += text + '\n';
}
function check(value, title) {
  if (!value) throw Error(title);
  passed++;
  log('✓ ' + title);
}
async function until(test, label, timeout = 20000) {
  const deadline = performance.now() + timeout;
  while (!test()) {
    if (performance.now() >= deadline) throw Error(label + ' 시간 초과');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

// Minimal HWPX exercise for the XML reader. The final PDF supersedes this
// document for export, so no claim is made about HWP/HWPX rendering here.
async function fixtures(w) {
  const { JSZip, XLSX: X, PDFLib } = window;
  const file = (bytes, name) => new w.File([bytes], name);
  const lines = (dates) => dates.map((date) => date + ' (14:00~15:00)');
  const october = ['2026.10.10'],
    november = ['2026.11.05', '2026.11.12'];
  const zip = new JSZip();
  zip.file('mimetype', 'application/hwp+zip');
  zip.file(
    'Contents/section0.xml',
    '<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph">' +
      [...lines(november), '작성일 2026.11.30']
        .map((s) => '<hp:p><hp:run><hp:t>' + s + '</hp:t></hp:run></hp:p>')
        .join('') +
      '</hs:sec>',
  );
  const original = file(await zip.generateAsync({ type: 'uint8array' }), '활동일지(11월).hwpx');
  async function pdf(month, dates) {
    const doc = await PDFLib.PDFDocument.create();
    const page = doc.addPage([440, 600]);
    lines(dates).forEach((s, i) => page.drawText(s, { x: 50, y: 540 - i * 50, size: 16 }));
    page.drawText('2026.' + month + '.28', { x: 50, y: 90, size: 16 });
    return file(await doc.save(), mentor + '(' + month + '월).pdf');
  }
  function excel(name, dates, filename) {
    const rows = [
      [
        '봉사자명',
        '주민번호',
        '1365포털 ID',
        '봉사코드',
        '활동내용',
        '활동일자',
        '시작시간',
        '활동시간',
        '수요처(자)ID',
        '소속',
      ],
    ];
    for (const day of dates) {
      rows.push([
        name,
        '000000',
        'TEST',
        '0303',
        day === '2026.11.19' && name === coord
          ? '멘토링 활동(코디)'
          : day === '2026.11.12'
            ? '체험 활동'
            : '멘토링 활동',
        day.replaceAll('.', ''),
        day === '2026.11.05' ? '1300' : '1400',
        '0100',
        'S',
        name === coord ? '예시\u000b기관' : '예시',
      ]);
    }
    const book = X.utils.book_new();
    if (filename === mentor + ' (11월).xlsx') rows.push([name]);
    X.utils.book_append_sheet(book, X.utils.aoa_to_sheet(rows), '봉사자 실적 정보 양식');
    X.utils.book_append_sheet(book, X.utils.aoa_to_sheet([['안내']]), '안내');
    return file(
      X.write(book, { bookType: filename.endsWith('.xls') ? 'xls' : 'xlsx', type: 'array' }),
      filename,
    );
  }
  const current = excel(mentor, november, mentor + ' (11월).xlsx');
  return {
    original,
    current,
    rest: [
      await pdf(11, november),
      await pdf(10, october),
      excel(mentor, october, mentor + '(10월).xlsx'),
      excel(coord, ['2026.10.09', '2026.11.19'], coord + '(11월).xls'),
    ],
    duplicate: file(await current.arrayBuffer(), mentor + '(11월)(1).xlsx'),
  };
}

async function test() {
  if (!local) throw Error('로컬 환경에서만 실행할 수 있습니다.');
  if (localStorage.getItem(accountKey) !== null || localStorage.getItem(sealedKey) !== null)
    throw Error('이미 저장된 명단이 있습니다. 별도의 빈 로컬 포트를 사용하세요.');
  const frame = document.createElement('iframe');
  frame.title = '가상 자료 검증용 Activity Log';
  const loaded = new Promise((resolve) => frame.addEventListener('load', resolve, { once: true }));
  frame.src = '../index.html';
  preview.replaceChildren(frame);
  await loaded;
  const w = frame.contentWindow,
    d = frame.contentDocument;
  const q = (selector) => d.querySelector(selector);
  const all = (selector) => Array.from(d.querySelectorAll(selector));
  const el = (selector) => {
    const target = q(selector);
    if (!target) throw Error(selector + ' 요소를 찾지 못했습니다.');
    return target;
  };
  const click = (selector) => {
    const target = el(selector);
    if (target.disabled) throw Error(selector + ' 버튼 비활성');
    target.click();
  };
  const enter = (selector, value, type = 'input') => {
    const field = el(selector);
    field.value = value;
    field.dispatchEvent(new w.Event(type, { bubbles: true }));
  };
  const store = new Map(),
    downloads = [],
    copies = [],
    errors = [];
  const memory = {
    setItem: (k, v) => store.set(k, String(v)),
    getItem: (k) => store.get(k) ?? null,
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
  Object.defineProperty(w, 'localStorage', { value: memory });
  Object.defineProperty(w.navigator, 'clipboard', {
    value: {
      writeText: async (value) => {
        copies.push(value);
      },
    },
  });
  w.HTMLAnchorElement.prototype.click = function () {
    if (!this.href.startsWith('blob:')) throw Error('예상하지 못한 다운로드 주소');
    downloads.push({ name: this.download, data: fetch(this.href).then((r) => r.arrayBuffer()) });
  };
  w.addEventListener('error', (e) => errors.push(e.message));
  w.addEventListener('unhandledrejection', (e) => errors.push(String(e.reason)));
  const idle = () => !d.body.classList.contains('busy');
  async function download(selector) {
    const index = downloads.length;
    const button = el(selector),
      label = button.textContent,
      pdf = selector !== '#excel-download';
    click(selector);
    if (pdf) {
      const bar = el('#upload-progress');
      check(
        !bar.hidden &&
          bar.getAttribute('aria-label').includes('PDF') &&
          button.disabled &&
          button.getAttribute('aria-busy') === 'true' &&
          button.textContent.includes('준비 중'),
        label + ' 진행 표시 및 재클릭 방지',
      );
    }
    await until(idle, '다운로드');
    if (!downloads[index])
      throw Error(
        '다운로드 실패 ' +
          selector +
          ' ' +
          el(pdf ? '#pdf-status' : '#download-status').textContent,
      );
    if (pdf)
      check(
        !button.disabled &&
          !button.hasAttribute('aria-busy') &&
          button.classList.contains('is-done') &&
          button.textContent.includes('다운로드 요청 완료') &&
          el('#pdf-status').textContent.includes('다운로드를 시작했습니다'),
        label + ' 다운로드 후 버튼 복원',
      );
    return { name: downloads[index].name, data: await downloads[index].data };
  }
  check(w.localStorage === memory, '테스트 창의 저장소 격리');
  const { createRosterStore } = await import('../ui/roster-storage.mjs');
  const waitSaved = () =>
    until(() => el('#saved-settings').dataset.state === 'saved', '명단 저장 완료');
  const readSaved = () => createRosterStore(() => memory).load();
  const legacy = JSON.stringify({ coordinator: coord, mentors: [mentor] });
  memory.setItem(accountKey, legacy);
  const migrated = await readSaved();
  check(
    migrated.state === 'saved' &&
      migrated.mentors.join() === mentor &&
      !store.has(accountKey) &&
      !!store.get(sealedKey) &&
      !store.get(sealedKey).includes(mentor) &&
      !store.get(sealedKey).includes(coord),
    '기존 명단을 읽고 암호화 저장 검증 후 평문 삭제',
  );
  const encrypted = store.get(sealedKey);
  const rotated = createRosterStore(() => memory);
  await rotated.load();
  await rotated.save({ coordinator: coord, mentors: [mentor] });
  check(
    encrypted !== store.get(sealedKey) && (await readSaved()).coordinator === coord,
    '동일 명단 재저장 시 새 초기화 벡터와 기존 프로필 키 사용',
  );
  const damaged = encrypted.slice(0, -8);
  memory.setItem(sealedKey, damaged);
  const broken = createRosterStore(() => memory);
  check(
    (await broken.load()).state === 'unavailable' &&
      (await broken.save({ coordinator: coord, mentors: [] }).then(
        () => false,
        () => true,
      )) &&
      store.get(sealedKey) === damaged,
    '손상된 명단은 자동 덮어쓰기 차단',
  );
  memory.clear();
  memory.setItem(accountKey, legacy);
  const blockedStorage = createRosterStore(() => ({
    ...memory,
    setItem() {
      throw Error('저장 차단');
    },
  }));
  const blockedRoster = await blockedStorage.load();
  check(
    blockedRoster.state === 'failed' &&
      blockedRoster.coordinator === coord &&
      store.get(accountKey) === legacy &&
      !store.has(sealedKey),
    '저장 실패 시 기존 명단 보존',
  );
  memory.clear();
  const delayed = createRosterStore(() => memory);
  await Promise.all(
    Array.from({ length: 20 }, (_, i) =>
      delayed.save({ coordinator: '코디' + i, mentors: [mentor] }),
    ),
  );
  check((await readSaved()).coordinator === '코디19', '연속 입력 시 마지막 명단만 저장');
  memory.clear();
  const failed = createRosterStore(() => ({
    ...memory,
    setItem() {
      throw Error('차단');
    },
  }));
  await failed.save({ coordinator: coord, mentors: [mentor] }).catch(() => {});
  check(!store.size, '신규 저장 실패 시 평문 대체 저장 금지');
  const sizes = [
    [1440, 960],
    [1024, 768],
    [768, 1024],
    [390, 844],
  ];
  const layoutFailures = [];
  async function inspectPage(step, title) {
    const home = step === -1;
    if (!home) {
      click('[data-help-step="' + step + '"]');
      click('#help-next');
      check(
        q('#help-dialog[open]') && el('#help-progress').textContent.startsWith('2 /'),
        title + ' 사용법 이동',
      );
      const count = Number(el('#help-progress').textContent.split('/')[1]);
      click('#help-prev');
      for (let i = 1; i <= count; i++) {
        const spot = el('#help-demo').getBoundingClientRect(),
          box = el('.help-shell').getBoundingClientRect();
        check(
          spot.width > 0 &&
            spot.height > 0 &&
            spot.top >= 0 &&
            spot.bottom <= w.innerHeight &&
            (box.bottom <= spot.top || box.top >= spot.bottom) &&
            box.right <= w.innerWidth,
          title + ' 사용법 위치 ' + i,
        );
        click('#help-next');
      }
      check(!q('#help-dialog[open]'), title + ' 사용법 종료');
    }
    const active = el(home ? '#home' : '#step-' + step);
    const toggle = home ? '#home-theme-toggle' : '#theme-toggle';
    const mode = d.documentElement.dataset.theme;
    const measure = () =>
      new Promise((resolve) => w.requestAnimationFrame(() => w.requestAnimationFrame(resolve)));
    for (const [width, height] of sizes) {
      frame.style.width = width + 'px';
      frame.style.height = height + 'px';
      for (let pass = 0; pass < 2; pass++) {
        click(toggle);
        await measure();
        const theme = d.documentElement.dataset.theme;
        const reason = [];
        if ((mode === theme) !== !!pass) reason.push('테마');
        if (active.hidden || w.innerWidth !== width) reason.push('너비 또는 단계 변경');
        if (d.documentElement.scrollWidth > d.documentElement.clientWidth + 1)
          reason.push('가로 스크롤');
        if (step === 2) {
          const roster = el('#step-2 .roster'),
            work = el('#step-2 .work');
          if (q('#step-2 aside,.jump-to') || roster.clientWidth !== work.clientWidth)
            reason.push('검토 결과 통합 폭');
          for (const tag of all('.roster button.finding')) {
            const r = tag.getBoundingClientRect(),
              cell = tag.closest('td').getBoundingClientRect();
            if (r.left < cell.left - 1 || r.right > cell.right + 1 || r.bottom > cell.bottom + 1)
              reason.push('검토 항목 잘림');
          }
        }
        if (step === 0) {
          const grid = w.getComputedStyle(el('#mentor-grid'));
          const cols = width < 640 ? 1 : width < 900 ? 2 : 3;
          if (grid.gridTemplateColumns.split(' ').length !== cols || grid.gap !== '8px')
            reason.push('명단 열 수·간격');
          const input = el('#mentor-input').getBoundingClientRect(),
            button = el('#add-mentor').getBoundingClientRect();
          if (
            input.height !== button.height ||
            Math.abs(button.right - el('#mentor-form').getBoundingClientRect().right) > 1
          )
            reason.push('입력 영역 정렬');
          const coordinator = el('#coordinator').getBoundingClientRect(),
            period = el('#roster-month').getBoundingClientRect(),
            label = el('label[for="mentor-input"]').getBoundingClientRect(),
            cafe = el('.mentor-field-title a').getBoundingClientRect();
          if (
            coordinator.bottom > period.top ||
            period.bottom > label.top ||
            Math.abs(coordinator.width - period.width) > 1 ||
            Math.abs(input.left - period.left) > 1
          )
            reason.push('코디·연월·멘토 세로 배치');
          if (
            cafe.left < label.right ||
            cafe.left - label.right > 20 ||
            cafe.height < 32 ||
            cafe.bottom > input.top
          )
            reason.push('카페 열기 위치 및 크기');
          if (all('.mentor-card').some((c) => c.offsetHeight < 48 || c.offsetHeight > 52))
            reason.push('카드 높이');
          const edit = el('#edit-roster').getBoundingClientRect(),
            count = el('#mentor-count').getBoundingClientRect();
          if (edit.left < count.right || edit.bottom < count.top || edit.top > count.bottom)
            reason.push('명단 수정 및 인원수 정렬');
        }
        if (!home) {
          const main = el('.app main'),
            footer = el('.app footer');
          if (main.getBoundingClientRect().bottom > footer.getBoundingClientRect().top + 1)
            reason.push('본문과 하단 겹침');
          if (footer.getBoundingClientRect().bottom > w.innerHeight + 1) reason.push('하단 잘림');
          if (main.scrollWidth > main.clientWidth + 1) reason.push('본문 가로 스크롤');
          for (const control of all(
            '.app main button,.app main select,.app main input,.app footer button,.topbar button,.roster td',
          )) {
            const r = control.getBoundingClientRect();
            if (!r.width || !r.height || control.classList.contains('sr')) continue;
            if (r.left < -1 || r.right > d.documentElement.clientWidth + 1)
              reason.push('화면 밖 ' + (control.id || control.className || control.tagName));
          }
        }
        if (reason.length)
          layoutFailures.push(
            title + ' ' + width + ' ' + theme + ' ' + [...new Set(reason)].join(', '),
          );
      }
    }
    frame.style.width = '100%';
    frame.style.height = '820px';
    await measure();
    log('· ' + title + ' · 4가지 크기 × 2가지 테마 검사');
  }
  async function inspectMentorReview() {
    const dialog = el('#detail-dialog'),
      body = el('#detail-body');
    const entries = all('#detail-body .review-fold');
    check(
      dialog.classList.contains('submission-review') &&
        el('#detail-title').textContent === mentor &&
        el('#detail-close').querySelector('svg') &&
        el('#detail-close').textContent === '닫기',
      '멘토별 제목과 닫기 아이콘',
    );
    check(
      entries.length >= 2 &&
        entries.every(
          (entry) =>
            entry.querySelector('summary .review-chevron') &&
            !/펼치기|접기/.test(entry.querySelector('summary').textContent),
        ),
      '검토 항목과 파일 관리의 펼침 아이콘',
    );
    const measure = () =>
      new Promise((resolve) => w.requestAnimationFrame(() => w.requestAnimationFrame(resolve)));
    const bounds = (e) => e.getBoundingClientRect();
    const originalSize = frame.style.cssText;
    for (const [width, height] of [...sizes, [320, 568], [740, 360]]) {
      frame.style.width = width + 'px';
      frame.style.height = height + 'px';
      for (let pass = 0; pass < 2; pass++) {
        click('#theme-toggle');
        for (const expanded of [false, true]) {
          for (const entry of entries) entry.open = expanded;
          await measure();
          // Wait for theme transitions before sampling button colors.
          await Promise.allSettled(dialog.getAnimations({ subtree: true }).map((a) => a.finished));
          const rect = bounds(dialog),
            close = bounds(el('#detail-close'));
          const contexts = all('.review-fold .review-context');
          const style = (selector) => w.getComputedStyle(el(selector));
          const token = (name) => {
            const hex = w
              .getComputedStyle(dialog)
              .getPropertyValue('--review-' + name)
              .trim();
            return (
              'rgb(' +
              hex
                .slice(1)
                .match(/../g)
                .map((part) => parseInt(part, 16))
                .join(', ') +
              ')'
            );
          };
          const clear = 'rgba(0, 0, 0, 0)';
          if (
            style('#detail-dialog').backgroundColor !== token('bg') ||
            style('.review-group').backgroundColor !== token('surface') ||
            style('.revision-list').backgroundColor !== clear ||
            all('.revision-row').some((row) => {
              const css = w.getComputedStyle(row);
              return (
                css.backgroundColor !== clear ||
                css.boxShadow !== 'none' ||
                css.borderLeftWidth !== '0px'
              );
            }) ||
            all('.revision-row .button-secondary').some(
              (b) =>
                !b.matches(':hover') &&
                (w.getComputedStyle(b).backgroundColor !== clear ||
                  w.getComputedStyle(b).borderTopColor !== token('control-border')),
            ) ||
            all('.revision-row .button-main').some(
              (b) =>
                !b.matches(':hover') && w.getComputedStyle(b).backgroundColor !== token('primary'),
            )
          ) {
            layoutFailures.push(
              '멘토 제출 팝업의 파일 영역과 버튼 색상 ' +
                width +
                ' ' +
                d.documentElement.dataset.theme,
            );
          }
          const ok =
            rect.left >= 0 &&
            rect.right <= w.innerWidth + 1 &&
            rect.top >= 0 &&
            rect.bottom <= w.innerHeight + 1 &&
            body.scrollWidth <= body.clientWidth + 1 &&
            dialog.scrollHeight <= dialog.clientHeight + 1 &&
            contexts.every(
              (h) =>
                bounds(h).top >= bounds(h.parentElement.querySelector('.review-label')).bottom - 1,
            );
          body.scrollTop = body.scrollHeight;
          if (
            !ok ||
            Math.abs(bounds(el('#detail-close')).top - close.top) > 1 ||
            close.bottom > bounds(body).top ||
            bounds(entries.at(-1)).bottom > bounds(body).bottom + 1
          ) {
            layoutFailures.push(
              '멘토별 제출 확인 ' +
                width +
                ' ' +
                d.documentElement.dataset.theme +
                ' ' +
                (expanded ? '펼침' : '접힘'),
            );
          }
          body.scrollTop = 0;
        }
      }
    }
    for (const entry of entries) entry.open = false;
    frame.style.cssText = originalSize;
    await measure();
  }
  async function visitHome(index) {
    const main = el('.app main'),
      top = main.scrollTop;
    const fileRows = all('#file-list .file-row');
    click('#workspace-home .mark');
    await until(() => !el('#home').hidden, '로고로 홈 이동');
    check(
      el('#workspace').hidden &&
        el('#home-start').textContent.includes('작업 시작') &&
        d.activeElement === el('#home-title'),
      '홈 이동 및 작업 시작 표시',
    );
    check(
      el('#home-title').textContent === '안녕하세요 ' + coord + ' 코디네이터님!',
      '홈 인사말에 코디 이름 표시',
    );
    click('#home-start');
    check(
      el('#task-picker').open &&
        el('#workspace').hidden &&
        !el('#collect-resume').hidden &&
        el('#collect-start').hidden &&
        all('#task-picker a').length === 2,
      '홈 복귀 후 작업 선택창과 수합 이어하기 표시',
    );
    click('#task-close');
    click('#home-start');
    click('#task-collect');
    await until(() => !el('#workspace').hidden && !el('#step-' + index).hidden, '작업 단계 복귀');
    const restored = all('#file-list .file-row');
    check(
      restored.length === fileRows.length &&
        restored.every((row, i) => row === fileRows[i]) &&
        Math.abs(main.scrollTop - top) < 2,
      '홈 왕복 후 파일 및 스크롤 위치 유지',
    );
  }
  check(
    !q('#home-carousel') &&
      !el('#home').textContent.includes('이 브라우저에서만') &&
      !!q('#home .app-credit'),
    '홈 소개 슬라이드와 중복 안내 제거, 크레딧 유지',
  );
  check(el('#home-title').textContent === '안녕하세요 코디네이터님!', '이름 설정 전 기본 인사말');
  const initial = d.documentElement.dataset.theme;
  click('#home-theme-toggle');
  check(d.documentElement.dataset.theme !== initial, '테마 전환');
  click('#home-theme-toggle');
  await inspectPage(-1, '홈');
  const now = new Date();
  now.setDate(now.getDate() + 7);
  check(
    el('#month').value === now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0'),
    '로컬 날짜에서 7일 뒤의 제출 연월 기본값',
  );
  click('#home-start');
  check(
    el('#task-picker').open &&
      el('#workspace').hidden &&
      el('#collect-resume').hidden &&
      !el('#collect-start').hidden,
    '작업 시작 시 작업 선택창 표시',
  );
  const destinations = all('#task-picker a');
  check(
    destinations.length === 2 &&
      el('#task-picker .task-option') === el('#task-collect') &&
      destinations[0].href === 'https://hope-mentoring.github.io/coordinator/' &&
      destinations[1].href === 'https://hope-mentoring.github.io/' &&
      destinations.every((a) => a.target === '_blank' && a.relList.contains('noreferrer')),
    '일지 수합 우선 배치 및 코디·멘토 엑셀일지 새 탭 주소',
  );
  click('#task-close');
  check(!el('#task-picker').open && !el('#home').hidden, '선택 취소 시 홈 유지');
  click('#home-start');
  const LocalDate = w.Date;
  try {
    w.Date = class extends LocalDate {
      constructor(...args) {
        super(...(args.length ? args : [2026, 11, 25, 0, 0]));
      }
    };
    click('#task-collect');
    check(
      !el('#task-picker').open && !el('#step-0').hidden && !el('#workspace').hidden,
      '수합 선택 시 담당 멘토로 이동',
    );
    check(
      el('#month').value === '2027-01' &&
        el('#roster-month').textContent === '2027년 1월' &&
        el('#current-month').textContent === '2027년 1월',
      '12월 25일 자정에 작업을 시작하면 다음 해 1월로 갱신',
    );
  } finally {
    w.Date = LocalDate;
  }
  check(
    el('#setup-period').hidden && el('#mentor-entry').hidden && el('#next').hidden,
    '첫 명단은 이름부터 입력',
  );
  enter('#coordinator', coord);
  check(!el('#setup-period').hidden && el('#mentor-entry').hidden, '코디 입력 후 날짜만 추가 표시');
  enter('#month', '2026-11', 'change');
  const chooseMonth = (month) => {
    click('#month-switch');
    click('#month-options [data-month="' + month + '"]');
  };
  click('#month-switch');
  check(
    el('#month-picker').open &&
      d.activeElement.value === '2026-11' &&
      all('#month-options button').length === 12,
    '1단계에서 제출 연월 열기 및 선택 월에 포커스',
  );
  click('#month-picker-close');
  click('#roster-month');
  click('#month-year-next');
  click('#month-picker-close');
  check(
    el('#roster-month').textContent === '2026년 11월' && el('#month').value === '2026-11',
    '본문 연월 선택 취소 시 기존 월 유지',
  );
  check(el('#mentor-entry').hidden, '연월 선택 취소 시 멘토 입력 보류');
  click('#roster-month');
  click('#month-year-next');
  click('#month-options [data-month="01"]');
  check(!el('#mentor-entry').hidden && !el('#next').hidden, '월 선택 후 명단 입력 표시');
  check(el('#roster-month').textContent === '2027년 1월', '본문 연월 버튼에서 다음 해 선택');
  check(
    el('#month').value === '2027-01' && el('#current-month').textContent === '2027년 1월',
    '연도 전환 및 1단계 입력 동기화',
  );
  click('#month-switch');
  click('#month-year-prev');
  click('#month-options [data-month="11"]');
  check(el('#add-mentor').disabled && !q('#step-0 .primary'), '빈 입력 비활성 및 다음 버튼만 강조');
  check(
    el('#month').hidden &&
      el('#roster-month').getClientRects().length &&
      el('#mentor-count').getClientRects().length,
    '첫 등록 시 선택한 연월과 코디 인원수 표시',
  );
  enter('#coordinator', coord);
  check(
    q('.mentor-card.is-coordinator .coordinator-badge') && !q('.mentor-card.is-coordinator button'),
    '코디 자동 등록 및 삭제 버튼 제외',
  );
  await waitSaved();
  check(store.has(sealedKey) && !store.has(accountKey), '평문 없는 브라우저 저장 확인');
  el('#save-info-trigger').focus();
  check(
    !el('#save-tip').hidden && el('#save-tip').textContent.includes('다른 기기'),
    '저장 범위 툴팁',
  );
  el('#save-info-trigger').dispatchEvent(
    new w.KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }),
  );
  check(el('#save-tip').hidden, '저장 안내 닫기');
  const nameInput = el('#mentor-input');
  const cafeLink = el('.mentor-field-title a');
  check(
    cafeLink.href === 'https://cafe.naver.com/dreamdalseo' &&
      cafeLink.target === '_blank' &&
      cafeLink.relList.contains('noopener'),
    '카페 새 탭 링크',
  );
  const pasteRoster = (text) => {
    const data = new w.DataTransfer();
    data.setData('text/plain', text);
    return nameInput.dispatchEvent(
      new w.ClipboardEvent('paste', { clipboardData: data, cancelable: true, bubbles: true }),
    );
  };
  check(pasteRoster('다예시 라예시'), '일반 이름 붙여넣기는 브라우저 기본 동작 유지');
  pasteRoster(
    '담당 멘토(3명)\r\n나코디(코디), 가멘토, 다예시\r\n\r\n활동 멘토(1명)\r\n다예시\r\n\r\n미활동 멘토(2명)\r\n나코디(코디), 가멘토\r\n\r\n특이사항\n-',
  );
  check(
    nameInput.value === '가멘토, 다예시' &&
      !el('#add-mentor').disabled &&
      all('.mentor-card').length === 1,
    '카페 글에서 담당 멘토만 추출하고 추가 전 확인',
  );
  nameInput.select();
  pasteRoster('나코디(코디), 가멘토, 다예시');
  check(nameInput.value === '가멘토, 다예시', '명단 한 줄만 붙여넣어도 코디 표기 제외');
  pasteRoster('나코디(코디), 라예시');
  check(
    nameInput.value === '가멘토, 다예시, 라예시',
    '입력 중 카페 명단을 붙여넣어도 이름이 이어지지 않음',
  );
  enter('#mentor-input', '');
  nameInput.dispatchEvent(new w.CompositionEvent('compositionstart'));
  enter('#mentor-input', mentor);
  const composing = new w.KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    key: 'Enter',
    isComposing: true,
  });
  nameInput.dispatchEvent(composing);
  el('#mentor-form').requestSubmit();
  check(
    composing.defaultPrevented && all('.mentor-card').length === 1,
    '한글 조합 중 Enter 중복 등록 차단',
  );
  nameInput.dispatchEvent(new w.CompositionEvent('compositionend'));
  enter('#mentor-input', mentor + ', 다예시 라예시 ' + mentor);
  click('#add-mentor');
  check(
    !nameInput.value && d.activeElement === nameInput && el('#add-mentor').disabled,
    '추가 후 입력창 초기화와 포커스 유지',
  );
  check(
    el('#mentor-count').textContent === '멘토 3명 · 코디 포함 총 4명' &&
      all('.mentor-card').length === 4,
    '일괄 등록과 중복 제외',
  );
  click('#mentor-grid button[aria-label*="라예시"]');
  click('#mentor-grid button[aria-label*="다예시"]');
  const existingCard = el('.mentor-card:not(.is-coordinator)');
  enter('#coordinator', '테스트코디');
  check(
    existingCard.isConnected && el('.is-coordinator .mentor-name').textContent === '테스트코디',
    '코디 이름만 바뀌면 기존 멘토 카드 재사용',
  );
  enter('#coordinator', mentor);
  check(
    all('.mentor-card').length === 1 && el('.is-coordinator .mentor-name').textContent === mentor,
    '코디 이름이 멘토와 같아지면 중복 카드 방지',
  );
  enter('#coordinator', coord);
  check(all('.mentor-card').length === 2, '코디와 멘토 이름이 다시 달라지면 원래 명단 복원');
  await waitSaved();
  const saved = await readSaved();
  check(
    saved.coordinator === coord && saved.mentors.join() === mentor,
    '담당 멘토 추가·삭제 및 자동 저장',
  );
  await inspectPage(0, '담당 멘토');
  click('#edit-roster');
  check(
    el('#mentor-form').hidden &&
      el('#roster-settings').hidden &&
      !el('.mentor-card .remove').getClientRects().length,
    '명단 확인 모드에서 입력과 삭제 도구 접기',
  );
  check(
    q('.roster-top #roster-month') && el('#month').value === '2026-11',
    '수정 완료 후 선택한 제출 연월을 명단 상단에 표시',
  );
  click('#edit-roster');
  check(
    !el('#mentor-form').hidden && d.activeElement === nameInput,
    '명단 수정 시 입력란으로 이동',
  );
  check(
    q('#setup-period #roster-month') &&
      !el('#setup-period').hidden &&
      el('#accept-roster-month').hidden &&
      !el('#mentor-entry').hidden,
    '명단 수정 시 연월 재확인 없이 세 입력 영역을 모두 표시',
  );
  click('#roster-month');
  click('#month-options [data-month="10"]');
  check(
    el('#month').value === '2026-10' &&
      el('#current-month').textContent === '2026년 10월' &&
      el('#roster-month').textContent === '2026년 10월' &&
      !el('#mentor-entry').hidden,
    '명단 수정 화면에서 제출 월 변경 및 헤더 동기화',
  );
  chooseMonth('11');
  click('#next');
  check(!el('#step-1').hidden && !q('#file-list .file-row'), '예시 파일이 없는 작업 시작');

  check(el('#clear-files').disabled, '빈 파일 목록에서 전체 삭제 비활성화');
  const { original, current, rest, duplicate } = await fixtures(w);
  const bundle = (files) => {
    const data = new w.DataTransfer();
    files.forEach((file) => data.items.add(file));
    return data;
  };
  const unmatched = Array.from(
    { length: 6 },
    (_, i) => new w.File([current], '미등록' + i + '(11월).' + current.name.split('.').pop()),
  );
  el('#files').files = bundle(unmatched).files;
  el('#files').dispatchEvent(new w.Event('change', { bubbles: true }));
  await until(idle, '미지정 파일 6개 업로드');
  const alertBox = el('#mentor-alert');
  const bounds = alertBox.getBoundingClientRect();
  check(
    alertBox.matches(':modal') &&
      bounds.width > 0 &&
      Math.abs(bounds.y + bounds.height / 2 - w.innerHeight / 2) < 2 &&
      all('#mentor-alert-files li').length === 6 &&
      el('#mentor-alert-desc').textContent.includes('파일 6개'),
    '미지정 파일 6개가 화면 중앙 팝업에 표시됨',
  );
  click('#mentor-alert-go');
  click('#clear-files');
  click('#clear-files-confirm');
  check(!el('#mentor-alert-files').textContent, '전체 삭제 후 미지정 팝업의 파일명 제거');
  const badName = '가멘토(11월).xlsx';
  el('#files').files = bundle([new w.File(['unknown format'], badName)]).files;
  el('#files').dispatchEvent(new w.Event('change', { bubbles: true }));
  await until(idle, '지원하지 않는 실적 양식 처리');
  click('.file-reading-detail button.warning');
  check(
    el('#support-dialog').open &&
      el('#failure-name').textContent === badName &&
      el('#failure-reason').textContent &&
      el('#support-failure').textContent.includes('이 파일만') &&
      el('#support-failure').textContent.includes('이종화') &&
      el('#support-email').textContent.includes('@'),
    '읽기 실패한 파일에만 원인과 이메일 문의 안내',
  );
  click('#support-close');
  click('#file-list .remove');
  check(
    !el('#failure-name').textContent && !el('#failure-reason').textContent,
    '마지막 파일을 개별 삭제하면 읽기 실패 정보 제거',
  );
  el('#files').files = bundle([original, current]).files;
  el('#files').dispatchEvent(new w.Event('change', { bubbles: true }));
  el('#dropzone').dispatchEvent(
    new w.DragEvent('drop', {
      bubbles: true,
      cancelable: true,
      dataTransfer: bundle([...rest, current, duplicate]),
    }),
  );
  check(
    el('#clear-files').disabled && el('#workspace-home').disabled,
    '분석 중 전체 삭제와 홈 이동 방지',
  );
  check(el('#month-switch').disabled, '분석 중 연월 변경 잠금');
  const bar = el('#upload-progress'),
    box = bar.getBoundingClientRect();
  check(
    !bar.hidden &&
      box.top === 0 &&
      box.height >= 3 &&
      d.elementFromPoint(1, 1) !== bar &&
      w.getComputedStyle(bar.firstElementChild).backgroundColor !== 'transparent',
    '업로드 상단 진행 표시',
  );
  await until(idle, '파일 대기열 처리', 45000);
  check(
    all('.file-original p').some((p) => p.textContent === mentor + '_(11월).xlsx'),
    '원본 파일명 공백 표시',
  );
  const files = () => all('#file-list .file-row');
  check(
    files().length === 6 && el('#upload-status').textContent.includes('중복'),
    '분석 중 추가 드롭 및 파일명 정리 후 중복 제외',
  );
  check(el('#upload-files').open, '멘토 선택이 필요한 목록 자동 열기');
  const duplicateList = el('#upload-status details');
  check(
    !duplicateList.open && duplicateList.querySelector('summary').textContent.includes('2개'),
    '업로드 중복 건수와 접힌 파일 상세',
  );

  check(
    el('.file-columns').children[2].textContent === '멘토' &&
      el('#mentor-alert').open &&
      el('#mentor-alert-desc').textContent.includes('파일 1개'),
    '업로드 완료 시 멘토 미지정 파일 수 안내',
  );
  click('#mentor-alert-go');
  check(
    !el('#mentor-alert').open && d.activeElement === el('#file-list select'),
    '첫 멘토 선택란으로 이동',
  );
  enter('#file-list select', mentor, 'change');
  check(!el('#mentor-alert').open, '멘토 선택 후 안내 해제');
  click('#upload-status summary');
  check(duplicateList.open && duplicateList.textContent.includes('→'), '이름 정리 전후 확인');
  click('#upload-status summary');
  check(
    !q('#file-list select') &&
      files().every((row) => row.textContent.includes('건') && !row.textContent.includes('0건')),
    'HWPX·PDF·XLS·XLSX 분석과 담당자 지정',
  );
  const assignedFiles = files();
  chooseMonth('12');
  check(
    el('#month').value === '2026-12' &&
      files().length === assignedFiles.length &&
      files().every((row, i) => row === assignedFiles[i]) &&
      !q('#file-list select'),
    '2단계 연월 변경 후 업로드 및 담당자 유지',
  );
  chooseMonth('11');
  await inspectPage(1, '일지 파일');
  await visitHome(1);
  check(files().length === 6 && !q('#file-list select'), '홈에서 복귀해도 담당자 지정 유지');
  const reading = all('.file-reading-detail')
    .map((b) => b.textContent)
    .join(' ');
  check(
    reading === Array(6).fill('읽기 완료').join(' '),
    '월 혼합도 파일을 읽은 경우 읽기 완료로 표시',
  );
  click('#next');
  check(
    !el('#all-submissions').open && q('#review-grid .review-card'),
    '먼저 처리할 항목을 표시하고 전체 명단은 접기',
  );
  check(
    el('#review-title').textContent === '일지 검토' &&
      el('#review-people').textContent.includes('전체 제출 현황'),
    '3단계와 전체 명단 명칭 구분',
  );
  await inspectPage(2, '검토 타일');
  check(el('#submitted-percent').textContent === '100%', '명단 타일 제출률');
  click('#review-people');
  await until(
    () => el('#all-submissions').open && !d.documentElement.dataset.rosterMotion,
    '전체 명단 열기',
  );
  d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await until(
    () => !el('#review-overview').hidden && !d.documentElement.dataset.rosterMotion,
    'Esc로 타일 복귀',
  );
  check(d.activeElement === el('#review-people'), '제출 명단 타일 포커스 복원');
  click('#review-grid .review-card');
  await until(
    () => !el('#review-tasks').hidden && !d.documentElement.dataset.rosterMotion,
    '오류 상세 열기',
  );
  click('#back');
  await until(
    () => !el('#review-overview').hidden && !d.documentElement.dataset.rosterMotion,
    '하단 이전으로 복귀',
  );
  check(d.activeElement.matches('.review-card'), '오류 타일 포커스 복원');
  click('#review-people');
  await until(
    () => el('#all-submissions').open && !d.documentElement.dataset.rosterMotion,
    '전체 명단 열기',
  );
  w.history.back();
  await until(
    () => !el('#review-overview').hidden && !d.documentElement.dataset.rosterMotion,
    '브라우저 뒤로 타일 복귀',
  );
  click('#review-people');
  await until(
    () => el('#all-submissions').open && !d.documentElement.dataset.rosterMotion,
    '전체 명단 열기',
  );
  check(el('#review-title').textContent === '전체 제출 현황', '전체 제출 현황 제목');
  chooseMonth('12');
  check(
    el('#step-2 [role=meter]').getAttribute('aria-valuenow') === '0' &&
      el('.roster').textContent.includes('11월 이월 확인'),
    '3단계에서 제출률과 이월 대상 즉시 갱신',
  );
  check(
    el('#month-alert').open &&
      el('#month-alert-date').textContent === '2026년 12월' &&
      el('#month-alert-count').textContent.includes('100%'),
    '미제출 다수 시 선택한 연월과 비율 경고',
  );
  click('#month-alert-change');
  check(el('#month-picker').open, '경고창에서 연월 선택으로 바로 이동');
  click('#month-options [data-month="11"]');
  check(
    !el('#month-alert').open && files().length === 6,
    '연월을 바로잡으면 파일을 유지하고 경고 해제',
  );
  const monthTask = all('#step-2 .roster .finding').find((b) =>
    b.textContent.includes('활동 월 불일치'),
  );
  check(
    monthTask?.closest('tr').querySelector('.person').textContent.includes(coord),
    '활동 월 오류를 해당 코디 행에 표시',
  );
  monthTask.click();
  check(
    !q('#detail-body details[open]') &&
      q('.review-group>.review-item:first-child') &&
      q('#detail-body>.revision-list:last-child') &&
      !el('.review-item .detail-entry').getClientRects().length,
    '검토 항목과 파일 추가·교체 모두 접고 파일 작업을 마지막에 표시',
  );
  check(
    el('.review-overview .warning').textContent ===
      '확인 필요 ' + all('.review-group .review-item').length + '건' &&
      !q('.review-overview .danger') &&
      el('.review-item>summary').textContent.includes('10월'),
    '선택한 항목의 검토 건수 및 불일치 월 표시',
  );
  click('#detail-body .review-item>summary');
  check(
    el('.review-item .detail-entry').getClientRects().length && !el('.revision-list').open,
    '선택한 검토 사항만 표시',
  );
  const msg = el('#detail-body').textContent;
  check(
    msg.includes('10월') && msg.includes('2행') && msg.includes('2026-10-09'),
    '제출 현황에서 다른 달 실적의 원본 파일·행·날짜 안내',
  );
  click('#detail-close');
  check(!el('#step-2').hidden && all('#step-2 tbody tr').length === 2, '제출 현황 두 명 표시');
  check(
    q('#step-2 [role=meter]')?.getAttribute('aria-valuenow') === '100' &&
      el('#step-2 tbody').textContent.includes('선택'),
    '코디 엑셀 단독과 멘토 두 파일 모두 제출 완료',
  );
  await inspectPage(2, '일지 검토');
  check(
    !el('#step-2').textContent.includes('중복 제출'),
    '서로 다른 두 달의 엑셀을 중복 처리하지 않음',
  );
  click('#step-2 [data-filter=missing]');
  check(
    all('#step-2 tbody tr:not([hidden])').length === 0,
    '코디 엑셀 단독 제출은 미제출에서 제외',
  );
  await visitHome(2);
  check(
    q('#step-2 [data-filter=missing][aria-pressed=true]'),
    '홈에서 복귀해도 제출 현황 필터 유지',
  );
  click('#review-return');
  await until(
    () => !el('#review-overview').hidden && !d.documentElement.dataset.rosterMotion,
    '전체 명단에서 카드 복귀',
  );
  const stableUploads = files(),
    stableRows = all('#step-2 tbody tr');
  click('#back');
  await until(() => !el('#step-1').hidden, '변경 없이 파일 목록 복귀');
  check(
    files().every((row, i) => row === stableUploads[i]),
    '파일 목록 왕복 시 기존 파일 행 유지',
  );
  click('#next');
  await until(() => !el('#step-2').hidden, '동일 명단 제출 현황 복귀');
  check(
    all('#step-2 tbody tr:not([hidden])').length === 2 &&
      q('#step-2 [data-filter=all][aria-pressed=true]') &&
      all('#step-2 tbody tr').every((row, i) => row === stableRows[i]),
    '검토 결과 재사용 시 전체 보기 복원',
  );
  click('#review-people');
  await until(
    () => el('#all-submissions').open && !d.documentElement.dataset.rosterMotion,
    '전체 명단 열기',
  );
  const carry = all('#step-2 .roster .finding').find((b) =>
    b.textContent.includes('10월 이월 확인'),
  );
  if (!carry) throw Error('이월 확인 버튼 없음');
  carry.click();
  check(
    !q('#detail-body details[open]') &&
      q('.review-group>.carry-review:last-child') &&
      q('.review-group+.revision-list') &&
      !el('.carryover-choice').getClientRects().length,
    '이월 제출 확인도 파일 작업 위에 접힌 상태로 표시',
  );
  check(
    el('.review-overview .carry-count').textContent ===
      '이월 ' + all('.carryover-choice').length + '건',
    '실제 이월 월별 건수',
  );
  await inspectMentorReview();
  click('#detail-body .carry-review>summary');
  check(
    el('.carryover-choice').getClientRects().length && !el('.revision-list').open,
    '이월만 펼쳐서 선택 가능',
  );
  click('#detail-body input[aria-label*="2026-10"]');
  click('.carry-review>summary');
  check(
    !el('.carry-review').open && el('.carry-review>summary').textContent.includes('반영 전'),
    '이월 항목을 접어도 아직 반영하지 않은 선택을 구분',
  );
  click('.carry-review>summary');
  check(
    el('input[aria-label*="2026-10"]').checked && !el('.revision-list').open,
    '이월 선택을 유지하고 파일 추가 영역은 접힌 상태 유지',
  );
  click('#detail-body button.primary');
  const applied = el('.roster .carry-applied');
  chooseMonth('11');
  check(!el('#month-confirm').open, '같은 달은 승인 초기화 없이 유지');
  chooseMonth('10');
  check(
    el('#month-confirm').open &&
      el('#month-reset-notice').textContent.includes('이월 승인') &&
      el('#month').value === '2026-11',
    '승인 초기화 전 확인',
  );
  click('#month-cancel');
  check(
    applied === el('.roster .carry-applied') && el('#month').value === '2026-11',
    '연월 변경 취소 시 이월 승인 및 원래 월 유지',
  );
  check(
    applied.textContent.includes('반영됨') &&
      w.getComputedStyle(applied).backgroundColor !== 'rgba(0, 0, 0, 0)',
    '이월 반영 상태 강조',
  );
  click('#correction-details');
  check(
    !q('#detail-body details[open]') &&
      !q('#detail-dialog.submission-review') &&
      q('#detail-dialog .dialog-actions:last-child #detail-close.primary'),
    '자동 수정 내역의 기본 닫기 버튼과 초기 접힘 상태 유지',
  );
  click('#detail-body details summary');
  check(
    el('#detail-dialog').textContent.includes('자동 수정 내역 · 엑셀일지') &&
      !el('#detail-body').textContent.includes('엑셀파일'),
    '자동 수정 파일 유형은 제목에만 표시',
  );
  await until(() => q('#detail-body .detail-entry'), '자동 수정 내역 펼치기', 3000);
  check(
    !el('#detail-body').textContent.includes('봉사자 실적 정보 양식') &&
      /행 · 빈 활동 행 삭제/.test(el('#detail-body').textContent),
    '빈 행 삭제 내역에 안내 시트가 있어도 시트명 생략',
  );
  check(
    el('#detail-body').textContent.includes('1300') &&
      el('#detail-body').textContent.includes('1400'),
    '시작 시간 자동 수정 내역',
  );
  click('#detail-close');
  click('#next');
  if (q('#warning-dialog[open]')) click('#review-continue');
  check(
    !el('#step-3').hidden && el('#next').disabled && el('#excel-download').disabled,
    '필수 안내 동의 전 접근 차단',
  );
  check(
    el('#fee-missing-open').hidden,
    '코디 엑셀 단독 제출 및 멘토 정상 제출 시 미제출 명단 숨김',
  );
  const feeSum = () =>
    all('#fee-rows .amount').reduce(
      (n, cell) => n + Number(cell.firstChild.textContent.replace(/\D/g, '')),
      0,
    );
  check(
    !el('#totals').textContent.includes('전체 활동비') && feeSum() === 42000,
    '이번 달 2회와 승인한 이월 1회 합산',
  );
  check(el('#month-switch').disabled, '4단계 연월 변경 잠금');
  await inspectPage(3, '활동비 확인');
  check(
    !el('#month-exclusions').hidden && el('#month-exclusions').textContent.includes('1행'),
    '월 불일치 1행 제외 안내',
  );
  const openCoord = () =>
    all('#fee-rows tr')
      .find((row) => row.textContent.includes(coord))
      .click();
  const coordChoice = '#fee-review-rows input[type=checkbox]';
  openCoord();
  check(el(coordChoice).checked, '코디활동 기본 인정');
  click(coordChoice);
  check(feeSum() === 28000, '코디활동 제외 즉시 반영');
  click('#fee-review-close');
  openCoord();
  check(!el(coordChoice).checked, '코디활동 제외 유지');
  click(coordChoice);
  check(feeSum() === 42000, '코디활동 재인정');
  click('#fee-review-close');
  const mentorRow = all('#fee-rows tr').find((row) => row.textContent.includes(mentor));
  mentorRow.click();
  click('#fee-review-rows input[type=checkbox]');
  check(feeSum() === 56000, '특별활동 수동 인정 후 즉시 금액 반영');
  click('#fee-review-close');
  check(el('#fee-guide-action').textContent === '필수 안내 열기', '동의 전 필수 안내 열기 표시');
  click('#fee-file-guide');
  click('#detail-close');
  check(el('#next').disabled, '필수 안내를 닫는 것만으로 동의되지 않음');
  click('#fee-file-guide');
  click('#guide-read-check');
  click('#detail-close');
  check(el('#fee-guide-action').textContent === '안내 다시 보기', '동의 후 안내 다시 보기 표시');
  check(!el('#step-4').hidden && !el('#excel-download').disabled, '동의 후 다운로드 단계 열림');
  check(el('#month-switch').disabled, '5단계 연월 변경 잠금');
  await inspectPage(4, '다운로드 및 복사');
  await visitHome(4);
  check(
    feeSum() === 56000 && !el('#excel-download').disabled,
    '홈에서 복귀해도 이월·활동비 인정 및 동의 유지',
  );
  const output = await download('#excel-download');
  if (window.captureTestWorkbook)
    await window.captureTestWorkbook(Array.from(new Uint8Array(output.data)));
  const exportedZip = await JSZip.loadAsync(output.data);
  const sheetXml = await exportedZip.file('xl/worksheets/sheet2.xml').async('string');
  check(
    !new DOMParser().parseFromString(sheetXml, 'application/xml').querySelector('parsererror') &&
      sheetXml.includes('예시_x000B_기관'),
    '제어문자가 포함된 소속도 정상적인 실적 XML로 저장',
  );
  const workbook = XLSX.read(output.data, { type: 'array' });
  const rows = workbook.SheetNames.flatMap((sheet) =>
    XLSX.utils.sheet_to_json(workbook.Sheets[sheet], { header: 1, raw: true, blankrows: false }),
  ).filter((row) => [coord, mentor].includes(row[0]));
  check(
    output.name === coord + '(11월)_실적.xlsx' && rows.length === 4 && rows[0][0] === coord,
    '코디 우선 통합 실적 엑셀 다시 열기',
  );
  check(
    rows.some((row) => String(row[5]) === '20261010') &&
      rows.some((row) => String(row[5]) === '20261105' && String(row[6]) === '1400'),
    '한 파일에 이월 실적과 수정한 시작 시간 포함',
  );
  const { data } = await download('#pdf-download');
  const zip = await JSZip.loadAsync(data);
  const pdfName = mentor + '(11월).pdf';
  const readPDF = async (bytes) => (await PDFLib.PDFDocument.load(bytes)).getPageCount();
  check(
    Object.keys(zip.files).join() === pdfName &&
      (await readPDF(await zip.file(pdfName).async('uint8array'))) === 1,
    '당월 ZIP에서 원본과 겹치는 최종 PDF만 다시 열기',
  );
  check(
    el('#prep-progress').max === 5 && el('#prep-progress').value === 2,
    '이월 다운로드를 포함한 제출 준비 진행률',
  );
  const prior = await download('#carryover-downloads button');
  check(
    prior.name === mentor + '(10월).pdf' && (await readPDF(prior.data)) === 1,
    '이월 1건은 별도 PDF로 저장',
  );
  click('#copy-fees');
  await until(() => q('#fee-copy-dialog[open]'), '활동비 복사 알림');
  check(copies[0] === '14000\n42000', '코디와 멘토 금액만 세로로 복사');
  click('#fee-copy-close');
  click('#copy-cafe');
  await until(
    () => copies.length >= 2 && !el('#copy-cafe').hasAttribute('aria-busy'),
    '카페 게시글 복사',
  );
  check(!el('#prepared').hidden && el('#prep-progress').value === 5, '다섯 작업 완료 표시');
  check(
    copies[1].includes('활동 멘토(1명)\n' + mentor) &&
      copies[1].endsWith('미활동 멘토(1명)\n' + coord + '(코디)\n\n특이사항\n-') &&
      !copies[1].includes('2회 미만') &&
      !el('#post').textContent.includes('2회 미만') &&
      copies[1] === el('#cafe-preview').value,
    '활동 1회인 사람이 없으면 미리보기와 복사본 모두 미활동 명단 다음에 특이사항 표시',
  );
  check(!el('#post-preview').open, '게시글 미리보기 접힌 상태');
  click('#post-preview summary');
  check(
    all('#post section')
      .map((e) =>
        [e.querySelector('h3').textContent, e.querySelector('p')?.textContent]
          .filter(Boolean)
          .join('\n'),
      )
      .join('\n\n') === copies[1],
    '게시글 미리보기와 복사 문구 일치',
  );
  w.history.back();
  await until(() => !el('#step-3').hidden, '브라우저 뒤로가기');
  check(feeSum() === 56000, '브라우저 뒤로가기 후 승인과 총액 유지');
  w.history.forward();
  await until(() => !el('#step-4').hidden, '브라우저 앞으로가기');
  check(!el('#excel-download').disabled, '앞으로가기 후 다운로드 동의 유지');
  click('#sidebar-toggle');
  click('#steps button[data-step="1"]');
  await until(() => !el('#step-1').hidden, '단계 메뉴 이동');
  check(files().length === 6, '단계 메뉴로 이동해도 파일 유지');
  click('#clear-files');
  check(
    el('#clear-files-dialog').open &&
      el('#clear-files-count').textContent === '6' &&
      d.activeElement === el('#clear-files-cancel'),
    '전체 삭제 전 실제 파일 수 표시와 취소 기본 선택',
  );
  click('#clear-files-cancel');
  check(
    !el('#clear-files-dialog').open && files().length === 6 && !el('#excel-download').disabled,
    '취소하면 목록과 승인 상태 유지',
  );
  const checkRemovedFileViews = (label) => {
    check(
      !el('#cafe-preview').value &&
        !el('#step-2 .roster').onclick &&
        !el('#step-2 .filter').onclick &&
        all(
          '#detail-title, #detail-body, #revision-status, #quick-status, #review-tasks, ' +
            '#step-2 .roster, .unassigned-list, #fee-review-title, #fee-review-rows, #fee-rows, ' +
            '#fee-month-summary, #fee-review-total, #carryover-downloads, #excluded-carryovers, #post',
        ).every((element) => !element.hasChildNodes()),
      label + ' 후 숨겨진 검토·활동비·게시글과 이전 파일 참조 제거',
    );
  };
  const surviving = files().slice(1);
  click('#file-list .remove');
  checkRemovedFileViews('개별 삭제');
  check(
    files().length === surviving.length && files().every((row, i) => row === surviving[i]),
    '파일 삭제 시 남은 행 유지',
  );
  check(
    files().length === 5 && el('#upload-status').textContent.includes('5개'),
    '파일을 빼면 목록과 상단 안내의 파일 수 동기화',
  );
  check(
    !el('#copy-feedback').textContent && !el('#cafe-feedback').textContent,
    '입력 변경 시 이전 복사 완료 안내 제거',
  );
  el('#files').files = bundle([original]).files;
  el('#files').dispatchEvent(new w.Event('change', { bubbles: true }));
  await until(idle, '한글 원본 다시 읽기');
  if (q('#file-list .file-assign')) {
    check(el('#mentor-alert').matches(':modal'), '한글 원본 다시 읽기 시 미지정 팝업');
    click('#mentor-alert-go');
  }
  click('#next');
  await until(() => !el('#step-2').hidden, '파일 변경 후 제출 현황');
  check(!q('.roster .carry-applied'), '교체한 멘토 자료의 이월 확인 초기화');
  click('#next');
  if (q('#warning-dialog[open]')) click('#review-continue');
  await until(() => !el('#step-3').hidden, '파일 변경 후 활동비 재검토');
  check(
    feeSum() === 28000 && el('#next').disabled,
    '교체한 멘토의 특별활동과 최종 확인 재승인 필요',
  );
  click('#sidebar-toggle');
  click('#steps button[data-step="1"]');
  await until(() => !el('#step-1').hidden, '전체 삭제할 목록으로 이동');
  if (q('#file-list .file-assign')) {
    check(el('#mentor-alert').matches(':modal'), '전체 삭제할 목록으로 이동 시 미지정 팝업');
    click('#mentor-alert-go');
  }
  click('#clear-files');
  click('#clear-files-confirm');
  checkRemovedFileViews('전체 삭제');
  check(
    !files().length &&
      el('#clear-files').disabled &&
      !el('#clear-files-dialog').open &&
      el('#file-count').textContent === '총 0개 · 한글·PDF 0개 · 엑셀 0개',
    '전체 삭제 후 파일 수 및 목록 초기화',
  );
  check(
    !q('#fee-rows tr') &&
      !q('#carryover-downloads button') &&
      el('#excel-download').disabled &&
      el('#copy-fees').disabled,
    '이전 파일의 계산 및 다운로드 상태 초기화',
  );
  check(
    d.activeElement === el('#choose-files') &&
      el('#coordinator').value === coord &&
      el('#month').value === '2026-11' &&
      (await readSaved()).mentors.join() === mentor,
    '다시 파일 선택 가능하며 명단과 제출 연월 유지',
  );
  el('#files').files = bundle([current]).files;
  el('#files').dispatchEvent(new w.Event('change', { bubbles: true }));
  await until(idle, '전체 삭제 후 동일 파일 재업로드');
  check(
    files().length === 1 &&
      !el('#clear-files').disabled &&
      !el('#upload-status').textContent.includes('중복'),
    '같은 파일을 다시 추가할 수 있음',
  );
  click('#next');
  await until(() => !el('#step-2').hidden, '제출 현황에서 누락 보완');
  check(el('#month-alert').open, '미제출 100% 경고');
  click('#month-alert-keep');
  click('#next');
  if (q('#warning-dialog[open]')) click('#review-continue');
  await until(() => !el('#step-3').hidden, '미제출 명단 확인 단계 이동');
  check(
    !el('#fee-missing-open').hidden && !el('#fee-missing').open,
    '미제출자 명단은 버튼으로만 표시',
  );
  click('#fee-missing-open');
  check(
    el('#fee-missing').open &&
      el('#fee-missing-title').textContent === '미제출 2명' &&
      all('#fee-missing-names li > span')
        .map((item) => item.textContent)
        .join() === [coord, mentor].join() &&
      el('#fee-missing-names li:first-child small').textContent === '코디' &&
      !q('#fee-missing-names li:last-child small') &&
      !q('#fee-rows tr'),
    '미제출 명단에 파일 없는 코디와 엑셀만 낸 멘토 표시',
  );
  click('#fee-missing button');
  check(
    !el('#fee-missing').open && d.activeElement === el('#fee-missing-open'),
    '미제출자 명단 닫기 및 초점 복귀',
  );
  click('#back');
  await until(() => !el('#step-2').hidden, '미제출 명단 확인 후 검토 복귀');
  if (q('#month-alert[open]')) click('#month-alert-keep');
  click('#review-grid [data-type="미제출"]');
  await until(
    () => !el('#review-tasks').hidden && !d.documentElement.dataset.rosterMotion,
    '오류 상세 열기',
  );
  const quick = all('.review-task').find((row) => row.textContent.includes(mentor));
  check(
    !!quick?.querySelector('input[type=file]') && quick.textContent.includes('한글·PDF 추가'),
    '누락된 멘토의 일지 추가 바로가기',
  );
  quick.dispatchEvent(
    new w.DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: bundle([rest[0]]) }),
  );
  await until(idle, '할 일에서 해당 멘토에게 파일 추가');
  check(
    files().length === 2 && !el('#detail-dialog').open && !el('#undo-revision').hidden,
    '팝업 없이 추가 및 재검사',
  );
  click('#undo-revision');
  check(
    files().length === 1 && el('#undo-revision').hidden && q('.review-task .task-action'),
    '잘못 추가한 파일 되돌리기',
  );
  click('#review-return');
  await until(
    () => !el('#review-overview').hidden && !d.documentElement.dataset.rosterMotion,
    '미제출에서 카드 복귀',
  );
  click('#review-people');
  await until(
    () => el('#all-submissions').open && !d.documentElement.dataset.rosterMotion,
    '전체 명단 열기',
  );
  click('#step-2 [data-filter=missing]');
  const missing = all('#step-2 .roster tr:not([hidden]) .finding.danger').find((b) =>
    b.closest('tr').textContent.includes(mentor),
  );
  check(!!missing, '한글·PDF 누락 멘토');
  missing.click();
  const journal = '.revision-row[data-kind="journal"][data-month="2026-11"]';
  const excel = '.revision-row[data-kind="excel"][data-month="2026-11"]';
  const toggle = 'details.revision-list>summary';
  check(
    !el('details.revision-list').open &&
      !el(journal + ' button').getClientRects().length &&
      el('.review-overview .danger').textContent === '미제출 1건' &&
      el('.review-item.is-missing>summary').textContent.includes('한글·PDF 일지 미제출') &&
      !el(toggle).textContent.includes('미제출'),
    '누락 파일 종류는 제출 현황에만 표시',
  );
  click(toggle);
  check(
    el(journal + ' button').textContent === '파일 추가' &&
      el(journal + ' button').getClientRects().length,
    '펼치면 파일 추가 버튼 표시',
  );
  click(toggle);
  check(!el('details.revision-list').open, '다시 접기');
  click(toggle);
  el(journal).dispatchEvent(
    new w.DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: bundle([rest[0]]) }),
  );
  check(el('#detail-close').disabled && !bar.hidden, '파일 분석 중 진행 표시 및 중복 조작 방지');
  await until(idle, '제출 현황에서 PDF 추가');
  check(
    files().length === 2 &&
      q('#revision-status.success') &&
      !el('#step-2').hidden &&
      q('[data-filter=missing][aria-pressed=true]') &&
      !all('.roster tr:not([hidden])').some((b) => b.textContent.includes(mentor)),
    '보완 후 미제출 필터 유지 및 누락 인원 갱신',
  );
  check(
    el('details.revision-list').open && !q('.review-overview .danger,.review-item.is-missing'),
    '파일 보완 후 펼친 상태 유지 및 누락 안내 갱신',
  );
  const replace = async (file) => {
    const input = el(excel + ' input');
    input.files = bundle([file]).files;
    input.dispatchEvent(new w.Event('change', { bubbles: true }));
    await until(idle, '수정본 재검토');
  };
  await replace(rest[2]);
  check(
    q('#revision-status.error') && files().length === 2 && el(excel).textContent.includes('11월'),
    '타 월 파일 교체 거절 및 기존 파일 보호',
  );
  await replace(current);
  check(
    q('#revision-status.success') &&
      files().length === 2 &&
      el('#revision-status').textContent.includes('교체 완료'),
    '동일 파일명으로 교체 후 중복 없음',
  );
  click('#detail-close');
  click('#step-2 [data-filter=all]');
  click('#step-2 tbody .person');
  check(
    !q('#detail-body details[open]') && q('#detail-body>.revision-list:last-child'),
    '멘토 상세 창을 다시 열면 전부 접힌 상태로 시작',
  );
  click('#detail-close');
  click('#review-return');
  await until(
    () => !el('#review-overview').hidden && !d.documentElement.dataset.rosterMotion,
    '명단 닫기',
  );
  click('#back');
  await until(() => !el('#step-1').hidden, '작성일 검증 재업로드 준비');
  click('#clear-files');
  click('#clear-files-confirm');
  checkRemovedFileViews('수정본 교체 후 전체 삭제');
  const signature = async (day) => {
    const zip = new window.JSZip();
    zip.file(
      'Contents/section0.xml',
      '<sec><t>2026.11.05 (14:00~15:00)</t><t>2026.11.12 (14:00~15:00)</t>' +
        '<t>2026. 11 .  ' +
        day +
        ' . </t><t>담당자: 예시</t></sec>',
    );
    return new w.File([await zip.generateAsync({ type: 'uint8array' })], mentor + '(11월).hwpx', {
      lastModified: 123,
    });
  };
  const dropAgain = (items) =>
    el('#dropzone').dispatchEvent(
      new w.DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: bundle(items) }),
    );
  const invalidDate = await signature(31),
    validDate = await signature(30);
  dropAgain([invalidDate, current]);
  await until(idle, '날짜 오류 확인');
  check(
    all('.file-reading-detail').every((b) => b.textContent === '읽기 완료') &&
      invalidDate.size === validDate.size,
    '존재하지 않는 작성일도 읽기 완료로 표시',
  );
  click('#next');
  await until(() => !el('#step-2').hidden, '작성일 카드 진입');
  const dateCard = '#review-grid [data-type="작성일 오류"]';
  click(dateCard);
  await until(
    () => !el('#review-tasks').hidden && !d.documentElement.dataset.rosterMotion,
    '오류 상세 열기',
  );
  check(
    el('#review-tasks').textContent.includes('31') && !!q('.task-action[data-kind=journal]'),
    '작성일 상세와 한글 교체 대상',
  );
  el('.review-task').dispatchEvent(
    new w.DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: bundle([validDate]) }),
  );
  await until(idle, '카드에서 작성일 수정본 재검사');
  click('#review-return');
  await until(
    () => !el('#review-overview').hidden && !d.documentElement.dataset.rosterMotion,
    '카드 목록 복귀',
  );
  check(
    d.activeElement === el(dateCard) &&
      el(dateCard).textContent.includes('확인 완료') &&
      files().length === 2,
    '수정 완료 카드 위치와 파일 수 유지',
  );
  click('#undo-revision');
  check(el(dateCard).textContent.includes('1건'), '되돌리면 작성일 오류 건수 복원');
  click('#back');
  await until(() => !el('#step-1').hidden, '일지 파일로 복귀');
  dropAgain([validDate]);
  check(
    el('#replace-date-dialog').open && el('#replace-date-reason').textContent.includes('30일까지'),
    '같은 파일명 교체 전 실제 월말 안내',
  );
  click('#replace-date-dialog [value=keep]');
  await until(() => el('#upload-status').textContent.includes('취소'), '교체 취소');
  check(
    !el('#replace-date-reason').textContent &&
      files().length === 2 &&
      all('.file-reading-detail').every((b) => b.textContent === '읽기 완료'),
    '교체 취소 후 닫힌 팝업의 파일명 제거 및 읽기 상태 유지',
  );
  dropAgain([validDate]);
  click('#replace-date-dialog [value=replace]');
  await until(
    () => idle() && el('#upload-status').textContent.includes('교체 완료'),
    '같은 이름의 수정본 교체',
  );
  check(
    files().length === 2 && !el('#file-list').textContent.includes('작성일 오류'),
    '파일 수 유지 및 경고 해제',
  );
  click('#next');
  await until(() => !el('#step-2').hidden, '교체 후 제출 현황');
  check(
    !el('#step-2 .roster').textContent.includes('작성일 오류') &&
      el('#step-2 [data-filter=review]').textContent.includes('0'),
    '재검토 후 확인 필요 집계 갱신',
  );
  all('.roster .person')
    .find((b) => b.textContent.includes(mentor))
    .click();
  click(toggle);
  const originalPicker = el(journal + ' input');
  originalPicker.files = bundle([invalidDate]).files;
  originalPicker.dispatchEvent(new w.Event('change', { bubbles: true }));
  await until(idle, '작성일 오류가 있는 한글파일로 교체');
  check(
    el('.review-target').textContent === '한글 수정 필요' &&
      el('.revision-row').matches(journal + '[data-state=repair]') &&
      el(journal + ' .button-main').textContent === '한글 수정본 교체' &&
      q(excel + ' .revision-ok'),
    '오류가 있는 한글파일만 선두에 강조하고 엑셀은 일반 교체로 유지',
  );
  await inspectMentorReview();
  click('.review-item>summary');
  const targeted = el(journal + ' input');
  let opened;
  const capture = (e) => {
    if (e.target.type === 'file') {
      e.preventDefault();
      opened = e.target;
    }
  };
  d.addEventListener('click', capture, true);
  click('.review-item .review-actions button');
  d.removeEventListener('click', capture, true);
  check(
    opened === targeted && !el('.revision-list').open,
    '파일 관리가 닫혀 있어도 오류 아래에서 한글파일만 선택',
  );
  targeted.files = bundle([validDate]).files;
  targeted.dispatchEvent(new w.Event('change', { bubbles: true }));
  await until(idle, '오류에서 바로 교체 후 재검토');
  check(
    el('#revision-status').textContent.includes('작성일 오류 해결 완료') &&
      !q('.review-target,.revision-flag') &&
      !el('.revision-list').open &&
      files().length === 2,
    '경고 해제와 해결 피드백, 접힘 상태 유지',
  );
  click('#detail-close');
  const offsite = w.performance
    .getEntriesByType('resource')
    .filter(
      (r) =>
        !r.name.startsWith(location.origin + '/') &&
        !r.name.startsWith('blob:') &&
        !r.name.startsWith('data:'),
    );
  check(!offsite.length, '외부 리소스 요청 없음');
  check(
    localStorage.getItem(accountKey) === null && localStorage.getItem(sealedKey) === null,
    '실제 명단 저장소 변경 없음',
  );
  check(
    !layoutFailures.length,
    '페이지 및 제출 확인 팝업 크기·테마 검사 ' + layoutFailures.join('\n'),
  );
  check(errors.length === 0, '작업 중 처리되지 않은 예외 없음 ' + errors.join(', '));
}
if (!local) log('이 검사는 로컬 서버에서만 실행됩니다.');
start.disabled = !local;
start.addEventListener('click', async () => {
  start.disabled = true;
  passed = 0;
  report.textContent = '';
  try {
    await test();
    log('PASS · ' + passed + '건');
  } catch (error) {
    log('FAIL · ' + error.message);
  } finally {
    start.disabled = false;
  }
});
