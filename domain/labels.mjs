export function standardActivityName(value) {
  const text = String(value ?? '').trim(),
    key = text.normalize('NFKC').replace(/\s/g, '');
  const names = {
    멘토링활동: '멘토링 활동',
    '멘토링활동(코디)': '멘토링 활동(코디)',
    코디활동: '멘토링 활동(코디)',
    '멘토링활동(코디활동)': '멘토링 활동(코디)',
    '멘토링활동(코디회의)': '멘토링 활동(코디 회의)',
  };
  return names[key] ?? text;
}
