// Runs before styles render to avoid a light flash. No network or personal data.
(() => {
  const key = 'activity-log-theme',
    root = document.documentElement;
  const system = window.matchMedia('(prefers-color-scheme: dark)');
  let preference = null;
  try {
    const saved = localStorage.getItem(key);
    if (saved === 'light' || saved === 'dark') preference = saved;
  } catch {
    /* 저장소 접근이 제한돼도 현재 테마를 유지한다. */
  }
  function apply() {
    const dark = preference ? preference === 'dark' : system.matches;
    root.dataset.theme = dark ? 'dark' : 'light';
    for (const id of ['theme-toggle', 'home-theme-toggle']) {
      const button = document.getElementById(id);
      if (button) {
        const label = dark ? '라이트 모드로 전환' : '다크 모드로 전환';
        button.setAttribute('aria-label', label);
        button.title = label;
      }
    }
  }
  apply();
  document.addEventListener('DOMContentLoaded', () => {
    apply();
    for (const id of ['theme-toggle', 'home-theme-toggle'])
      document.getElementById(id)?.addEventListener('click', () => {
        preference = root.dataset.theme === 'dark' ? 'light' : 'dark';
        try {
          localStorage.setItem(key, preference);
        } catch {
          /* 저장소 접근이 제한돼도 현재 테마를 유지한다. */
        }
        apply();
      });
  });
  system.addEventListener('change', () => {
    if (!preference) apply();
  });
  window.addEventListener('storage', (event) => {
    if (event.key === key || event.key === null) {
      preference = event.newValue === 'light' || event.newValue === 'dark' ? event.newValue : null;
      apply();
    }
  });
})();
