const $ = (id) => document.getElementById(id);
function node(tag, text, cls) {
  const n = document.createElement(tag);
  if (text !== undefined) n.textContent = text;
  if (cls) n.className = cls;
  return n;
}
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(svg.namespaceURI, 'use');
  use.setAttribute('href', `./assets/icons.svg#${name}`);
  svg.append(use);
  return svg;
}
function statusBadge(text, hasIssues) {
  const kind = hasIssues ? 'warning' : 'success';
  const badge = node(hasIssues ? 'button' : 'span', undefined, `status-badge ${kind}`);
  badge.append(icon(hasIssues ? 'alert-circle' : 'check'), node('span', text));
  return badge;
}
function notice(id, text, error = false) {
  $(id).textContent = text;
  $(id).classList.toggle('error', error);
  if (id === 'upload-status') $(id).classList.toggle('warning', !error && text.includes('중복'));
}
async function copyPlainText(text) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
  let copied = false;
  const handler = (e) => {
    e.clipboardData.setData('text/plain', text);
    e.preventDefault();
    copied = true;
  };
  document.addEventListener('copy', handler);
  try {
    document.execCommand('copy');
  } finally {
    document.removeEventListener('copy', handler);
  }
  if (!copied) throw Error('브라우저의 클립보드 복사 권한을 확인해주세요.');
}

export { $, node, icon, statusBadge, notice, copyPlainText };
