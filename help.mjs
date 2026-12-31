const $ = (id) => document.getElementById(id);
const dialog = $('help-dialog'),
  panel = dialog.querySelector('.help-shell'),
  spot = $('help-demo');
const names = ['담당 멘토', '일지 파일', '일지 검토', '활동비 확인', '다운로드 및 복사'];
function visible(selector) {
  for (const node of document.querySelectorAll(selector))
    if (node.getClientRects().length && getComputedStyle(node).visibility !== 'hidden') return node;
}
function guide(stage) {
  const cards = [];
  function add(selector, title, body) {
    if (visible(selector)) cards.push({ selector, title, body });
  }
  if (stage === 0) {
    if ($('mentor-entry').hidden) {
      add(
        '#coordinator',
        '코디 이름을 입력하세요',
        '이름을 입력하면 바로 아래에 제출 연월이 나타납니다.',
      );
      add(
        '#setup-period',
        '제출 연월을 확인하세요',
        '표시된 달이 맞으면 확인을 누르세요. 다른 달은 날짜를 눌러 선택하세요. 아래에 멘토 이름 입력칸이 나타납니다.',
      );
      return cards;
    }
    add(
      '#coordinator',
      '코디 이름에 본인 이름을 입력하세요',
      '입력한 이름은 명단에 코디로 자동 등록되고, 제출 파일 이름에도 쓰입니다. 멘토 목록에 다시 넣지 마세요.',
    );
    add(
      '#roster-month',
      '일지에 적힌 연월과 맞춰주세요',
      '11월 활동을 12월에 정리한다면 11월을 선택하세요. 화면 상단의 연월은 3단계까지 바꿀 수 있습니다.',
    );
    if ($('roster-settings').hidden) {
      add(
        '#mentor-grid .mentor-card',
        '저장된 명단을 확인하세요',
        '코디 이름 옆에 ‘코디’가 표시됩니다. 담당자가 바뀌지 않았다면 명단을 다시 입력할 필요가 없습니다.',
      );
      add(
        '#edit-roster',
        '바뀐 사람이 있으면 명단을 수정하세요',
        '명단 수정을 누르면 코디 이름, 제출 연월, 멘토 목록을 바꿀 수 있습니다. 이름은 쉼표나 공백으로 구분해 추가하고, 제외할 사람은 휴지통으로 삭제한 뒤 수정 완료를 누르세요.',
      );
    } else {
      add(
        '#mentor-entry',
        '담당 멘토를 한 번에 추가하세요',
        '‘카페 열기’를 눌러 내가 쓴 지난달 글의 ‘담당 멘토’ 명단을 복사해 붙여넣으세요. 직접 입력할 때는 쉼표나 공백으로 구분하세요. 이름을 확인하고 추가 또는 Enter를 누르면 이 브라우저에 저장됩니다.',
      );
      add(
        '#mentor-count',
        '코디를 포함한 인원수를 확인하세요',
        '빠진 멘토는 추가하고, 잘못 넣은 이름은 옆의 휴지통으로 삭제하세요. 신규 멘토에게는 1365 등록 소속과 일지·실적의 소속이 같은지 확인해주세요.',
      );
    }
    add(
      '#next',
      '명단이 맞으면 일지 파일 넣기를 누르세요',
      '코디 이름과 담당 멘토가 모두 맞는지 확인하세요. 다음 단계에서 한글·PDF와 엑셀 파일을 함께 넣습니다.',
    );
  }
  if (stage === 1) {
    add(
      '#dropzone',
      '같은 달의 일지와 엑셀을 함께 넣으세요',
      '파일을 이 영역에 끌어놓거나 파일 선택을 누르세요. 멘토별로 한글 또는 PDF 한 개와 엑셀이 필요합니다. 코디는 엑셀만 있어도 됩니다.',
    );
    add(
      '#choose-files',
      '이월분은 월별로 나눠 넣으세요',
      '예를 들어 10월과 11월 활동은 엑셀도 두 파일로 나눕니다. 파일명은 ‘가멘토(10월).xlsx’처럼 이름과 월을 적어주세요.',
    );
    add(
      '#upload-files summary',
      '파일 목록을 펼쳐 확인하세요',
      '파일 수와 멘토를 확인하세요. 이름을 찾지 못한 파일은 멘토를 직접 선택하고, 읽기 실패 파일은 원본을 확인한 뒤 다시 넣으세요.',
    );
    add(
      '.file-assign',
      '멘토를 선택하세요',
      '멘토 선택 알림이 뜨면 ‘멘토 선택하러 가기’를 눌러 해당 파일의 멘토를 지정하세요.',
    );
    if (visible('#next'))
      add(
        '#next',
        '분석이 끝나면 일지 검토하기를 누르세요',
        '파일을 읽었다고 해서 내용까지 맞는 것은 아닙니다. 다음 단계에서 누락과 일지 간 차이를 확인하세요.',
      );
    else
      add(
        '#dropzone',
        '파일을 넣으면 일지 검토하기가 나타납니다',
        '분석이 끝나면 파일 목록을 펼쳐 멘토와 읽기 상태를 확인하세요. 문제가 없으면 하단의 일지 검토하기를 누르세요.',
      );
  }
  if (stage === 2) {
    add(
      '#month-switch',
      '미제출이 많으면 연월부터 확인하세요',
      '선택한 달이 파일의 활동 월과 다르면 미제출로 보일 수 있습니다. 상단에서 연월을 바로잡은 뒤 다시 확인하세요.',
    );
    add(
      '#review-people',
      '전체 제출 현황에서 명단을 확인하세요',
      '일반 멘토는 한글·PDF 중 하나와 엑셀을 모두 내야 합니다. 코디는 엑셀만으로 제출됩니다. 제출한 파일에도 오류가 있을 수 있습니다.',
    );
    add(
      '#review-grid .review-card',
      '확인할 항목을 하나씩 여세요',
      '숫자가 있는 타일을 누르면 해당 문제만 모아 볼 수 있습니다. 미제출은 빠진 파일을 추가하고, 오류는 표시된 파일과 날짜를 확인하세요.',
    );
    add(
      '#review-grid .review-card:not([data-tone=carry])',
      '수정한 파일을 바로 교체하세요',
      '항목을 열고 수정할 파일의 교체 버튼을 누르거나 해당 칸에 수정본을 하나씩 끌어놓으세요. 다시 검사한 결과를 확인하세요.',
    );
    add(
      '.review-task .task-action, .review-task',
      '해당 파일을 보완하세요',
      '파일 추가 또는 교체 버튼을 누르거나 해당 칸에 수정본 하나를 끌어놓으세요. 내용 확인이 표시되면 먼저 원본과 비교하세요.',
    );
    add(
      '#review-grid [data-tone="carry"]',
      '이월 활동은 따로 확인하세요',
      '이월 확인을 열고 이전 달의 활동이 이번 실적에 들어갈지 확인하세요. 필요한 파일이 빠졌다면 먼저 보완하세요.',
    );
    add(
      '#review-return',
      '다른 항목도 확인하세요',
      '일지 검토로 돌아가 남은 타일을 확인하세요. 수정본은 해당 파일 칸에 하나씩 끌어놓을 수 있습니다.',
    );
    add(
      '#correction-details',
      '엑셀 자동 수정 내역을 확인하세요',
      '이름을 펼쳐 변경 전후와 수정 기준을 확인하세요. 수정은 내려받을 통합 실적 엑셀에 반영되고 원본은 유지됩니다.',
    );
    add(
      '#next',
      '검토를 마치면 활동비 확인을 누르세요',
      '경고가 뜨면 세부사항 보기로 남은 문제를 확인하세요. 고칠 내용이 있으면 돌아가기, 확인을 마쳤으면 계속 진행을 누르세요.',
    );
  }
  if (stage === 3) {
    add(
      '#fee-rows tr, #totals',
      '인정 횟수와 활동비를 대조하세요',
      '회당 14,000원입니다. 월별 기본 한도는 멘토링 8회이며 코디는 코디활동 4회가 추가됩니다. 승인한 이월분은 활동한 달별로 계산해 합산합니다.',
    );
    add(
      '#fee-rows .fee-interactive',
      '확인할 멘토의 행을 누르세요',
      '날짜와 활동 내용을 확인하고 지급할 회차만 체크하세요. 체크를 해제하면 제외됩니다. 특별활동으로 기본 한도를 넘으면 금액을 다시 확인하세요.',
    );
    add(
      '#fee-file-guide',
      '필수 안내를 끝까지 읽으세요',
      '활동비 파일은 직접 작성합니다. 은행명과 계좌 정보, 지급 대상, 생년월일 표기 방법을 확인하세요.',
    );
    add(
      '#guide-shortcut',
      '동의한 뒤 다운로드 단계로 이동하세요',
      '필수 안내 확인하기를 누르고 안내 아래의 최종 재점검 문구에 체크하세요. ‘동의하고 다운로드 단계로 이동’을 누르면 5단계가 열립니다.',
    );
    add(
      '#next',
      '확인한 금액으로 제출 자료를 준비하세요',
      '필수 안내에 동의한 상태입니다. 인정 횟수와 금액이 맞으면 다운로드 및 복사를 누르세요.',
    );
  }
  if (stage === 4) {
    add(
      '#pdf-download',
      '이번 달 활동일지 PDF를 내려받으세요',
      '활동일지 PDF를 누르고 변환이 끝날 때까지 기다리세요. 저장된 묶음을 열어 사진과 페이지 구성을 확인하세요.',
    );
    add(
      '#prior-output h2',
      '이월 일지는 따로 받으세요',
      '이월 활동일지에서 해당 월을 선택하세요. 한 개는 PDF로, 여러 개는 압축 파일로 저장됩니다.',
    );
    add(
      '#excel-download',
      '통합 실적 엑셀을 내려받으세요',
      '자동 수정과 승인한 이월분이 반영됩니다. 코디 실적부터 멘토별 날짜와 시간을 최종 확인하세요.',
    );
    add(
      '#copy-fees',
      '금액을 활동비 파일에 붙여넣으세요',
      '금액 복사를 누르면 이름 없이 숫자만 세로로 복사됩니다. 미활동자와 종결자를 제외하고 명단 순서를 맞춘 뒤 첫 금액 칸에 붙여넣으세요.',
    );
    add(
      '#post-preview summary',
      '카페에 올릴 명단을 확인하세요',
      '미리보기에서 담당·활동·미활동 명단을 확인하세요. 선택한 달에 한 번만 활동한 사람이 있으면 ‘2회 미만 활동 멘토’ 명단도 표시됩니다.',
    );
    add(
      '#copy-cafe',
      '카페에 붙여넣고 특이사항을 작성하세요',
      '게시글 복사를 누른 뒤 카페 글쓰기 화면에 붙여넣으세요. 특이사항을 직접 적고 제출 파일을 첨부한 뒤 최종 확인하세요.',
    );
  }
  return cards;
}
let stage = 0,
  cards = [],
  card = 0,
  opener,
  touch,
  originalY = 0;
function place() {
  if (!dialog.open) return;
  const target = visible(cards[card].selector);
  const width = dialog.clientWidth,
    height = dialog.clientHeight;
  if (target && !target.closest('.topbar,.end'))
    target.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
  const rect = target?.getBoundingClientRect();
  const top = rect ? Math.max(6, rect.top - 5) : height / 2;
  const bottom = rect ? Math.min(height - 6, rect.bottom + 5) : top;
  const left = rect ? Math.max(6, rect.left - 5) : 0;
  const right = rect ? Math.min(width - 6, rect.right + 5) : width;
  spot.hidden = !rect;
  Object.assign(spot.style, {
    left: left + 'px',
    top: top + 'px',
    width: right - left + 'px',
    height: bottom - top + 'px',
  });
  const below = height - bottom >= top;
  const space = below ? height - bottom : top;
  panel.style.maxHeight = Math.min(height - 24, Math.max(154, space - 30)) + 'px';
  const x = (left + right - panel.offsetWidth) / 2;
  panel.style.left = Math.max(12, Math.min(width - panel.offsetWidth - 12, x)) + 'px';
  panel.style.top =
    Math.max(
      12,
      Math.min(
        height - panel.offsetHeight - 12,
        below ? bottom + 16 : top - panel.offsetHeight - 16,
      ),
    ) + 'px';
}
function render() {
  const item = cards[card];
  $('help-title').textContent = stage + 1 + '단계 · ' + names[stage] + ' 사용법';
  $('help-card-title').textContent = item.title;
  $('help-card-description').textContent = item.body;
  $('help-progress').textContent = card + 1 + ' / ' + cards.length;
  $('help-prev').disabled = card === 0;
  $('help-next').textContent = card === cards.length - 1 ? '사용법 닫기' : '다음 설명';
  const dots = $('help-dots');
  dots.replaceChildren();
  cards.forEach((c, i) => {
    const b = document.createElement('button');
    b.className = 'help-dot';
    b.setAttribute('aria-label', i + 1 + '번 설명: ' + c.title);
    if (i === card) b.setAttribute('aria-current', 'true');
    b.onclick = () => {
      move(i);
      dots.children[i].focus({ preventScroll: true });
    };
    dots.append(b);
  });
  $('help-card').scrollTop = 0;
  place();
}
function move(index) {
  if (index < 0 || index >= cards.length) return;
  card = index;
  render();
}
function close() {
  dialog.close();
}
for (const button of document.querySelectorAll('[data-help-step]'))
  button.addEventListener('click', () => {
    opener = button;
    stage = +button.dataset.helpStep;
    cards = guide(stage);
    card = 0;
    if (!cards.length) return;
    originalY = scrollY;
    dialog.showModal();
    render();
    $('help-card').focus({ preventScroll: true });
    window.addEventListener('resize', place);
  });
dialog.addEventListener('close', () => {
  window.removeEventListener('resize', place);
  if (!dialog.open && opener?.getClientRects().length) {
    opener.focus({ preventScroll: true });
    window.scrollTo({ top: originalY, behavior: 'instant' });
  }
});
$('help-close').onclick = close;
$('help-prev').onclick = () => move(card - 1);
$('help-next').onclick = () => (card === cards.length - 1 ? close() : move(card + 1));
$('help-dialog').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    e.preventDefault();
    move(card + (e.key === 'ArrowRight' ? 1 : -1));
  }
});
$('help-card').addEventListener(
  'touchstart',
  (e) => {
    const t = e.touches[0];
    touch = { x: t.clientX, y: t.clientY };
  },
  { passive: true },
);
$('help-card').addEventListener(
  'touchend',
  (e) => {
    if (!touch) return;
    const t = e.changedTouches[0],
      dx = t.clientX - touch.x,
      dy = t.clientY - touch.y;
    touch = null;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4) move(card + (dx < 0 ? 1 : -1));
  },
  { passive: true },
);
$('help-card').addEventListener('touchcancel', () => (touch = null), { passive: true });
