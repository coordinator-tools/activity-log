import { groupedDetails } from '../submission.mjs?v=07-23';
import { $, node, icon } from './dom.mjs';
// Only mentor reviews use the compact header. Keep the shared close control
// (including its busy lock and event handler) for every use of this dialog.
function prepareDetailDialog(title, reviewMode) {
  const dialog = $('detail-dialog'),
    heading = $('detail-title'),
    close = $('detail-close');
  const actions = dialog.querySelector('.dialog-actions');
  dialog.classList.toggle('submission-review', reviewMode);
  if (reviewMode) {
    actions.prepend(heading);
    dialog.querySelector('.dialog-inner').prepend(actions);
    close.classList.remove('primary');
    close.replaceChildren(icon('x'), node('span', '닫기', 'sr'));
  } else {
    if (actions.contains(heading)) {
      actions.before(heading);
      dialog.querySelector('.dialog-inner').append(actions);
      close.classList.add('primary');
    }
    close.textContent = '닫기';
  }
  heading.textContent = title;
  $('revision-status').hidden = true;
  $('guide-acknowledgement').hidden = true;
  const body = $('detail-body');
  body.replaceChildren();
  body.scrollTop = 0;
  return body;
}

// Native details keep mouse, touch, Enter and Space on the same full-width row.
function reviewFold(label, cls, symbol, context = '') {
  const panel = node('details', undefined, 'review-fold ' + cls);
  const summary = node('summary'),
    copy = node('span', undefined, 'review-copy');
  copy.append(node('span', label, 'review-label'));
  if (context) copy.append(node('span', context, 'review-context'));
  const chevron = icon('chevron-right');
  chevron.classList.add('review-chevron');
  summary.append(icon(symbol), copy, chevron);
  panel.append(summary);
  return panel;
}
function appendDetailFields(card, view, fields, match) {
  const list = node('dl', undefined, 'detail-fields');
  const add = (label, text, cls = '') => {
    const row = node('div', undefined, cls);
    row.append(node('dt', label), node('dd', text));
    list.append(row);
  };
  if (match) {
    add('변경 전', match[2], 'change-before');
    add('변경 후', match[3], 'change-after');
  }
  for (const [label, text] of view.fields) {
    if (label === '날짜' || label === '수정 기준' || (match && label === '수정 내용')) continue;
    add(label, text, label === '수정 양식' ? 'suggested-format' : '');
  }
  card.append(list);
  if (match?.[4].trim()) card.append(node('p', match[4].trim(), 'detail-change-legend'));
  if (fields.has('수정 기준'))
    card.append(node('p', `수정 기준: ${fields.get('수정 기준')}`, 'detail-basis'));
}
// Inline and file-list actions share the same input, validation and upload.
function reviewActions(card, link, pickers) {
  if (!link) return;
  const compare = link.state === 'compare';
  const actions = node('div', undefined, 'review-actions');
  if (compare)
    actions.append(
      node(
        'p',
        link.rows.length > 1
          ? '자료를 대조한 뒤 잘못된 파일만 교체해주세요.'
          : '원본과 대조한 뒤 필요한 경우에만 교체해주세요.',
        'caption',
      ),
    );
  for (const row of link.rows) {
    const picker = pickers.get(row);
    if (!picker) continue;
    const { slot, type } = row;
    const sameType = link.rows.some((other) => other !== row && other.type === type);
    const name = sameType ? slot.original.file.name : type;
    const label = slot.original ? name + ' 수정본 교체' : type + ' 파일 추가';
    const button = node(
      'button',
      undefined,
      'button-sm ' + (compare ? 'button-secondary' : 'button-main'),
    );
    button.type = 'button';
    button.append(icon('upload'), node('span', label));
    button.setAttribute('aria-label', label + ' · ' + (slot.original?.file.name || slot.month));
    button.onclick = () => picker.click();
    actions.append(button);
  }
  if (link.rows.some((row) => row.slot.shared))
    actions.append(node('p', '통합 실적은 일지 파일 단계에서 교체해주세요.', 'caption'));
  if (actions.childElementCount) card.append(actions);
}
function reviewItem(view, link, pickers) {
  if (view.category === '미제출') {
    const month = $('month').value.replace('-', '년 ') + '월';
    const panel = reviewFold(view.plain, 'review-item is-missing', 'x', month + ' 제출분');
    const card = node('div', undefined, 'missing-actions');
    if (link) reviewActions(card, link, pickers);
    else
      card.append(
        node(
          'p',
          '아래 ‘파일 추가·교체’에서 ' +
            view.plain.replace(/ 미제출$/, '') +
            ' 파일을 확인해주세요.',
        ),
      );
    panel.append(card);
    return panel;
  }
  const fields = new Map(view.fields);
  const date = fields.get('날짜');
  const problem = fields.get('미흡 사항') || fields.get('확인 사항') || '';
  const location = view.entryTitle || (date !== '확인 필요' ? date : '');
  const file = view.heading !== view.person ? view.heading : '';
  let hint = location;
  if (view.category === '빈 작성 칸') hint = problem.split(':')[0];
  if (view.category === '활동 월 확인 필요') hint = problem || location;
  const context = view.issue.comparisonFiles?.length
    ? view.issue.comparisonFiles.join(' · ')
    : [file, hint].filter(Boolean).join(' · ') || problem;
  const panel = reviewFold(view.category || '확인 사항', 'review-item', 'alert-circle', context);
  if (link) {
    const text = link.state === 'compare' ? '비교 필요' : link.rows[0].type + ' 수정 필요';
    // The file is already named directly under the heading for a single-file fix.
    const namedSource = link.state === 'repair' && file && context.includes(file);
    panel
      .querySelector('.review-label')
      .append(' ', node('span', text, namedSource ? 'review-target sr' : 'review-target'));
  }
  const card = node('div', undefined, 'detail-entry');
  appendDetailFields(card, view, fields);
  if (view.category === '중복 제출')
    card.append(node('p', '일지 파일 단계에서 최종본만 남겨주세요.', 'caption'));
  else reviewActions(card, link, pickers);
  panel.append(card);
  return panel;
}
function showDetails(issues, title = '수정할 사항을 확인하세요', { plain = false } = {}) {
  const body = prepareDetailDialog(title, false);
  const grouped = groupedDetails(issues, $('month').value, plain, false);
  const accordion = !plain && issues.some((raw) => !!raw.correction);
  if (accordion && grouped.size) {
    const toolbar = node('div', undefined, 'detail-toolbar');
    for (const [label, open] of [
      ['전체 펼치기', true],
      ['전체 접기', false],
    ]) {
      const button = node('button', label);
      button.type = 'button';
      button.onclick = () => {
        for (const section of body.querySelectorAll('details.detail-person')) section.open = open;
      };
      toolbar.append(button);
    }
    body.append(toolbar);
  }
  for (const [heading, notes] of grouped) {
    const section = node(
      accordion ? 'details' : 'section',
      undefined,
      accordion ? 'detail-person' : 'detail-file',
    );
    if (accordion) {
      section.open = false;
      const summary = node('summary');
      summary.append(
        node('span', heading, 'detail-person-name'),
        node(
          'span',
          `${notes.every((v) => v.isCorrection) ? '수정' : '확인'} ${notes.length}건`,
          'detail-person-count',
        ),
      );
      section.append(summary);
    } else if (title !== heading + ' 검토')
      section.append(node('h3', heading, 'detail-file-title'));
    const renderNotes = () => {
      const content = node('div', undefined, accordion ? 'detail-person-body' : '');
      let number = 0;
      for (const view of notes) {
        if (view.plain) {
          let list = content.lastElementChild;
          if (list?.tagName !== 'UL') {
            list = node('ul');
            content.append(list);
          }
          list.append(node('li', view.plain));
          continue;
        }
        const card = node('div', undefined, 'detail-entry');
        const fields = new Map(view.fields);
        const change = fields.get('수정 내용') || '';
        const match = view.isCorrection
          ? change.match(/^(.*?)\s*-\s*“([\s\S]*?)” → “([\s\S]*?)”(.*)$/)
          : null;
        const headingText =
          view.entryTitle ||
          [
            view.numbered ? `(${++number})` : '',
            fields.get('날짜') === '확인 필요' ? '' : fields.get('날짜'),
            match?.[1],
          ]
            .filter(Boolean)
            .join(' · ') ||
          '파일 확인 사항';
        card.append(node('h4', headingText, 'detail-entry-heading'));
        appendDetailFields(card, view, fields, match);
        content.append(card);
      }
      section.append(content);
    };
    if (accordion) {
      // Large correction lists begin collapsed. Build each person's cards once, on demand.
      section.ontoggle = () => {
        if (section.open) {
          section.ontoggle = null;
          renderNotes();
        }
      };
    } else renderNotes();
    body.append(section);
  }
  if (!issues.length) body.append(node('p', '확인할 사항이 없습니다.'));
  if (!$('detail-dialog').open) $('detail-dialog').showModal();
  body.scrollTop = 0;
}

export { prepareDetailDialog, reviewFold, reviewItem, showDetails };
