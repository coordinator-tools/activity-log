import { $, copyPlainText } from './dom.mjs';
export function installSupport(closeSidebar) {
  const supportDialog = $('support-dialog');
  const feedback = $('support-feedback');
  function openSupport(report, failure = null) {
    if (document.body.classList.contains('sidebar-open')) {
      closeSidebar();
      $('sidebar-toggle').focus();
    }
    $('support-failure').hidden = !failure;
    $('failure-name').textContent = failure?.file || '';
    $('failure-reason').textContent = failure?.text || '';
    $('support-about').hidden = report;
    $('support-report').hidden = !report;
    $('support-title').textContent = failure
      ? '읽기 실패 · 파일 문의'
      : report
        ? '오류 제보 및 문의'
        : '프로그램 정보';
    feedback.textContent = '';
    if (!supportDialog.open) supportDialog.showModal();
    supportDialog.scrollTop = 0;
    if (report) $('support-copy').focus({ preventScroll: true });
  }
  for (const trigger of document.querySelectorAll('[data-support]')) {
    trigger.onclick = () => openSupport(trigger.dataset.support === 'report');
  }
  supportDialog.addEventListener('close', () => {
    $('failure-name').textContent = '';
    $('failure-reason').textContent = '';
  });
  $('support-close').onclick = () => supportDialog.close();
  $('support-copy').onclick = async () => {
    try {
      await copyPlainText($('support-email').textContent);
      feedback.textContent = '이메일 주소를 복사했습니다.';
    } catch {
      feedback.textContent = '주소를 직접 선택해 복사해주세요.';
    }
  };

  return openSupport;
}
