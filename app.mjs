import { $, node, icon, statusBadge, notice, copyPlainText } from './ui/dom.mjs';
import { prepareDetailDialog, reviewFold, reviewItem, showDetails } from './ui/details.mjs?v=2.8.3';
import { createRosterStore } from './ui/roster-storage.mjs';
import { installSupport } from './ui/support.mjs';
import { createPdfOcr } from './pdf-ocr.mjs?v=2.8.3';
import { journalText, xml, elements } from './journal-reader.mjs?v=2.8.3';
import {
  readUpload,
  OCR_REQUIRED,
  ocrCapacity,
  createUploadQueue,
  findCanonicalDuplicate,
  loadReaders,
  loadLibrary,
} from './upload-queue.mjs?v=06-11';
import './help.mjs?v=2.8.3';
import { buildPdfDownload } from './convert.mjs?v=06-11';
import {
  carryoverStatus,
  submissionRoster,
  mentorActivityCounts,
  cafePostText,
  carryoverCandidates,
  carryoverKey,
  journalMonth,
  journalDownloadFiles,
  isJournalContentProblem,
  fileReadingStatus,
  calendarIssue,
  participantNames,
  ALLOWED,
  ext,
  parseJournalText,
  readExcelJournal,
  createFileIdentifier,
  review,
  isConsolidatedExcel,
  preparePartialData,
  clipboardValues,
  needsQuotePrefix,
  xlsxBodyXML,
} from './core.mjs?v=2.8.3';
import * as AL from './components.mjs?v=2.8.3';
import {
  clearSubmission,
  renderSubmission,
  groupedDetails,
  revisionSlots,
  revisionPlan,
  revisionFeedback,
  revisionExtensions,
  checkRevisionType,
  reviseFiles,
} from './submission.mjs?v=2.8.3';
import './home.mjs?v=2.8.3';

const q = (selector) => document.querySelector(selector);
q('.topbar').innerHTML = AL.topbar('', 1);
for (const b of document.querySelectorAll('[data-help-step]')) {
  b.classList.add('outline', 'help-open');
  b.innerHTML = AL.icon('help') + '사용법';
}
for (const button of document.querySelectorAll('#home-theme-toggle,#theme-toggle')) {
  button.innerHTML = AL.icon('sun', 'sun') + AL.icon('moon', 'moon');
}

q('#affiliation-title').insertAdjacentHTML('afterbegin', AL.icon('info'));
const touchLayout = matchMedia('(max-width: 899px)');
function adaptLabels() {
  const drop = document.getElementById('dropzone');
  if (drop.getAttribute('aria-busy') !== 'true')
    drop.querySelector('h2').textContent = touchLayout.matches
      ? '일지 파일을 선택하세요'
      : '파일을 끌어다 놓으세요';
}
adaptLabels();
touchLayout.addEventListener('change', adaptLabels);

const freshMonth = () => {
  const d = new Date();
  d.setDate(d.getDate() + 7);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
const rosterStore = createRosterStore();
let { state: initialSaveState, coordinator: savedCoordinator, mentors } = await rosterStore.load();
// Keep the owner alongside each approval so replacing one person's
// evidence does not silently approve the new file or reset everyone else.
const feeOverrides = new Map(),
  confirmedCarryovers = new Map();
let guideConfirmed = false,
  calculateOutput = null,
  rosterCache = null;
let report = null,
  resetReportFilter = null,
  lastRevision = null;
function forgetRevision() {
  lastRevision = null;
  $('quick-status').textContent = '';
  $('quick-feedback').hidden = true;
  $('undo-revision').hidden = true;
}
function invalidateReport() {
  forgetRevision();
  report = null;
  resetReportFilter = null;
  invalidateOutput();
}
function invalidateSubmission(changedOwners, changedMonths) {
  for (const decisions of [feeOverrides, confirmedCarryovers]) {
    if (!changedOwners) decisions.clear();
    else
      for (const [key, owner] of decisions) {
        if (!changedOwners.has(owner)) continue;
        if (decisions === confirmedCarryovers && changedMonths && !changedMonths.has(key)) continue;
        decisions.delete(key);
      }
  }
  rosterCache = null;
  invalidateReport();
}
function invalidateFile(f) {
  const owners = isConsolidatedExcel(f) ? f.records.map((r) => r.person) : [f.info.person];
  invalidateSubmission(new Set(owners));
}
function invalidateOutput() {
  calculateOutput = null;
  pendingWarnings = [];
  resetResults();
}
const completedActions = new Set();
function outputTile(button, symbol, title, description, action) {
  button.type = 'button';
  button.className = 'output-tile';
  button.dataset.action = action;
  const download = action === '다운로드';
  const top = node('span', undefined, 'tile-symbols');
  top.append(
    symbol === 'amount' ? node('span', '₩', 'amount-icon') : icon(symbol),
    icon(download ? 'download' : 'copy'),
  );
  button.replaceChildren(
    top,
    node('strong', title),
    node('small', description),
    node('span', action, 'tile-action'),
  );
  return button;
}
outputTile($('pdf-download'), 'folder-archive', '활동일지 PDF', '', '다운로드');
outputTile(
  $('excel-download'),
  'file-spreadsheet',
  '통합 실적 엑셀',
  '승인한 이월 포함 · XLSX',
  '다운로드',
);
outputTile($('copy-fees'), 'amount', '활동비', '금액만 세로로 복사', '금액 복사');
outputTile($('copy-cafe'), 'file-text', '카페 게시글', '멘토 명단과 특이사항', '게시글 복사');
function clearOutputFeedback() {
  for (const item of document.querySelectorAll('.output-feedback p:not(.error)'))
    item.textContent = '';
}
function updateProgress() {
  let total = 0,
    finished = 0;
  for (const b of document.querySelectorAll('#step-4 .output-tile')) {
    const done = completedActions.has(b.dataset.outputKey || b.id);
    const absent = b.id === 'pdf-download' && b.dataset.absent === 'true';
    if (!absent) {
      total++;
      if (done) finished++;
    }
    b.classList.toggle('is-done', done);
    if (b.hasAttribute('aria-busy')) continue;
    const action = b.querySelector('.tile-action');
    const download = b.dataset.action === '다운로드';
    const blocked = !busy && b.disabled && guideConfirmed;
    action.textContent = absent
      ? '해당 월 일지 없음'
      : blocked
        ? '자료 확인 필요'
        : done
          ? download
            ? '다운로드 요청 완료'
            : '복사 완료'
          : b.dataset.action;
    if (done) action.prepend(icon('check'));
    b.title = done ? (download ? '다시 다운로드' : '다시 복사') : '';
  }
  $('prep-progress').max = total || 1;
  $('prep-progress').value = finished;
  $('prep-count').textContent = finished + ' / ' + total + ' 완료';
  $('prepared').hidden = !!outputError || !total || finished !== total;
}
function resetResults() {
  if (completedActions.size) {
    completedActions.clear();
    updateProgress();
  }
  guideConfirmed = false;
  output = null;
  outputError = '';
  // Avoid rebuilding hidden buttons for each file in a batch.
  if ($('download-status').textContent) notice('download-status', '');
  if ($('pdf-status').textContent) notice('pdf-status', '');
  resetCopyButtons();
}
let feeReviewPerson = '',
  files = [],
  step = -1,
  busy = false,
  output = null,
  outputError = '',
  pendingWarnings = [];
$('coordinator').value = savedCoordinator;
const monthInput = $('month'),
  monthSwitch = $('month-switch'),
  rosterMonth = $('roster-month');
let appliedMonth;
function setDefaultMonth() {
  appliedMonth = freshMonth();
  monthInput.value = appliedMonth;
}
setDefaultMonth();
const participants = () => participantNames(mentors, $('coordinator').value);
const saveInfo = $('save-info-trigger'),
  saveTip = $('save-tip');
const saveDescription = saveTip.textContent;
const saveLabels = {
  idle: '자동 저장 대기',
  saving: '저장 중',
  saved: '자동 저장 완료',
  failed: '자동 저장 실패',
  unavailable: '저장 정보 확인 필요',
};
function showSaveState(state) {
  const status = $('saved-settings');
  if (status.dataset.state === state) return;
  status.dataset.state = state;
  status.innerHTML = AL.icon(
    state === 'saved' ? 'check' : state === 'idle' || state === 'saving' ? 'info' : 'alert-circle',
  );
  status.append(node('span', saveLabels[state]));
  const warning =
    state === 'failed'
      ? '변경 사항을 저장하지 못했습니다. 브라우저의 저장 권한과 여유 공간을 확인해주세요. '
      : state === 'unavailable'
        ? '저장된 명단을 확인할 수 없어 자동 저장을 중지했습니다. 브라우저의 사이트 데이터 설정을 확인해주세요. '
        : '';
  saveTip.textContent = warning + saveDescription;
}
let saveRevision = 0;
async function persist() {
  if (initialSaveState === 'unavailable') return;
  const revision = ++saveRevision;
  showSaveState('saving');
  try {
    await rosterStore.save({ mentors, coordinator: $('coordinator').value });
    if (revision === saveRevision) showSaveState('saved');
  } catch {
    if (revision === saveRevision) showSaveState('failed');
  }
}
let saveTipPinned = false;
function closeSaveTip() {
  saveTipPinned = false;
  saveTip.hidden = true;
}
saveInfo.onfocus = () => {
  saveTip.hidden = false;
};
saveInfo.parentElement.addEventListener('pointerenter', () => {
  // On narrow screens the edit button can move under the pointer when the form opens.
  if (matchMedia('(min-width: 721px) and (hover: hover)').matches) saveTip.hidden = false;
});
saveInfo.parentElement.addEventListener('pointerleave', () => {
  if (!saveTipPinned && document.activeElement !== saveInfo) closeSaveTip();
});
document.addEventListener('pointerdown', (e) => {
  if (!saveTip.hidden && !saveInfo.parentElement.contains(e.target)) closeSaveTip();
});
saveInfo.onclick = () => {
  saveTipPinned = !saveTipPinned;
  saveTip.hidden = !saveTipPinned;
};
saveInfo.onblur = closeSaveTip;
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !saveTip.hidden) closeSaveTip();
});

$('guide-shortcut').onclick = () => $('fee-file-guide').click();
function syncDownloadGate() {
  syncCopyButtons();
  $('guide-shortcut').hidden = step !== 3 || guideConfirmed;
  $('guide-shortcut').disabled = busy;
  $('next').hidden =
    (step === 0 && pendingRoster()) ||
    step === 4 ||
    (step === 1 && !files.length) ||
    (step === 3 && !guideConfirmed);
  $('next').classList.toggle('primary', step !== 1 || !!files.length);
  $('choose-files').classList.toggle('secondary-upload', !!files.length);
  $('next').disabled = busy || !participants().length || (step === 3 && !guideConfirmed);
  $('pdf-download').disabled =
    busy ||
    !guideConfirmed ||
    (step === 4 &&
      !currentRoster().eligible.some(
        (f) => f.info.kind === 'journal' && journalMonth(f, $('month').value) === $('month').value,
      ));
  if (step === 4 && !busy) $('pdf-download').dataset.absent = String($('pdf-download').disabled);
  $('excel-download').disabled =
    busy || !guideConfirmed || !!output?.blocked?.length || !output?.rows?.length;
  for (const button of document.querySelectorAll('#carryover-downloads button'))
    button.disabled = busy || !guideConfirmed;
  if (step === 4 && !busy) updateProgress();
  $('fee-file-guide').classList.toggle('guide-confirmed', guideConfirmed);
  $('fee-guide-action').textContent = guideConfirmed ? '안내 다시 보기' : '필수 안내 열기';
  $('guide-gate-status').textContent = guideConfirmed
    ? '확인 완료 · 제출 전 모든 파일을 직접 점검해주세요.'
    : '안내를 읽고 동의하면 다음 단계로 넘어갈 수 있어요.';
}
function setBusy(value) {
  busy = value;
  syncMonthSwitch();
  document.body.classList.toggle('busy', value);
  const uploading = value && uploadQueue.running;
  $('back').disabled = value;
  $('edit-roster').disabled = value;
  $('step-2').inert = value;
  $('workspace-home').disabled = value;
  $('choose-files').disabled = value && !uploading;
  syncClearFiles();
  $('dropzone').setAttribute('aria-busy', String(uploading));
  $('dropzone').setAttribute('aria-disabled', String(value && !uploading));
  $('correction-details').disabled = value || !report?.corrections.length;
  for (const control of document.querySelectorAll(
    '#coordinator,#clear-coordinator,#month,#mentor-input,.file-row button,.file-row select',
  ))
    control.disabled = value;
  syncMentorButton();
  for (const button of $('steps').querySelectorAll('button'))
    button.disabled = value || +button.dataset.step > step;
  syncDownloadGate();
}
const mentorInput = $('mentor-input');
const entryHint = $('entry-hint').textContent;
let editingRoster = !(
  $('coordinator').value.trim() &&
  mentors.length &&
  initialSaveState === 'saved'
);
let firstRoster = !mentors.length;
let monthChosen = false;
const period = $('roster-period');
const pendingRoster = () => firstRoster && (!monthChosen || !$('coordinator').value.trim());
function confirmRosterMonth() {
  if (!firstRoster || monthChosen || !$('coordinator').value.trim()) return;
  monthChosen = true;
  renderMentors();
  mentorInput.focus();
}
$('accept-roster-month').onclick = confirmRosterMonth;
function showRosterMode() {
  const canFinish = !!$('coordinator').value.trim();
  const editing = editingRoster || !canFinish;
  const pending = pendingRoster();
  const periodHost = editing ? $('setup-period') : q('.roster-top');
  if (period.parentElement !== periodHost) periodHost.prepend(period);
  const title = $('roster-title');
  if (!editing) title.textContent = '담당 멘토가 맞나요?';
  else if (pending)
    title.textContent = canFinish ? '제출 연월을 확인해주세요' : '코디 이름을 입력해주세요';
  else title.textContent = firstRoster ? '담당 멘토를 등록해주세요' : '담당 멘토를 수정해주세요';
  monthSwitch.hidden = firstRoster && !canFinish;
  $('setup-period').hidden = !editing || (firstRoster && !canFinish);
  $('accept-roster-month').hidden = !firstRoster || monthChosen;
  $('mentor-entry').hidden = pending;
  q('.mentor-section').hidden = pending;
  q('.affiliation-guide').hidden = pending;
  if (step === 0) $('next').hidden = pending;
  $('step-0').classList.toggle('editing', editing);
  for (const id of ['roster-settings', 'mentor-form', 'entry-hint']) $(id).hidden = !editing;
  $('edit-roster').hidden = editing && !canFinish;
  $('edit-roster').querySelector('span').textContent = editing ? '수정 완료' : '명단 수정';
  $('edit-roster').setAttribute('aria-expanded', String(editing));
  if (!editing && ['failed', 'unavailable'].includes($('saved-settings').dataset.state))
    notice('mentor-error', saveTip.textContent);
}
$('edit-roster').onclick = () => {
  if (editingRoster && mentorNames().length) {
    notice('mentor-error', '입력한 이름을 추가하거나 입력란을 비워주세요.');
    mentorInput.focus();
    return;
  }
  firstRoster = false;
  editingRoster = !editingRoster;
  notice('mentor-error', '');
  showRosterMode();
  if (editingRoster) mentorInput.focus();
  else closeSaveTip();
};

const mentorNames = () => mentorInput.value.split(/[,，\s]+/).filter(Boolean);
function syncMentorButton() {
  const draft = mentorNames().length > 0;
  $('add-mentor').disabled = busy || !draft;
  $('entry-hint').textContent = draft
    ? '아직 등록 전이에요. Enter 또는 추가를 눌러주세요.'
    : entryHint;
}
function renderMentors() {
  showRosterMode();
  const grid = $('mentor-grid'),
    own = $('coordinator').value.trim();
  const people = participants().sort((a, b) =>
    a === own ? -1 : b === own ? 1 : a.localeCompare(b, 'ko'),
  );
  grid.replaceChildren();
  if (!people.length) grid.append(node('p', '이름을 입력해 담당 멘토를 추가하세요.', 'empty'));
  for (const name of people) {
    const card = node('div', undefined, 'mentor-card');
    card.append(node('span', name, 'mentor-name'));
    if (name === own) {
      card.classList.add('is-coordinator');
      card.append(node('small', '코디', 'coordinator-badge'));
    } else {
      const remove = node('button', undefined, 'remove');
      remove.append(icon('trash-2'));
      remove.type = 'button';
      remove.setAttribute('aria-label', name + ' 멘토 삭제');
      remove.onclick = () => {
        const position = [...grid.querySelectorAll('button')].indexOf(remove);
        mentors = mentors.filter((n) => n !== name);
        persist();
        invalidateSubmission(new Set([name]));
        renderMentors();
        const buttons = grid.querySelectorAll('button');
        (buttons[position] || buttons[buttons.length - 1] || mentorInput).focus({
          preventScroll: true,
        });
      };
      card.append(remove);
    }
    grid.append(card);
  }
  const count = people.length - (own ? 1 : 0);
  $('mentor-count').closest('.section-heading').hidden = !people.length;
  $('mentor-count').replaceChildren(
    '멘토 ' + count + '명 · ' + (own ? '코디 포함 ' : ''),
    node('strong', '총 ' + people.length + '명'),
  );
  $('clear-coordinator').hidden = !$('coordinator').value;
  $('next').disabled = !people.length || busy;
  syncMentorButton();
}
let composingName = false;
mentorInput.addEventListener('compositionstart', () => {
  composingName = true;
});
mentorInput.addEventListener('compositionend', () => {
  composingName = false;
  syncMentorButton();
});
mentorInput.onkeydown = (e) => {
  // On IME confirmation some browsers report 229 after compositionend.
  if (e.key === 'Enter' && (composingName || e.isComposing || e.keyCode === 229))
    e.preventDefault();
};
// Read the assigned list before the single-line field strips line breaks.
mentorInput.addEventListener('paste', (event) => {
  const text = event.clipboardData?.getData('text/plain')?.trim();
  if (!text) return;
  const heading = /^담당\s*멘토\s*\(\s*\d+\s*명\s*\)\s*/;
  if (!heading.test(text) && !/^[^,\s，]+\s*\(코디\)/.test(text)) return;
  const list = text
    .replace(heading, '')
    .split(/(?:미)?활동\s*멘토\s*\(\s*\d+\s*명\s*\)|특이사항/, 1)[0];
  const names = list
    .replace(/^[^,\s，]+\s*\(코디\)/, '')
    .split(/[,，\s]+/)
    .filter(Boolean)
    .join(', ');
  event.preventDefault();
  if (!names) {
    notice('mentor-error', '코디를 제외한 멘토 이름이 없어요.');
    return;
  }
  const { value, selectionStart, selectionEnd, maxLength } = mentorInput;
  const before = /[^,，\s]$/.test(value.slice(0, selectionStart)) ? ', ' : '';
  const after = /^[^,，\s]/.test(value.slice(selectionEnd)) ? ', ' : '';
  const inserted = before + names + after;
  if (value.length - (selectionEnd - selectionStart) + inserted.length > maxLength) {
    notice('mentor-error', '명단이 길어요. 이름을 나눠서 붙여넣어 주세요.');
    return;
  }
  mentorInput.setRangeText(inserted, selectionStart, selectionEnd, 'end');
  mentorInput.dispatchEvent(new Event('input', { bubbles: true }));
});
mentorInput.oninput = () => {
  syncMentorButton();
  if ($('mentor-error').textContent) notice('mentor-error', '');
};
$('mentor-form').onsubmit = (e) => {
  e.preventDefault();
  if (busy || composingName) return;
  const names = mentorNames();
  if (!names.length) return;
  const known = new Set(participants()),
    duplicates = names.filter((n) => known.has(n));
  const additions = new Set(names.filter((n) => !known.has(n)));
  if (additions.size) {
    mentors.push(...additions);
    persist();
    invalidateSubmission(additions);
    renderMentors();
  }
  mentorInput.value = '';
  syncMentorButton();
  notice(
    'mentor-error',
    duplicates.length ? '이미 등록된 이름: ' + [...new Set(duplicates)].join(', ') : '',
  );
  mentorInput.focus();
};
$('clear-coordinator').onclick = () => {
  if (busy) return;
  $('coordinator').value = '';
  $('coordinator').dispatchEvent(new Event('input', { bubbles: true }));
  $('coordinator').focus();
};
$('coordinator').addEventListener('input', () => {
  persist();
  invalidateSubmission();
  // Editing the coordinator normally changes only the first label. Rebuild
  // when the owner appears in the mentor list, as that changes the card count.
  const label = q('#mentor-grid .is-coordinator .mentor-name');
  const name = $('coordinator').value.trim();
  if (label && name && !mentors.some((n) => n.trim() === name || n.trim() === label.textContent)) {
    label.textContent = name;
  } else renderMentors();
});
let fileRoster = participants(),
  identify = createFileIdentifier(fileRoster);
function syncFileRoster() {
  const people = participants();
  if (people.length === fileRoster.length && people.every((p, i) => p === fileRoster[i])) return;
  fileRoster = people;
  identify = createFileIdentifier(people);
  const reassigned = new Set();
  for (const f of files) {
    const previous = f.info.person;
    f.info = identify(
      f.file.name,
      (f.records || []).map((r) => r.date),
      f.override || '',
    );
    if (isConsolidatedExcel(f)) f.info.canonical = f.file.name;
    else if (previous !== f.info.person) {
      // A roster edit can also make a previously unique filename ambiguous.
      if (previous) reassigned.add(previous);
      if (f.info.person) reassigned.add(f.info.person);
    }
  }
  if (reassigned.size) invalidateSubmission(reassigned);
  if (files.length) renderFiles();
}
let fileRenderTimer,
  renderedCount = 0,
  renderedJournals = 0;
function scheduleFileRender() {
  if (fileRenderTimer !== undefined) return;
  fileRenderTimer = setTimeout(() => {
    fileRenderTimer = undefined;
    renderFiles(true);
  }, 50);
}
// Rebuild all rows only for a changed roster or reset. Uploads append in
// batches, and edits to one file leave the other rows and details in place.
function renderFiles(appendOnly = false) {
  clearTimeout(fileRenderTimer);
  fileRenderTimer = undefined;
  if (!appendOnly) {
    renderedCount = 0;
    renderedJournals = 0;
  }
  const list = $('file-list'),
    fragment = document.createDocumentFragment();
  if (!files.length) {
    const empty = node('div', undefined, 'empty');
    empty.append(
      icon('file-text'),
      node('strong', '선택한 파일이 없습니다'),
      node('p', '위에서 파일을 선택하거나 끌어다 놓으세요.'),
    );
    fragment.append(empty);
  }
  for (const f of files.slice(renderedCount)) {
    if (f.info.kind === 'journal') renderedJournals++;
    fragment.append(fileRow(f));
  }
  if (busy)
    for (const control of fragment.querySelectorAll('button,select')) control.disabled = true;
  if (!renderedCount) list.replaceChildren(fragment);
  else list.append(fragment);
  syncFileCounts();
}
function syncFileCounts() {
  renderedCount = files.length;
  syncClearFiles();
  const panel = $('upload-files');
  panel.hidden = !renderedCount;
  if (step === 1) $('next').hidden = !renderedCount;
  if (!renderedCount) panel.open = false;
  $('file-count').textContent =
    '총 ' +
    renderedCount +
    '개 · 한글·PDF ' +
    renderedJournals +
    '개 · 엑셀 ' +
    (renderedCount - renderedJournals) +
    '개';
  if (busy) return;
  const checks = $('file-list').querySelectorAll('.status-badge.warning').length;
  const unassigned = $('file-list').querySelectorAll('.file-assign').length;
  if (checks || unassigned) panel.open = true;
  $('step-1').classList.toggle('has-files', !!renderedCount);
  $('upload-title').textContent = renderedCount
    ? '파일 ' + renderedCount + '개를 받았어요'
    : '일지를 넣어주세요';
  const pending = [
    unassigned && '멘토 선택 ' + unassigned + '개',
    checks && '읽기 실패 ' + checks + '개',
  ].filter(Boolean);
  $('upload-lead').textContent = !renderedCount
    ? '한글, PDF, 엑셀 파일을 한 번에 넣으면 멘토별로 분류해요.'
    : pending.length
      ? pending.join(' · ') + ' — 파일 목록을 확인해주세요.'
      : '다음 단계에서 빠진 파일과 일지 내용을 확인해요.';
  $('choose-files').textContent = renderedCount ? '파일 더 넣기' : '파일 선택';
  $('choose-files').classList.toggle('secondary-upload', !!renderedCount);
  if (step === 1) {
    $('next').classList.toggle('primary', !!renderedCount);
    $('next').replaceChildren('일지 검토하기', icon('arrow-left'));
    $('next').lastChild.classList.add('forward');
  }
}
const fileDialogFields = {
  'draft-dialog': ['draft-names'],
  'mentor-alert': ['mentor-alert-files', 'mentor-alert-desc'],
  'replace-date-dialog': ['replace-date-reason'],
  'detail-dialog': ['detail-title', 'detail-body', 'revision-status'],
  'fee-review-dialog': [
    'fee-review-title',
    'fee-review-rows',
    'fee-month-summary',
    'fee-review-total',
  ],
};
function clearFileDialog(id) {
  // A queued close event can arrive after the dialog has already reopened.
  if ($(id).open) return;
  for (const field of fileDialogFields[id]) $(field).replaceChildren();
  if (id === 'fee-review-dialog') feeReviewPerson = '';
}
function clearRemovedFileViews() {
  uploadStats = emptyUploadStats();
  for (const id of Object.keys(fileDialogFields)) clearFileDialog(id);
  clearSubmission();
  for (const id of [
    'failure-name',
    'failure-reason',
    'fee-rows',
    'fee-priority',
    'fee-status',
    'fee-missing-names',
    'month-exclusions',
    'totals',
    'carryover-downloads',
    'excluded-carryovers',
    'post',
  ])
    $(id).replaceChildren();
  $('cafe-preview').value = '';
  $('guide-read-check').checked = false;
  syncDownloadGate();
}
function removeUpload(f, row) {
  invalidateFile(f);
  files = files.filter((item) => item !== f);
  row.remove();
  if (f.info.kind === 'journal') renderedJournals--;
  if (files.length) syncFileCounts();
  else renderFiles();
  clearRemovedFileViews();
}
function ownerSelect(f, row) {
  const select = node('select', undefined, 'file-assign');
  select.setAttribute('aria-label', f.file.name + ' 담당 멘토');
  for (const person of ['', ...fileRoster]) {
    const option = node('option', person || '멘토 선택');
    option.value = person;
    select.append(option);
  }
  select.onchange = () => {
    f.override = select.value;
    f.info = identify(
      f.file.name,
      f.records.map((r) => r.date),
      f.override,
    );
    if (findCanonicalDuplicate(files, f.info, f)) {
      removeUpload(f, row);
      notice(
        'upload-status',
        f.file.name + ' → ' + f.info.canonical + ': 기존 파일과 중복되어 추가하지 않았습니다.',
      );
    } else {
      invalidateFile(f);
      row.replaceWith(fileRow(f));
      syncFileCounts();
    }
  };
  return select;
}
function fileRow(f) {
  const row = node('div', undefined, 'file-row');
  row.setAttribute('role', 'listitem');
  const fileIcon = node('span', undefined, 'file-icon');
  fileIcon.append(icon(f.info.kind === 'excel' ? 'file-spreadsheet' : 'file-text'));
  const meta = node('div', undefined, 'file-meta');
  const renamed = f.info.canonical !== f.file.name;
  const count = f.error ? '' : f.records.length + '건';
  const tag = [count, f.ocrUsed && '자동 문자 인식', renamed && '이름 정리됨']
    .filter(Boolean)
    .join(' · ');
  meta.append(node('span', f.info.canonical, 'file-name'), node('span', tag, 'file-tag'));
  if (renamed || /\s/.test(f.file.name)) {
    const original = node('details', undefined, 'file-original');
    original.append(node('summary', '원본 파일명'), node('p', f.file.name.replace(/\s/g, '_')));
    meta.append(original);
  }
  const owner = node('div', undefined, 'file-owner');
  if (isConsolidatedExcel(f))
    owner.textContent = '통합 실적 · ' + new Set(f.records.map((r) => r.person)).size + '명';
  else if (!f.info.person) owner.append(ownerSelect(f, row));
  else owner.textContent = f.info.person;
  owner.prepend(node('span', '멘토', 'owner-label'));
  const reading = fileReadingStatus(f),
    detail = node('div', undefined, 'file-reading-detail');
  const failure = reading.issues[0],
    badge = statusBadge(reading.label, !!failure);
  if (failure) {
    badge.type = 'button';
    badge.setAttribute('aria-haspopup', 'dialog');
    badge.setAttribute('aria-label', f.file.name + ' 읽기 실패 · 원인 및 문의 방법 보기');
    badge.append(icon('chevron-right'));
    badge.onclick = () => openSupport(true, failure);
  }
  detail.append(badge);
  const remove = node('button', undefined, 'remove');
  remove.append(icon('trash-2'));
  remove.setAttribute('aria-label', f.file.name + ' 파일 빼기');
  remove.onclick = () => {
    removeUpload(f, row);
    notice(
      'upload-status',
      '목록에서 파일 1개를 뺐습니다. 남은 파일은 ' + files.length + '개입니다.',
    );
  };
  row.append(
    fileIcon,
    meta,
    owner,
    node('span', f.info.extension.toUpperCase(), 'file-type'),
    detail,
    remove,
  );
  return row;
}

function syncClearFiles() {
  $('clear-files').disabled = busy || !files.length;
}
const clearDialog = $('clear-files-dialog');
$('clear-files').onclick = () => {
  if (busy || !files.length || step !== 1) return;
  $('clear-files-count').textContent = files.length;
  clearDialog.showModal();
};
$('clear-files-cancel').onclick = () => clearDialog.close();
$('clear-files-confirm').onclick = () => {
  if (!clearDialog.open || busy || step !== 1 || !files.length) return;
  const count = files.length;
  clearDialog.close();
  files = [];
  invalidateSubmission();
  renderFiles();
  clearRemovedFileViews();
  notice('upload-status', '목록에서 파일 ' + count + '개를 모두 삭제했습니다.');
  $('choose-files').focus();
};

function emptyUploadStats() {
  return { added: 0, duplicates: 0, normalizedDuplicates: [], rejected: [], errors: [] };
}
let uploadStats = emptyUploadStats();
let progressTimer;
const progressBar = $('upload-progress');
function startProgress(label) {
  clearTimeout(progressTimer);
  progressBar.classList.remove('complete');
  progressBar.setAttribute('aria-label', label);
  progressBar.removeAttribute('aria-valuenow');
  progressBar.hidden = false;
}
function finishProgress(label) {
  clearTimeout(progressTimer);
  progressBar.hidden = !label;
  if (!label) return;
  progressBar.classList.add('complete');
  progressBar.setAttribute('aria-label', label);
  progressBar.setAttribute('aria-valuenow', '100');
  progressTimer = setTimeout(() => {
    progressBar.hidden = true;
    progressBar.classList.remove('complete');
  }, 600);
}
const engines = [],
  reservations = new Map();
function releaseEngine(slot) {
  const engine = engines[slot];
  delete engines[slot];
  if (engine) void engine.terminate().catch(() => {});
}
// Keep progress rows keyed by the upload itself. Page updates should
// change one status, not replace every waiting filename in the live list.
const ocrRows = new Map();
function renderUploadState({ current, pending, total, completed, active, waiting }) {
  const list = $('ocr-jobs');
  const jobs = new Map(active.map((job) => [job.file, job.status]));
  for (const file of waiting) jobs.set(file, '인식 대기');
  const empty = jobs.size === 0;
  if (list.hidden !== empty) list.hidden = empty;
  for (const [file, row] of ocrRows) {
    if (jobs.has(file)) continue;
    row.remove();
    ocrRows.delete(file);
  }
  let next = list.firstChild;
  for (const [file, status] of jobs) {
    let row = ocrRows.get(file);
    if (!row) {
      row = node('li');
      row.append(node('span', file.name.replace(/\s/g, '_')), node('strong', status));
      ocrRows.set(file, row);
    } else if (row.lastChild.textContent !== status) row.lastChild.textContent = status;
    if (row !== next) list.insertBefore(row, next);
    next = row.nextSibling;
  }
  const text =
    completed +
    '/' +
    total +
    '개 처리 완료' +
    (current ? ' · ' + current.name + ' 분석 중' : '') +
    (pending ? ' · 대기 ' + pending + '개' : '') +
    (active.length ? ' · 이미지 PDF 인식 중 ' + active.length + '개' : '');
  if ($('upload-status').textContent !== text) notice('upload-status', text);
}
async function processUpload(file, slot = null, reportProgress) {
  const extension = ext(file.name),
    excel = extension === 'xls' || extension === 'xlsx';
  const duplicate = (info) => {
    if (
      !findCanonicalDuplicate(files, info) &&
      !findCanonicalDuplicate([...reservations.values()], info, reservations.get(file))
    )
      return false;
    uploadStats.duplicates++;
    uploadStats.normalizedDuplicates.push(file.name + ' → ' + info.canonical);
    return true;
  };
  // Consolidated workbook ownership and unnamed months require the actual data.
  if (!excel && duplicate(identify(file.name))) return;
  const f = await analyzeUpload(file, slot, reportProgress);
  if (f === OCR_REQUIRED) return OCR_REQUIRED;
  if (duplicate(f.info)) return;
  invalidateFile(f);
  files.push(f);
  uploadStats.added++;
  scheduleFileRender();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

// Both upload routes use the same reader, source snapshot and OCR pipeline.
async function analyzeUpload(file, slot, reportProgress) {
  const extension = ext(file.name),
    excel = extension === 'xls' || extension === 'xlsx';
  const f = {
    file: reservations.get(file)?.source ?? file,
    records: [],
    text: '',
    error: '',
    override: '',
  };
  try {
    const [{ source, bytes }] = await Promise.all([
      readUpload(f.file, !excel && !reservations.has(file)),
      loadReaders(extension),
    ]);
    f.file = source;
    if (excel) Object.assign(f, readExcelJournal(bytes, globalThis.XLSX, { allowRepair: true }));
    else {
      f.text = await journalText(f.file, bytes, f, undefined, {
        transfer: true,
        deferOcr: slot === null,
        acquireOcr: async () => {
          const progress = (page, count) =>
            reportProgress('문자 인식 ' + page + '/' + count + '쪽');
          if (!engines[slot]) engines[slot] = await createPdfOcr(progress);
          else engines[slot].setProgress(progress);
          return engines[slot];
        },
      });
      try {
        f.records = parseJournalText(f.ocrActivityText?.trim() || f.text);
      } catch (error) {
        if (!f.ocrUsed || isJournalContentProblem(error.problem)) throw error;
        const day = error.message.match(/\d{4}년 \d{1,2}월 \d{1,2}일/)?.[0];
        throw Error(
          '이미지 PDF에서 ' +
            (day ? day + ' ' : '') +
            '활동 날짜와 시간을 정확히 인식하지 못했습니다. 원본의 시간 칸을 확인하고, 표기가 맞으면 한글 원본이나 텍스트가 있는 PDF로 다시 넣어주세요.',
          { cause: error },
        );
      }
      delete f.ocrActivityText;
    }
  } catch (error) {
    if (error === OCR_REQUIRED) {
      reservations.set(file, { info: identify(file.name), source: f.file });
      return OCR_REQUIRED;
    }
    if (slot !== null) releaseEngine(slot);
    f.error = error.message || String(error);
    f.problem = error.problem || null;
  }
  f.info = identify(
    file.name,
    f.records.map((r) => r.date),
  );
  if (isConsolidatedExcel(f)) f.info.canonical = f.file.name;
  return f;
}
function alertMissingMentors() {
  if (step !== 1 || busy) return;
  const pending = Array.from($('file-list').querySelectorAll('.file-assign'));
  if (!pending.length) return;
  $('mentor-alert-desc').textContent =
    '파일 ' +
    pending.length +
    '개에서 멘토를 찾지 못했습니다. 파일 목록의 ‘멘토’ 열에서 각 파일을 제출한 멘토를 선택해주세요.';
  $('mentor-alert-files').replaceChildren(
    ...pending.map((select) =>
      node('li', select.closest('.file-row').querySelector('.file-name').textContent),
    ),
  );
  $('mentor-alert').showModal();
}
$('mentor-alert-go').onclick = () => {
  $('mentor-alert').close();
  $('upload-files').open = true;
  const first = $('file-list').querySelector('.file-assign');
  first?.focus({ preventScroll: true });
  first?.scrollIntoView({ block: 'center' });
};
const uploadQueue = createUploadQueue({
  exists: (file) =>
    files.some(
      (f) =>
        f.file.name === file.name &&
        f.file.size === file.size &&
        f.file.lastModified === file.lastModified,
    ),
  onStart: () => {
    setBusy(true);
    $('dropzone').querySelector('h2').textContent =
      '파일을 업로드하고 있습니다. 잠시만 기다려주세요.';
    startProgress('파일 읽기 및 분석 중');
  },
  onState: renderUploadState,
  slots: ocrCapacity(navigator),
  process: processUpload,
  processOcr: async (file, slot, notify) => {
    try {
      await processUpload(file, slot, notify);
    } finally {
      reservations.delete(file);
    }
  },
  onError: (error, file) => uploadStats.errors.push(`${file.name}: ${error.message || error}`),
  onIdle: () => {
    engines.forEach((_, slot) => releaseEngine(slot));
    ocrRows.clear();
    $('ocr-jobs').hidden = true;
    $('ocr-jobs').replaceChildren();
    finishProgress('파일 분석 완료');
    setBusy(false);
    adaptLabels();
    renderFiles(true);
    alertMissingMentors();
    showUploadResult(uploadStats);
  },
});
function showUploadResult({ added, duplicates, normalizedDuplicates, rejected, errors }) {
  const messages = [
    added && added < files.length ? '파일 ' + added + '개를 추가했어요.' : '',
    rejected.length ? '지원하지 않는 파일 · ' + rejected.join(', ') : '',
    ...errors,
  ].filter(Boolean);
  notice('upload-status', messages.join('\n'), !!(rejected.length || errors.length));
  if (!duplicates) return;
  const status = $('upload-status');
  status.classList.add('warning');
  const summary = '중복 파일 ' + duplicates + '개를 제외했어요';
  if (!normalizedDuplicates.length) {
    status.append(node('p', summary + '. 수정본은 일지 검토에서 교체해주세요.'));
    return;
  }
  const details = node('details');
  details.append(
    node('summary', summary),
    node('p', '이름 정리 후 중복된 파일이에요. 수정본은 일지 검토에서 교체해주세요.'),
  );
  for (const name of normalizedDuplicates) details.append(node('p', name));
  status.append(details);
}
// A single re-upload can be a correction, even when name, size and
// modification time are identical. Never replace an original without consent.
function offerDateRevision(file) {
  const original =
    findCanonicalDuplicate(files, identify(file.name)) ||
    files.find((f) => f.file.name === file.name && f.info.person);
  if (!original || isConsolidatedExcel(original)) return false;
  const issue = calendarIssue(original);
  if (!issue) return false;
  const slot = revisionSlots(files, original.info.person, $('month').value).find(
    (s) => s.original === original,
  );
  if (!slot) return false;
  const dialog = $('replace-date-dialog');
  const name = original.file.name.replace(/\s/g, '_');
  const nextName = file.name.replace(/\s/g, '_');
  $('replace-date-reason').replaceChildren(
    node('strong', name + ' · ' + issue.field + ' 오류'),
    node('br'),
    issue.reason,
    node('br'),
    '교체 후 다시 검사할 파일 · ' + nextName,
  );
  dialog.returnValue = '';
  dialog.addEventListener(
    'close',
    () => {
      if (step !== 1) return;
      if (dialog.returnValue === 'replace') void uploadRevision(slot, [file]);
      else notice('upload-status', '교체를 취소했습니다. 기존 파일을 유지합니다.');
    },
    { once: true },
  );
  dialog.showModal();
  return true;
}
function addFiles(selected) {
  if (busy && !uploadQueue.running) {
    notice('upload-status', '현재 작업이 끝난 뒤 파일을 추가해주세요.', true);
    return;
  }
  if (!uploadQueue.running) uploadStats = emptyUploadStats();
  const allowed = [];
  for (const file of selected) {
    if (ALLOWED.includes(ext(file.name))) allowed.push(file);
    else uploadStats.rejected.push(file.name);
  }
  if (
    !busy &&
    step === 1 &&
    selected.length === 1 &&
    allowed.length &&
    offerDateRevision(allowed[0])
  )
    return;
  const result = uploadQueue.enqueue(allowed);
  uploadStats.duplicates += result.duplicates;
  if (!uploadQueue.running)
    notice(
      'upload-status',
      uploadStats.rejected.length
        ? '지원하지 않는 파일: ' + uploadStats.rejected.join(', ')
        : result.duplicates
          ? '이미 추가된 파일 ' +
            result.duplicates +
            '개는 제외했습니다. 수정본은 일지 검토에서 교체해주세요.'
          : '추가할 파일이 없습니다.',
      !!uploadStats.rejected.length,
    );
}
function chooseFiles() {
  if (busy && !uploadQueue.running) return;
  $('files').click();
}
$('choose-files').onclick = (e) => {
  e.stopPropagation();
  chooseFiles();
};
$('files').onchange = (e) => {
  addFiles([...e.target.files]);
  e.target.value = '';
};
$('dropzone').onclick = chooseFiles;
$('dropzone').onkeydown = (e) => {
  if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
    e.preventDefault();
    chooseFiles();
  }
};
for (const event of ['dragenter', 'dragover'])
  $('dropzone').addEventListener(event, (e) => {
    e.preventDefault();
    $('dropzone').classList.add('dragging');
  });
for (const event of ['dragleave', 'drop'])
  $('dropzone').addEventListener(event, (e) => {
    e.preventDefault();
    $('dropzone').classList.remove('dragging');
    if (event === 'drop') addFiles([...e.dataTransfer.files]);
  });
// Dropping outside the target must not navigate away and discard the session.
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => e.preventDefault());

const submissionIssues = (items) =>
  items.filter((i) => !['활동비 확인 필요', '활동비 한도 초과'].includes(i.category));
$('detail-close').onclick = () => {
  const guide = !$('guide-acknowledgement').hidden;
  if (guide && !guideConfirmed && step === 3 && $('guide-read-check').checked) {
    $('detail-dialog').close();
    guideConfirmed = true;
    syncDownloadGate();
    go(4);
    return;
  }
  $('detail-dialog').close();
  if (guide && touchLayout.matches) $(guideConfirmed ? 'next' : 'guide-shortcut').focus();
  else if (guide) $('fee-file-guide').focus();
};
$('review-back').onclick = () => $('warning-dialog').close();
$('review-details').onclick = () => showDetails(pendingWarnings);
$('review-continue').onclick = () => {
  $('warning-dialog').close();
  go(3);
};
// A checked replacement from step 2 already has a report, but no matching
// table yet. Reuse the two independently across ordinary back/next visits.
const reviewState = { view: '', order: [] };
// Keep history entries synchronous. Only animate the transition between tiles and detail views.
let rosterTransition;
function clearRosterMotion() {
  rosterTransition = null;
  const root = document.documentElement;
  delete root.dataset.rosterMotion;
  root.style.removeProperty('--roster-left');
  root.style.removeProperty('--roster-right');
}
function switchReviewView(from, to, update) {
  const opening = !from && Boolean(to);
  const closing = Boolean(from) && !to;
  if (
    !(opening || closing) ||
    !document.startViewTransition ||
    matchMedia('(prefers-reduced-motion: reduce)').matches ||
    q('dialog[open]')
  ) {
    update();
    return;
  }

  const root = document.documentElement;
  root.dataset.rosterMotion = opening ? 'open' : 'close';
  const measureTiles = () => {
    const left = $('review-people').getBoundingClientRect();
    const right = q('#review-overview .review-choice').getBoundingClientRect();
    root.style.setProperty('--roster-left', -(left.right + 12) + 'px');
    root.style.setProperty('--roster-right', innerWidth - right.left + 12 + 'px');
  };
  if (opening) measureTiles();
  const transition = document.startViewTransition(() => {
    if (rosterTransition !== transition) return;
    update();
    if (closing) measureTiles();
  });
  rosterTransition = transition;
  transition.finished.finally(() => {
    if (rosterTransition !== transition) return;
    clearRosterMotion();
  });
}
function navigateReview(view) {
  if (step !== 2 || busy || historyMoving) return;
  if (!view && history.state?.activityLog?.review && historySteps[historyPosition - 1] === 2) {
    historyMoving = true;
    history.back();
    return;
  }
  if (view) {
    const entry = history.state;
    history.replaceState(
      {
        ...entry,
        activityLog: {
          ...entry.activityLog,
          returnTile: view,
          reviewScroll: q('.app main').scrollTop,
        },
      },
      '',
    );
    historySteps = historySteps.slice(0, historyPosition + 1);
    historySteps.push(2);
    const state = historyState(++historyPosition, 2);
    state.activityLog.review = view;
    history.pushState(state, '');
  }
  switchReviewView(reviewState.view, view, () => {
    reviewState.view = view;
    resetReportFilter();
    q('.app main').scrollTop = 0;
    $('review-title').focus({ preventScroll: true });
  });
}
function renderReport(keepFilter = false) {
  if (!keepFilter && !resetReportFilter) reviewState.order = [];

  syncFileRoster();
  if (resetReportFilter) {
    if (!keepFilter) resetReportFilter();
    return;
  }
  report ??= review(
    files,
    participants(),
    $('month').value,
    confirmedCarryovers,
    $('coordinator').value.trim(),
  );
  drawReport(keepFilter);
}
function drawReport(keepFilter) {
  resetReportFilter = renderSubmission(report, {
    keepFilter,
    files,
    reviewState,
    navigate: navigateReview,
    quickUpload: (slot, selected) => uploadRevision(slot, selected, true),
    coordinator: $('coordinator').value.trim(),
    target: $('month').value,
    confirmed: confirmedCarryovers,
    openCarryovers: showCarryovers,
    openFiles: showSubmissionFiles,
  });
}
function showSubmissionFiles(person, issues, title, options, carry = null) {
  const body = prepareDetailDialog(person || title, true);
  const notes = [...groupedDetails(issues, $('month').value, false, true).values()].flat();
  const target = $('month').value,
    coordinator = $('coordinator').value.trim();
  const slots = revisionSlots(files, person, target, issues, options);
  const { rows, links } = revisionPlan(slots, issues, target, coordinator);
  const pickers = new Map();
  const controls = revisionControls(person, rows, pickers);
  const missing = notes.filter((note) => note.category === '미제출');
  const findings = notes.filter((note) => note.category !== '미제출');
  const overview = node('div', undefined, 'review-overview');
  const heading = node('h3', options?.focused ? '선택한 확인 사항' : '일지 검토');
  heading.id = 'review-heading';
  overview.append(heading);
  // Count distinct displayed findings. An earlier month has its own choice,
  // even when several months share a single disclosure.
  for (const [label, n, cls] of [
    ['미제출', missing.length, 'danger'],
    ['확인 필요', findings.length, 'warning'],
    ['이월', carry?.count, 'carry-count'],
  ]) {
    if (n) overview.append(node('span', label + ' ' + n + '건', cls));
  }
  const group = node('div', undefined, 'review-group');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-labelledby', heading.id);
  for (const note of [...missing, ...findings])
    group.append(reviewItem(note, links.get(note.issue), pickers));
  if (carry) group.append(carry.panel);
  if (!group.childElementCount) {
    const clear = node('p', undefined, 'review-clear');
    clear.append(icon('check'), '확인할 사항이 없습니다.');
    group.append(clear);
  }
  body.append(overview, group);
  if (controls) {
    controls.open = !!options?.expandFiles;
    body.append(controls);
  }
  if (!$('detail-dialog').open) $('detail-dialog').showModal();
  body.scrollTop = 0;
}
function revisionControls(person, rows, pickers) {
  if (!rows.length) return;
  const sharedOnly = rows.every((row) => row.slot.shared);
  const months = [...new Set(rows.map(({ slot }) => slot.month.replace('-', '년 ') + '월'))];
  const panel = reviewFold(
    sharedOnly ? '통합 실적 교체 안내' : '파일 추가·교체',
    'revision-list',
    sharedOnly ? 'file-spreadsheet' : 'upload',
    months.join(' · '),
  );
  if (!sharedOnly) {
    const hint = person
      ? '파일을 선택하거나 해당 칸에 하나씩 끌어다 놓으세요.'
      : '파일명에 멘토 이름을 넣고 수정본을 선택하세요.';
    panel.append(node('p', hint, 'caption'));
  }
  for (const item of rows) {
    const { slot, type, state } = item;
    const { kind, month, original, shared } = slot;
    const row = node('div', undefined, 'revision-row');
    row.dataset.kind = kind;
    row.dataset.month = month;
    row.dataset.state = state;
    const meta = node('div');
    const label =
      month.replace('-', '년 ') +
      '월' +
      (month < $('month').value ? ' 이월' : '') +
      ' · ' +
      (kind === 'excel' ? '엑셀일지' : type);
    const optional = state === 'optional';
    const fileName = original?.file.name.replace(/\s/g, '_');
    const title = node('strong', label);
    if (state === 'repair' || state === 'compare') {
      const flag = node('span', undefined, 'revision-flag');
      flag.append(icon('alert-circle'), state === 'repair' ? '수정 필요' : '비교 대상');
      title.append(flag);
    } else if (state === 'normal' && month === $('month').value && !shared) {
      const clear = node('span', undefined, 'revision-ok');
      clear.append(icon('check'), '이상 없음');
      title.append(clear);
    }
    meta.append(
      title,
      node(
        'span',
        fileName || (optional ? '선택 제출' : '미제출'),
        original || optional ? 'caption' : 'caption danger',
      ),
    );
    row.append(icon(kind === 'excel' ? 'file-spreadsheet' : 'file-text'), meta);
    panel.append(row);
    if (shared) {
      meta.append(node('span', '통합 실적은 일지 파일 단계에서 교체해주세요.', 'caption'));
      continue;
    }
    const action = state === 'repair' ? type + ' 수정본 교체' : original ? '교체' : '파일 추가';
    const button = node(
      'button',
      action,
      'button-sm ' +
        (state === 'repair' || state === 'missing' ? 'button-main' : 'button-secondary'),
    );
    button.type = 'button';
    button.setAttribute(
      'aria-label',
      [person, label, fileName, button.textContent].filter(Boolean).join(' · '),
    );
    const picker = node('input');
    picker.type = 'file';
    picker.hidden = true;
    pickers.set(item, picker);
    picker.accept = revisionExtensions(kind)
      .map((x) => '.' + x)
      .join(',');
    button.onclick = () => picker.click();
    picker.onchange = () => {
      const selected = [...picker.files];
      picker.value = '';
      if (selected.length) void uploadRevision(slot, selected);
    };
    row.ondragover = (e) => {
      e.preventDefault();
      if (!busy) row.classList.add('dragging');
    };
    row.ondragleave = (e) => {
      if (!row.contains(e.relatedTarget)) row.classList.remove('dragging');
    };
    row.ondrop = (e) => {
      e.preventDefault();
      row.classList.remove('dragging');
      void uploadRevision(slot, [...e.dataTransfer.files]);
    };
    row.append(button, picker);
  }
  return panel;
}
function revisionNotice(text, state) {
  const status = $('revision-status');
  status.className = state;
  status.hidden = false;
  status.replaceChildren();
  if (state === 'success') status.append(icon('check'));
  status.append(node('span', text));
}
$('detail-dialog').addEventListener('cancel', (e) => {
  if (busy) e.preventDefault();
});
function quickNotice(text, state) {
  const feedback = $('quick-feedback');
  feedback.hidden = false;
  notice('quick-status', text, state === 'error');
  $('undo-revision').hidden = !lastRevision || busy || state === 'error';
  feedback.scrollIntoView({ block: 'nearest' });
}
// Keep only the last direct change, and only while this review is current.
// Changing the month, roster, files or carryover choices discards it.
$('undo-revision').onclick = () => {
  if (busy || step !== 2 || !lastRevision) return;
  const previous = lastRevision;
  files = previous.files;
  invalidateSubmission();
  for (const [key, owner] of previous.fees) feeOverrides.set(key, owner);
  for (const [key, owner] of previous.carryovers) confirmedCarryovers.set(key, owner);
  renderFiles();
  renderReport(true);
  notice('upload-status', '마지막 파일 변경을 되돌렸어요.');
  quickNotice('마지막 파일 변경을 되돌렸어요.', 'success');
  $('quick-status').focus({ preventScroll: true });
};
async function uploadRevision(slot, selected, quick = false) {
  const body = $('detail-body'),
    dialog = $('detail-dialog');
  const fromList = step === 1;
  if (busy) return;
  if (quick ? step !== 2 || dialog.open : !fromList && (step !== 2 || !dialog.open)) return;
  const notify = (text, state) =>
    quick
      ? quickNotice(text, state)
      : fromList
        ? notice('upload-status', text, state === 'error')
        : revisionNotice(text, state);
  const message = slot.original
    ? '기존 파일은 그대로 유지했습니다.'
    : '파일을 추가하지 않았습니다.';
  const [file] = selected,
    target = $('month').value,
    coordinator = $('coordinator').value.trim();
  const carryOpen = body.querySelector('.carry-review')?.open;
  const filesOpen = body.querySelector('.revision-list')?.open;
  const previous = report?.issues || [];
  const pending = new Map(
    [...body.querySelectorAll('.carryover-choice input')].map((input) => [
      input.dataset.month,
      input.checked,
    ]),
  );
  let change, checkedReport, changedMonths, candidate;
  setBusy(true);
  body.inert = true;
  $('detail-close').disabled = true;
  startProgress('제출 파일 분석 중');
  const progress = (text) => notify(file.name.replace(/\s/g, '_') + ' · ' + text, 'reading');
  try {
    if (selected.length !== 1) throw Error('해당 칸에 파일 한 개만 넣어주세요.');
    checkRevisionType(slot, file.name);
    progress('파일 분석 중');
    candidate = await analyzeUpload(file, 0, progress);
    change = reviseFiles(files, slot, candidate, target, identify);
    const confirmed = new Map(confirmedCarryovers);
    changedMonths = new Set();
    for (const month of [slot.month, change.month]) {
      const key = carryoverKey(change.person, month);
      changedMonths.add(key);
      confirmed.delete(key);
      pending.delete(month);
    }
    checkedReport = review(change.updated, participants(), target, confirmed, coordinator);
  } catch (error) {
    notify((error.message || '파일을 확인할 수 없습니다.') + ' ' + message, 'error');
    return;
  } finally {
    releaseEngine(0);
    finishProgress(checkedReport ? '제출 파일 분석 완료' : '');
    body.inert = false;
    $('detail-close').disabled = false;
    setBusy(false);
    if (quick && !checkedReport) lastRevision = null;
  }
  const { updated, person, month } = change;
  const undo = quick
    ? { files, fees: new Map(feeOverrides), carryovers: new Map(confirmedCarryovers) }
    : null;
  const replacedIndex = slot.original ? files.indexOf(slot.original) : -1;
  files = updated;
  invalidateSubmission(new Set([person]), changedMonths);
  report = checkedReport;
  // A replacement always has the same kind and position as the old file.
  if (replacedIndex >= 0) {
    $('file-list').children[replacedIndex].replaceWith(fileRow(files[replacedIndex]));
    syncFileCounts();
  } else renderFiles(true);
  syncDownloadGate();
  const result =
    person +
    ' · ' +
    month.replace('-', '년 ') +
    '월 ' +
    (slot.kind === 'excel' ? '엑셀일지' : '한글·PDF') +
    (slot.original ? ' 교체 완료' : ' 추가 완료');
  const feedback = revisionFeedback(report.issues, person, candidate, slot.original, previous);
  notice(
    'upload-status',
    result + ' · ' + feedback.text + ' · 총 ' + files.length + '개',
    feedback.error,
  );
  if (fromList) return;
  drawReport(true);
  if (quick) {
    lastRevision = undo;
    quickNotice(result + ' · ' + feedback.text, feedback.error ? 'error' : 'success');
    $('quick-status').focus({ preventScroll: true });
    return;
  }
  if (report.carryovers.some((c) => c.person === person))
    showCarryovers(person, pending, carryOpen);
  else
    showSubmissionFiles(
      person,
      report.issues.filter((i) => i.person === person),
      person + ' · 제출 확인',
    );
  // Keep the user's open section available for consecutive uploads in this dialog.
  const panel = body.querySelector('.revision-list');
  if (panel) panel.open = !!filesOpen;
  revisionNotice(
    (feedback.resolved || result) + ' · ' + feedback.text,
    feedback.error ? 'error' : 'success',
  );
  body.focus({ preventScroll: true });
}
function showCarryovers(person, pending = new Map(), expanded = false) {
  const candidates = report.carryovers.filter((c) => c.person === person);
  const issues = report.issues.filter(
    (i) => i.person === person && i.category !== '이월 제출 확인 필요',
  );
  const carry = reviewFold('이월 제출 확인', 'carry-review', 'calendar');
  const title = carry.querySelector('.review-copy');
  carry.open = expanded;
  carry.append(
    node(
      'p',
      '실제 이월 제출 자료인지 확인하고 선택해주세요. 선택한 이월 실적은 이번 달 실적과 한 엑셀 파일에 저장합니다. 활동비는 월별 한도를 적용한 뒤 합산합니다.',
      'muted',
    ),
  );
  const choices = [];
  for (const item of candidates) {
    const label = node('label', undefined, 'carryover-choice'),
      check = node('input');
    const { blocked, reason } = carryoverStatus(item, $('coordinator').value.trim());
    const month = item.month.replace('-', '년 ') + '월';
    const applied = confirmedCarryovers.has(item.key);
    check.type = 'checkbox';
    check.dataset.month = item.month;
    check.checked = !blocked && (pending.get(item.month) ?? applied);
    check.setAttribute('aria-label', item.person + ' ' + item.month + ' 이월 제출 확인');
    const state = node('span', undefined, 'review-context');
    title.append(state);
    const updateState = () => {
      const changed = check.checked !== applied;
      const status = blocked
        ? '파일 보완 필요'
        : changed
          ? '선택 변경 · 반영 전'
          : applied
            ? '반영됨'
            : '확인 필요';
      state.textContent = month + ' · ' + status;
      state.classList.toggle('applied', !blocked && applied && !changed);
      carry.classList.toggle('is-applied', !title.querySelector('.review-context:not(.applied)'));
    };
    check.onchange = updateState;
    updateState();
    const info = node('span', undefined, 'carryover-info');
    info.append(
      node('strong', month, 'carryover-month'),
      node(
        'small',
        '한글·PDF ' + item.journals.length + '개 · 엑셀 활동 ' + item.excelCount + '회',
      ),
    );
    if (blocked) {
      const hint = node('small', '선택 불가 · 이유 보기', 'carryover-reason');
      hint.id = 'carryover-reason-' + choices.length;
      hint.setAttribute('role', 'status');
      info.append(hint);
      check.setAttribute('aria-disabled', 'true');
      check.setAttribute('aria-describedby', hint.id);
      check.onclick = (event) => {
        event.preventDefault();
        hint.textContent =
          item.person +
          ' · ' +
          Number(item.month.slice(5)) +
          '월 이월 불가 — ' +
          reason +
          '. 아래 ‘파일 추가·교체’를 펼쳐 해당 월 자료를 보완한 뒤 다시 선택해주세요.';
        hint.scrollIntoView({ block: 'nearest' });
      };
    }
    label.append(check, info);
    carry.append(label);
    choices.push({ check, item, blocked });
  }
  const apply = node('button', '선택한 이월 자료 반영', 'primary');
  apply.onclick = () => {
    let changed = false;
    for (const { check, item, blocked } of choices) {
      const selected = !blocked && check.checked;
      if (selected === confirmedCarryovers.has(item.key)) continue;
      changed = true;
      if (selected) confirmedCarryovers.set(item.key, item.person);
      else confirmedCarryovers.delete(item.key);
    }
    $('detail-dialog').close();
    if (changed) {
      invalidateReport();
      renderReport(true);
      const applied = choices.filter(({ item }) => confirmedCarryovers.has(item.key)).length;
      quickNotice(
        person + ' · ' + (applied ? '이월 ' + applied + '건 반영 완료' : '이월 반영 취소 완료'),
        'success',
      );
    }
  };
  carry.append(apply);
  showSubmissionFiles(person, issues, person, undefined, {
    panel: carry,
    count: candidates.length,
  });
}
function showCorrections(items) {
  showDetails(
    items.map((i) => ({ person: i.person, file: i.file, category: '자동 수정', correction: i })),
    '자동 수정 내역 · 엑셀일지',
  );
}
$('correction-details').onclick = () => showCorrections(report?.corrections ?? []);
function currentRoster() {
  return (rosterCache ??= submissionRoster(files, $('month').value, $('coordinator').value.trim()));
}
function incompleteNotice(excluded) {
  return excluded.length
    ? '필수 파일 미제출로 이번 달 실적·활동비·PDF에서 제외된 인원 · ' + excluded.join(', ')
    : '';
}
function prepareOutput() {
  if (output) return;
  try {
    const { eligible, excluded } = currentRoster();
    const incomplete = incompleteNotice(excluded);
    if (!eligible.length && incomplete) {
      outputError = incomplete;
      return;
    }
    calculateOutput ??= preparePartialData(
      eligible,
      participants(),
      $('coordinator').value.trim(),
      $('month').value,
      confirmedCarryovers,
    );
    output = calculateOutput(feeOverrides);
    outputError = output.blocked.length
      ? `일부 인원의 활동비를 산출하지 못했습니다. 정상 자료의 금액은 아래에 표시됩니다. 오류 수정 전에는 통합 실적 다운로드와 금액 복사를 사용할 수 없습니다.\n${output.blocked.map((b) => `${b.person}: ${b.text}`).join('\n')}`
      : incomplete;
  } catch (error) {
    output = null;
    outputError = error.message;
  }
}
function feeRow(fee) {
  const over = fee.limits.length > 0,
    review = over || fee.excluded.length > 0,
    manual = fee.confirmations.length > 0;
  const tr = node('tr', undefined, review ? 'needs-review' : manual ? 'reviewed-fee' : '');
  const name = node('td');
  if (manual || over || fee.months.length > 1) {
    tr.classList.add('fee-interactive');
    tr.onclick = () => showFeeReview(fee.person);
    name.append(node('button', fee.person, 'name-button'));
  } else name.textContent = fee.person;
  const amount = node('td', fee.amount.toLocaleString('ko-KR') + '원', 'amount');
  if (fee.months.length > 1) {
    tr.classList.add('multi-month');
    for (const month of fee.months) {
      const prior = month.month < $('month').value ? ' 이월' : '';
      const special = month.special.accepted ? ' · 특별활동 ' + month.special.accepted + '회' : '';
      amount.append(
        node(
          'small',
          month.month + prior + special + ' · ' + month.amount.toLocaleString('ko-KR') + '원',
          'fee-month-amount',
        ),
      );
    }
  }
  const label = over
    ? '한도 초과 · 확인 필요'
    : review
      ? '확인 필요'
      : fee.confirmations.some((item) => item.defaultChecked)
        ? '코디활동 선택'
        : manual
          ? '인정 완료'
          : '—';
  const count = fee.months.reduce(
    (total, m) =>
      total + m.mentoring.accepted + m.coordinator.accepted + (m.special?.accepted || 0),
    0,
  );
  tr.append(name, node('td', count + '회', 'fee-count'), amount, node('td', label, 'fee-state'));
  return tr;
}
$('fee-missing-open').onclick = () => {
  $('fee-missing-open').focus({ preventScroll: true });
  $('fee-missing').showModal();
  $('fee-missing-names').scrollTop = 0;
};
function renderMissingFees(fees, blocked) {
  const { index } = currentRoster(),
    month = $('month').value;
  // Keep approved carryovers and unresolved calculations out of deletion advice.
  const retained = new Set([...fees, ...blocked].map((row) => row.person));
  for (const group of index.values()) {
    if (group.complete && confirmedCarryovers.has(carryoverKey(group.person, group.month)))
      retained.add(group.person);
  }
  const missing = participants().filter(
    (person) => !retained.has(person) && !index.get(carryoverKey(person, month))?.complete,
  );
  const coordinator = $('coordinator').value.trim();
  $('fee-missing-open').hidden = !missing.length;
  $('fee-missing-count').textContent = missing.length + '명';
  $('fee-missing-names').replaceChildren(
    ...missing.map((name) => {
      const item = node('li');
      item.append(node('span', name));
      if (name === coordinator) item.append(node('small', '코디'));
      return item;
    }),
  );
}
function renderFees() {
  const fees = output?.fees ?? [],
    blocked = output?.blocked ?? [];
  const excluded =
    report?.issues
      .filter((i) => i.monthMismatch?.excel)
      .reduce((n, i) => n + i.monthMismatch.count, 0) || 0;
  $('month-exclusions').hidden = !excluded;
  $('month-exclusions').textContent = excluded
    ? '파일명과 활동 월이 다른 엑셀 ' +
      excluded +
      '행은 실적과 활동비에서 제외했습니다. 월별로 분리한 파일을 다시 넣어주세요.'
    : '';
  const reviewPeople = new Map(blocked.map((item) => [item.person, null]));
  for (const fee of fees)
    if (reviewPeople.has(fee.person) || fee.excluded.length || fee.limits.length)
      reviewPeople.set(fee.person, fee);
  $('totals').textContent = '회당 14,000원 · ' + fees.length + '명 산출';
  renderMissingFees(fees, blocked);
  const rows = $('fee-rows');
  rows.closest('.fee-panel').hidden = !fees.length && !blocked.length;
  const priority = $('fee-priority');
  priority.hidden = !reviewPeople.size;
  priority.replaceChildren(node('strong', '확인 필요 ' + reviewPeople.size + '명'));
  for (const [person, fee] of reviewPeople) {
    if (!fee) {
      priority.append(node('span', person + ' · 산출 보류'));
      continue;
    }
    const button = node('button', person + ' · ' + (fee.limits.length ? '한도 확인' : '제외 회차'));
    button.append(icon('chevron-right'));
    button.onclick = () => showFeeReview(person);
    priority.append(button);
  }
  rows.replaceChildren(...fees.map(feeRow));
  for (const item of blocked) {
    const tr = node('tr', undefined, 'needs-review fee-blocked');
    const detail = node('td', undefined, 'fee-state');
    detail.colSpan = 3;
    detail.append(node('strong', '산출 보류'), ' · ' + item.text);
    tr.append(node('td', item.person), detail);
    rows.append(tr);
  }
  const corrections = output?.corrections?.length,
    pending = output?.pendingCarryovers?.length;
  const message =
    corrections && !output.rows.length
      ? '빈 활동 행을 삭제한 후 남은 실적이 없습니다.'
      : corrections
        ? '엑셀 자동 수정 ' + corrections + '건을 통합 실적에 반영해요.'
        : pending
          ? '이월 제출 미확인 ' +
            pending +
            '건은 이번 실적·활동비·PDF에서 제외됩니다. 일지 검토에서 확인해주세요.'
          : '';
  const feeError = outputError === incompleteNotice(currentRoster().excluded) ? '' : outputError;
  notice('fee-status', feeError || message, !!feeError);
  syncDownloadGate();
}
function showFeeReview(person) {
  feeReviewPerson = person;
  const fee = output?.fees.find((f) => f.person === person);
  if (!fee) return;
  updateFeeMonthSummary(person);
  $('fee-review-title').textContent = `${person} 활동비 확인`;
  const body = $('fee-review-rows');
  body.closest('.fee-review-table').hidden = !fee.confirmations.length;
  body.replaceChildren();
  for (const item of fee.confirmations) {
    const row = node('tr', undefined, item.approved ? 'fee-approved' : '');
    const values = [
      `${+item.date.slice(5, 7)}월 ${+item.date.slice(8, 10)}일`,
      `${item.start}~${item.end}`,
      item.activity,
    ];
    values.forEach((value, i) => {
      const cell = node('td', value);
      cell.dataset.label = ['날짜', '시간', '활동내용'][i];
      row.append(cell);
    });
    const cell = node('td'),
      label = node('label', undefined, 'fee-choice'),
      check = node('input');
    check.type = 'checkbox';
    check.checked = item.approved;
    check.setAttribute(
      'aria-label',
      `${item.date} ${item.start}~${item.end} ${item.activity} 활동비 인정`,
    );
    cell.dataset.label = '활동비 인정';
    const status = node('span', item.approved ? '인정' : '미포함');
    label.append(check, status);
    cell.append(label);
    row.append(cell);
    check.onchange = () => {
      resetResults();
      if (check.checked !== item.defaultChecked) feeOverrides.set(item.key, person);
      else feeOverrides.delete(item.key);
      row.classList.toggle('fee-approved', check.checked);
      status.textContent = check.checked ? '인정' : '미포함';
      prepareOutput();
      renderFees();
      updateFeeReviewTotal(person);
      updateFeeMonthSummary(person);
    };
    row.onclick = (e) => {
      if (e.target.closest('label,input')) return;
      check.click();
    };
    body.append(row);
  }
  AL.retainTableRoles(body.closest('table'));
  updateFeeReviewTotal(person);
  $('fee-review-dialog').showModal();
}
function updateFeeMonthSummary(person) {
  const fee = output?.fees.find((f) => f.person === person);
  if (!fee) return;
  const body = $('fee-month-summary');
  body.replaceChildren();
  for (const m of fee.months || [])
    body.append(
      node(
        'p',
        `${m.month} · 멘토링 ${m.mentoring.accepted}/${m.mentoring.limit}회${person === $('coordinator').value.trim() ? ` · 코디활동 ${m.coordinator.accepted}/${m.coordinator.limit}회` : ''}${m.special?.accepted ? ` · 특별활동 ${m.special.accepted}회` : ''} · ${m.amount.toLocaleString('ko-KR')}원`,
      ),
    );
  for (const text of fee.limits || []) body.append(node('p', text, 'error'));
}
function updateFeeReviewTotal(person) {
  const fee = output?.fees.find((f) => f.person === person);
  $('fee-review-total').textContent = fee
    ? `반영 금액 ${fee.amount.toLocaleString('ko-KR')}원`
    : outputError;
}
$('fee-file-guide').onclick = () => {
  showDetails(
    [
      { person: '은행·계좌', text: '대구은행은 iM뱅크로 표기해주세요.' },
      {
        person: '은행·계좌',
        text: '은행명·은행 코드·계좌번호 등 입력 내용 앞뒤의 불필요한 공백을 제거해주세요. 계좌번호의 앞자리 0은 유지해주세요.',
      },
      {
        person: '은행·계좌',
        text: '카카오뱅크 미니 계좌는 예금주명을 홍길동(미니)처럼 입력해주세요. 일반 카카오뱅크 계좌와 구분해주세요.',
      },
      {
        person: '지급 대상',
        text: '미활동자와 종결자는 활동비 지급 대상에서 제외되므로 활동비 파일 명단에서 삭제해주세요.',
      },
      {
        person: '생년월일',
        text: '날짜 형식 대신 숫자 8자리로 입력해주세요. 예: 1993-01-01 → 19930101',
      },
      {
        person: '작성·최종 확인',
        text: '활동비 파일은 코디네이터가 직접 작성합니다. 자동 검토·수정 여부와 관계없이 한글·PDF 활동일지, 통합 실적 엑셀, 활동비 파일 등 모든 제출 파일의 내용·날짜·시간·서식·지급 금액을 코디네이터가 반드시 직접 최종 재점검한 뒤 구청에 전달해야 합니다.',
      },
    ],
    '활동비 작성 및 최종 점검 필수 안내',
    { plain: true },
  );
  $('detail-body').prepend(
    node(
      'p',
      '모든 제출 파일은 코디네이터가 반드시 직접 최종 재점검해야 합니다. 자동 검토·수정이 최종 확인을 대신하지 않습니다.',
      'final-review-notice',
    ),
  );
  $('guide-read-check').checked = false;
  $('guide-acknowledgement').hidden = false;
  $('detail-close').textContent = guideConfirmed ? '닫기' : '동의하지 않고 닫기';
};
$('guide-read-check').onchange = () => {
  $('detail-close').textContent = $('guide-read-check').checked
    ? '동의하고 다운로드 단계로 이동'
    : guideConfirmed
      ? '닫기'
      : '동의하지 않고 닫기';
};

$('fee-review-close').onclick = () => $('fee-review-dialog').close();
$('fee-review-dialog').addEventListener('close', () => {
  if ($('fee-review-dialog').open) return;
  const button = [...$('fee-rows').querySelectorAll('.name-button')].find(
    (b) => b.textContent === feeReviewPerson,
  );
  button?.focus();
});
for (const id of Object.keys(fileDialogFields))
  $(id).addEventListener('close', () => clearFileDialog(id));
const stepNames = AL.stages;
const monthPicker = $('month-picker'),
  monthConfirm = $('month-confirm'),
  monthOptions = $('month-options');
const canChangeMonth = () => step >= 0 && step <= 2 && !busy;
const monthLabel = (value) => {
  const [year, month] = value.split('-');
  return year && month ? year + '년 ' + Number(month) + '월' : '제출월 미설정';
};
const monthAlert = $('month-alert');
const promptedReports = new WeakSet();
function checkSubmissionMonth() {
  if (step !== 2 || !report || promptedReports.has(report)) return;
  const total = report.status.length;
  const coordinator = $('coordinator').value.trim();
  const missing = report.status.filter(
    (r) => !AL.isComplete({ h: r.journal, x: r.excel, coordinator: r.person === coordinator }),
  ).length;
  if (!total || missing * 5 < total * 3) return;
  $('month-alert-date').textContent = monthLabel(appliedMonth);
  $('month-alert-count').textContent =
    '전체 ' +
    total +
    '명 중 ' +
    missing +
    '명(' +
    Math.round((100 * missing) / total) +
    '%)이 미제출로 표시됐어요.';
  monthAlert.showModal();
  promptedReports.add(report);
}
$('month-alert-keep').onclick = () => monthAlert.close();
$('month-alert-change').onclick = () => {
  monthAlert.close();
  monthSwitch.click();
};
function syncMonthSwitch() {
  const label = monthLabel(appliedMonth);
  $('current-month').textContent = label;
  if (rosterMonth.textContent !== label) rosterMonth.textContent = label;
  rosterMonth.disabled = monthSwitch.disabled = !canChangeMonth();
  monthSwitch.title = busy
    ? '처리가 끝나면 변경할 수 있습니다'
    : step > 2
      ? '제출 연월은 1~3단계에서 변경할 수 있습니다'
      : '제출 연월 변경';
  for (const button of [monthSwitch, rosterMonth])
    button.setAttribute('aria-label', '제출 연월 ' + label + (monthSwitch.disabled ? '' : ' 변경'));
}
function syncContext() {
  q('.topbar nav').outerHTML = AL.stepper(step + 1);
  syncMonthSwitch();
}

// Both controls commit through this path. A cancelled edit never touches the
// current report, carryover decisions, fee approvals or download permission.
function applyMonth(value) {
  if (!canChangeMonth() || value === appliedMonth) return;
  reviewState.order = [];
  appliedMonth = value;
  monthInput.value = value;
  invalidateSubmission();
  $('guide-read-check').checked = false;
  syncMonthSwitch();
  if (step === 2) {
    renderReport();
    q('.app main').scrollTop = 0;
    checkSubmissionMonth();
  }
  syncDownloadGate();
}
function requestMonth(value) {
  if (
    !canChangeMonth() ||
    value === appliedMonth ||
    monthConfirm.open ||
    !/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(value)
  ) {
    monthInput.value = appliedMonth;
    return;
  }
  const resets = [];
  if (confirmedCarryovers.size) resets.push('이월 승인 ' + confirmedCarryovers.size + '건');
  if (feeOverrides.size) resets.push('활동비 수동 변경 ' + feeOverrides.size + '건');
  if (guideConfirmed) resets.push('필수 안내 동의');
  if (!resets.length) {
    applyMonth(value);
    return;
  }
  monthInput.value = appliedMonth;
  $('month-confirm-title').textContent = '제출 연월을 ' + monthLabel(value) + '로 변경할까요?';
  $('month-reset-notice').replaceChildren(
    '변경하면 아래 내역이 초기화됩니다.',
    node('br'),
    resets.join(' · '),
  );
  $('month-apply').onclick = () => {
    if (!monthConfirm.open || !canChangeMonth()) return;
    monthConfirm.close();
    applyMonth(value);
  };
  monthConfirm.showModal();
}
monthInput.addEventListener('change', () => requestMonth(monthInput.value));
$('month-cancel').onclick = () => monthConfirm.close();

let pickerYear;
function showYear(year) {
  pickerYear = year;
  $('month-year').textContent = year + '년';
  $('month-year-prev').disabled = year <= 1;
  $('month-year-next').disabled = year >= 9999;
  for (const button of monthOptions.children) {
    const value = String(year).padStart(4, '0') + '-' + button.dataset.month;
    button.value = value;
    button.setAttribute('aria-label', monthLabel(value));
    button.setAttribute('aria-pressed', String(value === appliedMonth));
  }
}
for (let month = 1; month <= 12; month++) {
  const option = node('button', month + '월');
  option.type = 'button';
  option.dataset.month = String(month).padStart(2, '0');
  option.onclick = () => {
    if (!monthPicker.open) return;
    monthPicker.close();
    requestMonth(option.value);
    if (step === 0 && option.value === appliedMonth) confirmRosterMonth();
  };
  monthOptions.append(option);
}
$('month-year-prev').innerHTML = AL.icon('chevron-right', 'forward');
$('month-year-next').innerHTML = AL.icon('chevron-right');
$('month-picker-close').innerHTML = AL.icon('x');
$('month-year-prev').onclick = () => showYear(pickerYear - 1);
$('month-year-next').onclick = () => showYear(pickerYear + 1);
$('month-picker-close').onclick = () => monthPicker.close();
monthPicker.onclick = (e) => {
  if (e.target === monthPicker) monthPicker.close();
};
monthPicker.addEventListener('close', () => {
  if (!monthPicker.open)
    for (const button of [monthSwitch, rosterMonth]) button.setAttribute('aria-expanded', 'false');
});
for (const trigger of [monthSwitch, rosterMonth])
  trigger.onclick = () => {
    if (!canChangeMonth() || monthPicker.open || monthConfirm.open) return;
    showYear(Number(appliedMonth.slice(0, 4)));
    monthPicker.classList.toggle('from-roster', trigger === rosterMonth);
    trigger.setAttribute('aria-expanded', 'true');
    monthPicker.showModal();
    monthOptions.querySelector('[aria-pressed="true"]').focus();
  };
function closeSidebar() {
  document.querySelector('.workspace-main').inert = false;
  $('sidebar-backdrop').hidden = true;
  document.body.classList.remove('sidebar-open');
  $('sidebar-toggle')?.setAttribute('aria-expanded', 'false');
  $('workspace-sidebar').inert = true;
}
// Same-document history keeps selected File objects in memory.
const historySession = crypto.randomUUID();
let historyPosition = 0,
  historySteps = [-1],
  historyReady = false,
  historyMoving = false;
let pausedView = null;
const historyState = (position, index) => ({
  ...history.state,
  activityLog: { session: historySession, position, step: index },
});
history.replaceState(historyState(0, -1), '');
window.addEventListener('popstate', (event) => {
  if (rosterTransition) {
    // An interrupted snapshot rejects ready even though the navigation succeeded.
    rosterTransition.ready.catch((error) => {
      if (error.name !== 'AbortError') console.error('일지 검토 화면 전환을 완료하지 못했습니다.');
    });
    rosterTransition.skipTransition();
    clearRosterMotion();
  }
  const entry = event.state?.activityLog;
  if (entry?.session !== historySession) {
    historyPosition = 0;
    historySteps = [-1];
    history.replaceState(historyState(0, -1), '');
    historyMoving = false;
    go(-1, { fromHistory: true });
    return;
  }
  if (busy) {
    const delta = historyPosition - entry.position;
    if (delta) history.go(delta);
    else historyMoving = false;
    return;
  }
  historyPosition = entry.position;
  historyMoving = false;
  let index = entry.step;
  if (index > 0 && (!$('coordinator').value.trim() || !$('month').value)) {
    index = 0;
    historySteps[historyPosition] = 0;
    history.replaceState(historyState(historyPosition, 0), '');
  }
  const restore = () => go(index, { fromHistory: true });
  if (step === 2 && index === 2) switchReviewView(reviewState.view, entry.review || '', restore);
  else restore();
});
function go(index, { fromHistory = false } = {}) {
  if (!Number.isInteger(index) || index < -1 || index >= stepNames.length) return;
  if (index === 4 && !guideConfirmed) {
    index = 3;
    if (fromHistory) {
      historySteps[historyPosition] = 3;
      history.replaceState(historyState(historyPosition, 3), '');
    }
  }
  if (historyReady && !fromHistory) {
    if (busy || historyMoving) return;
    if (index !== step) {
      const earlier = historySteps.lastIndexOf(index, historyPosition - 1);
      // A logo visit gets a home entry directly after the current step.
      // Back and Resume both return to that step, leaving its earlier history intact.
      if (index >= 0 && index < step && earlier >= 0) {
        historyMoving = true;
        history.go(earlier - historyPosition);
        return;
      }
      if (historySteps[historyPosition + 1] === index) {
        historyMoving = true;
        history.forward();
        return;
      }
      historySteps = historySteps.slice(0, historyPosition + 1);
      historySteps.push(index);
      historyPosition++;
      history.pushState(historyState(historyPosition, index), '');
    }
  }
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  const main = q('.app main');
  if (index >= 0 && index !== 2) forgetRevision();
  if (index === -1 && step >= 0) pausedView = { step, scrollTop: main.scrollTop };
  step = index;
  $('correction-details').hidden = index !== 2 || !report?.corrections.length;
  if (index === 2) reviewState.view = history.state?.activityLog?.review || '';
  closeSidebar();
  $('home').hidden = index !== -1;
  $('workspace').hidden = index === -1;
  $('home').dispatchEvent(new Event('activity:visibility'));
  if (index === -1) {
    const name = $('coordinator').value.trim();
    $('home-title').textContent = name
      ? '안녕하세요 ' + name + ' 코디네이터님!'
      : '안녕하세요 코디네이터님!';
    $('home-title').focus({ preventScroll: true });
    window.scrollTo(0, 0);
    return;
  }
  const resume = pausedView?.step === index;
  main.scrollTop = resume ? pausedView.scrollTop : 0;
  pausedView = null;
  // The workspace stayed mounted. Keep filters, expanded filenames and approvals.
  if (resume) {
    $('step-' + index)
      .querySelector('h1')
      .focus({ preventScroll: true });
    window.scrollTo(0, 0);
    if (index === 1) alertMissingMentors();
    return;
  }
  syncContext();
  for (let i = 0; i < stepNames.length; i++) {
    $(`step-${i}`).hidden = i !== index;
    const el = $('steps').children[i];
    el.classList.toggle('active', i === index);
    el.classList.toggle('done', i < index);
    const button = el.querySelector('button');
    if (button) {
      button.disabled = busy || i > index;
      button.setAttribute(
        'aria-label',
        `${stepNames[i]}${i === index ? ' · 현재 단계' : i < index ? ' · 이전 단계' : ''}`,
      );
    }
    if (i === index) el.setAttribute('aria-current', 'step');
    else el.removeAttribute('aria-current');
  }
  $('back').hidden = index === 0;
  $('next').textContent = [
    '일지 파일 넣기',
    '일지 검토하기',
    '활동비 확인',
    '다운로드 및 복사',
    '',
  ][index];
  if (index === 0 && !$('mentor-grid').hasChildNodes()) renderMentors();
  if (index === 1) {
    syncFileRoster();
    syncFileCounts();
  } else $('next').insertAdjacentHTML('beforeend', AL.icon('arrow-left', 'forward'));
  if (index === 2) renderReport();
  if (index === 3) {
    prepareOutput();
    renderFees();
  }
  if (index === 4) {
    prepareOutput();
    renderDownloads();
  }
  syncDownloadGate();
  $('step-' + index)
    .querySelector('h1')
    .focus({ preventScroll: true });
  window.scrollTo(0, 0);
  if (index === 1) alertMissingMentors();
  if (index === 2) {
    const entry = history.state?.activityLog;
    if (!reviewState.view && entry?.returnTile) {
      const tile =
        entry.returnTile === '@all'
          ? $('review-people')
          : Array.from($('review-grid').children).find(
              (card) => card.dataset.type === entry.returnTile,
            );
      if (tile) {
        main.scrollTop = entry.reviewScroll;
        tile.focus({ preventScroll: true });
      }
    }
    checkSubmissionMonth();
  }
}
for (const button of document.querySelectorAll('#steps button'))
  button.onclick = () => {
    const target = +button.dataset.step;
    if (!busy && target <= step) {
      if (target === step) {
        closeSidebar();
        $('sidebar-toggle').focus();
      } else go(target);
    }
  };
$('sidebar-toggle')?.addEventListener('click', () => {
  const sidebar = $('workspace-sidebar');
  sidebar.inert = false;
  document.querySelector('.workspace-main').inert = true;
  $('sidebar-backdrop').hidden = false;
  document.body.classList.add('sidebar-open');
  $('sidebar-toggle').setAttribute('aria-expanded', 'true');
  requestAnimationFrame(() => $('sidebar-close').focus());
});
for (const id of ['sidebar-close', 'sidebar-backdrop'])
  $(id)?.addEventListener('click', () => {
    closeSidebar();
    $('sidebar-toggle').focus();
  });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Tab' && document.body.classList.contains('sidebar-open')) {
    const items = [...$('workspace-sidebar').querySelectorAll('button:not(:disabled)')];
    const first = items[0],
      last = items.at(-1);
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }
  if (e.key !== 'Escape' || e.defaultPrevented || q('dialog[open]')) return;
  if (!document.body.classList.contains('sidebar-open') && step === 2 && reviewState.view) {
    e.preventDefault();
    navigateReview('');
    return;
  }
  if (document.body.classList.contains('sidebar-open')) {
    closeSidebar();
    $('sidebar-toggle').focus();
  }
});
touchLayout.addEventListener('change', () => {
  closeSidebar();
  $('workspace-sidebar').inert = true;
});
$('draft-back').onclick = () => {
  $('draft-dialog').close();
  mentorInput.focus();
};
$('draft-add').onclick = () => {
  if (busy || composingName) return;
  $('draft-dialog').close();
  $('mentor-form').requestSubmit();
  if (!mentorNames().length) $('next').click();
};
$('back').onclick = () => {
  if (step === 2 && reviewState.view) navigateReview('');
  else if (!busy) go(step - 1);
};
$('next').onclick = () => {
  if (busy) return;
  if (step === 0) {
    if (!$('coordinator').value.trim()) {
      notice('mentor-error', '코디 이름을 입력해주세요.');
      $('coordinator').focus();
      return;
    }
    if (pendingRoster()) {
      rosterMonth.focus();
      return;
    }
    if (!$('month').value) {
      notice('mentor-error', '제출 연월을 선택해주세요.');
      return;
    }
    if (!participants().length) return;
    if (mentorNames().length) {
      $('draft-names').textContent = mentorNames().join(', ');
      $('draft-dialog').showModal();
      return;
    }
    if (firstRoster) {
      firstRoster = false;
      showRosterMode();
    }
    if ($('saved-settings').dataset.state === 'failed') void persist();
  }
  if (step === 3 && !guideConfirmed) {
    $('fee-file-guide').click();
    return;
  }
  if (step === 2) {
    prepareOutput();
    pendingWarnings = [
      ...new Map(
        submissionIssues([...report.issues, ...(output?.warnings ?? [])]).map((i) => [
          JSON.stringify([i.person, i.category, i.text]),
          i,
        ]),
      ).values(),
    ];
    if (outputError) pendingWarnings.push({ person: '실적 파일 확인', text: outputError });
    if (pendingWarnings.length) {
      $('warning-dialog').showModal();
      return;
    }
  }
  go(step + 1);
};
function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = node('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
function renderDownloads() {
  renderCarryoverDownloads();
  const target = $('month').value,
    coordinator = $('coordinator').value.trim();
  const counts = mentorActivityCounts(files, output?.rows || [], target, coordinator);
  $('pdf-download').querySelector('small').textContent = monthLabel(target) + ' · ZIP';
  const unresolved = !!(outputError || report?.issues.length);
  $('output-lead').textContent = unresolved
    ? '제출 전 남은 검토 항목을 확인해주세요.'
    : '파일을 내려받고 활동비와 게시글을 복사해주세요.';
  $('output-lead').classList.toggle('has-warning', unresolved);
  $('cafe-preview').value = cafePostText(mentors, coordinator, counts);
  $('post').replaceChildren(
    ...$('cafe-preview')
      .value.split('\n\n')
      .map((block) => {
        const section = node('section'),
          [title, body] = block.split('\n');
        section.append(node('h3', title));
        if (body) section.append(node('p', body));
        return section;
      }),
  );
  const excluded = $('excluded-carryovers');
  const pending = (report?.carryovers || []).filter((item) => !confirmedCarryovers.has(item.key));
  excluded.hidden = !pending.length;
  excluded.open = false;
  excluded.replaceChildren(node('summary', '미확인 이월 ' + pending.length + '건 제외'));
  for (const item of pending) {
    const entry = node('div'),
      { reason } = carryoverStatus(item, $('coordinator').value.trim());
    entry.append(
      node(
        'strong',
        item.person +
          ' · ' +
          item.month.slice(0, 4) +
          '년 ' +
          Number(item.month.slice(5)) +
          '월 · ' +
          reason,
      ),
    );
    for (const name of [...item.journals.map((f) => f.file.name), ...item.excelNames])
      entry.append(node('div', name));
    excluded.append(entry);
  }
  excluded.append(
    node('p', '실적·활동비·PDF에서 제외됩니다. 반영하려면 일지 검토에서 이월 제출을 확인해주세요.'),
  );
  notice('pdf-status', '');
  notice('download-status', outputError || '', !!outputError);
  syncDownloadGate();
}

const copyControls = ['fees', 'cafe'].map((kind) => {
  const button = $('copy-' + kind);
  const control = {
    button,
    fees: kind === 'fees',
    feedback: kind === 'fees' ? 'copy-feedback' : 'cafe-feedback',
  };
  button.onclick = () => copyResult(control);
  return control;
});
function syncCopyButtons() {
  for (const c of copyControls) {
    c.button.disabled =
      busy ||
      !!c.pending ||
      !guideConfirmed ||
      (c.fees && (!output?.fees?.length || !!output.blocked?.length));
  }
}
function resetCopyButtons() {
  for (const c of copyControls) {
    if (!c.pending && !$(c.feedback).textContent) continue;

    c.pending = null;
    c.button.removeAttribute('aria-busy');
    notice(c.feedback, '');
  }
}
async function copyResult(c) {
  if (step !== 4 || c.button.disabled || !guideConfirmed) return;
  clearOutputFeedback();
  const request = Symbol();
  completedActions.delete(c.button.id);
  $('prepared').hidden = true;
  c.pending = request;
  syncCopyButtons();

  c.button.setAttribute('aria-busy', 'true');
  c.button.querySelector('.tile-action').textContent = '복사 중…';
  updateProgress();
  notice(c.feedback, '클립보드에 복사하고 있습니다.');
  try {
    const text = c.fees ? clipboardValues(output.fees).text : $('cafe-preview').value;
    await copyPlainText(text);
    if (c.pending !== request) return;

    notice(
      c.feedback,
      c.fees
        ? output.fees.length + '명의 금액을 복사했습니다. 엑셀에서 Ctrl+V로 붙여넣으세요.'
        : '게시글을 복사했습니다. 카페에 붙여넣고 특이사항을 작성해주세요.',
    );
    completedActions.add(c.button.id);
    if (c.fees && step === 4) $('fee-copy-dialog').showModal();
  } catch (error) {
    if (c.pending !== request) return;

    notice(c.feedback, '복사하지 못했습니다. ' + error.message, true);
  } finally {
    if (c.pending === request) {
      c.pending = null;
      c.button.removeAttribute('aria-busy');
      syncCopyButtons();
      updateProgress();
    }
  }
}
function renderCarryoverDownloads() {
  const body = $('carryover-downloads'),
    target = $('month').value;
  body.replaceChildren();
  const counts = new Map();
  // Each reviewed carryover represents one owner and month, even if both
  // the source document and its final PDF are present.
  for (const item of report?.carryovers ?? carryoverCandidates(files, target)) {
    if (confirmedCarryovers.has(item.key) && item.journals.length)
      counts.set(item.month, (counts.get(item.month) || 0) + 1);
  }
  for (const month of [...counts.keys()].sort()) {
    const count = counts.get(month);
    const button = outputTile(
      node('button'),
      'folder-archive',
      monthLabel(month),
      count === 1 ? 'PDF 1개' : 'PDF ' + count + '개 · ZIP',
      '다운로드',
    );
    button.disabled = busy || !guideConfirmed;
    button.dataset.outputKey = 'pdf-' + month;
    button.onclick = () => downloadPDF(month, button);
    body.append(button);
  }
  $('prior-output').hidden = !counts.size;
}
async function downloadPDF(month = $('month').value, button = $('pdf-download')) {
  if (busy) return;
  if (!guideConfirmed) {
    $('fee-file-guide').click();
    return;
  }
  clearOutputFeedback();
  const action = button.querySelector('.tile-action');
  let complete = false;
  function progress(stage, detail = '') {
    action.textContent = stage;
    const message = detail || stage;
    if ($('pdf-status').textContent !== message) notice('pdf-status', message);
  }
  try {
    const coordinator = $('coordinator').value.trim(),
      target = $('month').value;
    if (!coordinator) throw Error('1단계에서 코디 이름을 입력해주세요.');
    const selected = journalDownloadFiles(
      currentRoster().eligible,
      participants(),
      target,
      month,
      confirmedCarryovers,
    );
    if (!selected.length)
      throw Error(month + ' 묶음에 포함할 일지를 넣고 이월 여부를 확인해주세요.');
    setBusy(true);
    button.setAttribute('aria-busy', 'true');
    startProgress('활동일지 PDF 다운로드 준비 중');
    notice('pdf-status', '');
    progress('PDF 준비 중…');
    const { blob, name } = await buildPdfDownload(
      selected,
      { coordinator, month, target },
      progress,
    );
    saveBlob(blob, name);
    completedActions.add(button.dataset.outputKey || button.id);
    complete = true;
    notice('pdf-status', name + ' 다운로드를 시작했습니다.');
  } catch (error) {
    notice('pdf-status', error.message || 'PDF를 준비하지 못했습니다. 다시 시도해주세요.', true);
  } finally {
    finishProgress(complete ? 'PDF 준비 완료' : '');

    button.removeAttribute('aria-busy');
    setBusy(false);
  }
}
$('pdf-download').onclick = () => downloadPDF();
async function downloadExcel() {
  if (!guideConfirmed) {
    $('fee-file-guide').click();
    return;
  }
  if (!output || output.blocked?.length || busy) return;
  clearOutputFeedback();
  setBusy(true);
  $('excel-download').querySelector('.tile-action').textContent = '엑셀 준비 중…';
  try {
    notice('download-status', '통합 실적 엑셀을 만들고 있습니다…');
    const [response, JSZip] = await Promise.all([
      fetch(new URL('./assets/performance-template.xlsx?v=20261203-template2', import.meta.url), {
        cache: 'no-store',
      }),
      loadLibrary('JSZip'),
    ]);
    if (!response.ok) throw Error('실적 양식을 불러오지 못했습니다.');
    const zip = await JSZip.loadAsync(await response.arrayBuffer());
    // Older browser caches may still contain the unsanitized template. Repair
    // compatibility references before exporting, independently of cache state.
    for (const entry of Object.values(zip.files).filter((f) =>
      /^xl\/(?:worksheets\/sheet\d+|workbook)\.xml$/.test(f.name),
    )) {
      const doc = xml(await entry.async('string'));
      let changed = false;
      for (const element of [
        doc.documentElement,
        ...doc.documentElement.getElementsByTagName('*'),
      ]) {
        for (const attr of [...element.attributes]) {
          if (
            attr.localName === 'Ignorable' &&
            attr.namespaceURI === 'http://schemas.openxmlformats.org/markup-compatibility/2006'
          ) {
            const valid = attr.value
              .split(/\s+/)
              .filter((prefix) => element.lookupNamespaceURI(prefix));
            if (valid.length !== attr.value.split(/\s+/).length) {
              if (valid.length)
                element.setAttributeNS(attr.namespaceURI, attr.name, valid.join(' '));
              else element.removeAttributeNode(attr);
              changed = true;
            }
          }
          if (attr.namespaceURI?.includes('/revision')) {
            element.removeAttributeNode(attr);
            changed = true;
          }
        }
      }
      if (entry.name === 'xl/workbook.xml')
        for (const element of [...doc.documentElement.children])
          if (['AlternateContent', 'revisionPtr'].includes(element.localName)) {
            element.remove();
            changed = true;
          }
      if (changed) zip.file(entry.name, new XMLSerializer().serializeToString(doc));
    }
    const path = 'xl/worksheets/sheet2.xml';
    const original = await zip.file(path).async('string');
    const first = original.match(/<(?:\w+:)?row\b[^>]*\br="1"[^>]*>[\s\S]*?<\/(?:\w+:)?row>/)?.[0];
    if (!first) throw Error('양식의 첫 행을 찾지 못했습니다.');
    const styleDoc = xml(await zip.file('xl/styles.xml').async('string'));
    const ns = styleDoc.documentElement.namespaceURI;
    let numFmts = elements(styleDoc, 'numFmts')[0];
    if (!numFmts) {
      numFmts = styleDoc.createElementNS(ns, 'numFmts');
      numFmts.setAttribute('count', '0');
      styleDoc.documentElement.insertBefore(numFmts, styleDoc.documentElement.firstChild);
    }
    const xfs = elements(styleDoc, 'cellXfs')[0];
    const styleCache = new Map();
    let nextId =
      Math.max(163, ...elements(styleDoc, 'numFmt').map((n) => +n.getAttribute('numFmtId'))) + 1;
    const rows = output.rows.map((r) =>
      r
        ? {
            ...r,
            cells: r.cells.map((c) => {
              const quote = needsQuotePrefix(c),
                format = c.t === 'n' && c.z && c.z !== 'General' ? c.z : null;
              if (!quote && !format) return c;
              const key = JSON.stringify([format, quote]);
              if (!styleCache.has(key)) {
                const xf = xfs.children[0].cloneNode(true);
                xf.setAttribute('quotePrefix', quote ? '1' : '0');
                if (format) {
                  const nf = styleDoc.createElementNS(ns, 'numFmt');
                  nf.setAttribute('numFmtId', nextId);
                  nf.setAttribute('formatCode', format);
                  numFmts.append(nf);
                  xf.setAttribute('numFmtId', nextId++);
                  xf.setAttribute('applyNumberFormat', '1');
                } else {
                  xf.setAttribute('numFmtId', '49');
                  xf.setAttribute('applyNumberFormat', '1');
                }
                styleCache.set(key, xfs.children.length);
                xfs.append(xf);
              }
              return { ...c, style: styleCache.get(key) };
            }),
          }
        : null,
    );
    const body = xlsxBodyXML(rows);
    numFmts.setAttribute('count', numFmts.children.length);
    xfs.setAttribute('count', xfs.children.length);
    // Keep each existing style index and number format; center every default,
    // column, header and generated cell without replacing source values.
    for (const group of ['cellStyleXfs', 'cellXfs'])
      for (const xf of elements(styleDoc, group)[0]?.children ?? []) {
        let alignment = [...xf.children].find((n) => n.localName === 'alignment');
        if (!alignment) {
          alignment = styleDoc.createElementNS(ns, 'alignment');
          const before = [...xf.children].find((n) =>
            ['protection', 'extLst'].includes(n.localName),
          );
          xf.insertBefore(alignment, before ?? null);
        }
        alignment.setAttribute('horizontal', 'center');
        alignment.setAttribute('vertical', 'center');
        xf.setAttribute('applyAlignment', '1');
      }

    zip.file('xl/styles.xml', new XMLSerializer().serializeToString(styleDoc));
    zip.file(
      path,
      original
        .replace(/<sheetData>[\s\S]*?<\/sheetData>/, () => `<sheetData>${first}${body}</sheetData>`)
        .replace(/<dimension\b[^>]*\/>/, `<dimension ref="A1:J${rows.length + 1}"/>`),
    );
    const blob = await zip.generateAsync({
      type: 'blob',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      compression: 'DEFLATE',
    });
    const monthLabel = Number($('month').value.slice(5)) + '월';
    saveBlob(blob, `${$('coordinator').value.trim()}(${monthLabel})_실적.xlsx`);
    completedActions.add('excel-download');
    notice('download-status', monthLabel + ' 통합 실적 엑셀 다운로드를 요청했습니다.');
  } catch (error) {
    notice('download-status', error.message, true);
  } finally {
    setBusy(false);
  }
}
$('excel-download').onclick = downloadExcel;
$('fee-copy-close').onclick = () => $('fee-copy-dialog').close();
$('fee-copy-dialog').addEventListener('close', () => $('copy-fees').focus());
window.addEventListener('beforeunload', (e) => {
  if (busy || $('saved-settings').dataset.state === 'saving') {
    e.preventDefault();
    e.returnValue = '';
  }
});
$('workspace-home').onclick = () => go(-1);
$('home-start').onclick = () => {
  if (busy || historyMoving) return;
  $('collect-start').hidden = !!pausedView;
  $('collect-resume').hidden = !pausedView;
  $('task-picker').showModal();
};
$('task-close').onclick = () => $('task-picker').close();
$('task-collect').onclick = () => {
  $('task-picker').close();
  if (historyPosition > 0) {
    historyMoving = true;
    history.back();
    return;
  }
  // Only a new session should pick up a change in the local calendar.
  if (!pausedView) setDefaultMonth();
  go(0);
};
showSaveState(initialSaveState);
renderFiles();
go(-1, { fromHistory: true });
historyReady = true;
$('home-start').disabled = false;
const openSupport = installSupport(closeSidebar);
