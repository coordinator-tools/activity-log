import { writingDatesFor } from './dates.mjs';
// Impossible dates are knowable from a single source, before cross-file review.
export function calendarIssue(file) {
  if (file.problem?.kind === 'invalid-date') return { field: '활동일', reason: file.error };
  if (file.info.kind === 'excel') {
    for (const record of file.records || []) {
      const problem = record.parseProblems?.find((p) => p.kind === 'invalid-date');
      if (problem) return { field: '활동일', reason: problem.reason };
    }
  } else {
    const invalid = writingDatesFor(file).find((d) => d.calendarError);
    if (invalid) return { field: '작성일', reason: invalid.calendarError };
  }
  return null;
}

export function isJournalContentProblem(problem) {
  return (
    problem?.kind === 'invalid-date' ||
    problem?.kind === 'incomplete-end' ||
    problem?.kind === 'journal-content' ||
    Boolean(problem?.date && problem?.suggestion)
  );
}

// Reading and content review are independent. Keep the original problem for step 3.
export function fileReadingStatus(file) {
  const problem = file.problem;
  const recognized = isJournalContentProblem(problem);
  if (!file.error || recognized) return { issues: [], label: '읽기 완료', statusText: '읽기 완료' };
  const detail = String(file.error);
  const reason =
    problem?.kind === 'source-unavailable'
      ? detail
      : /암호|비밀번호|password|encrypted/i.test(detail)
        ? '암호를 해제한 뒤 다시 넣어주세요.'
        : /문자 인식|OCR|이미지 PDF/.test(detail)
          ? '문자를 인식하지 못했습니다. 한글 원본이나 텍스트가 있는 PDF를 넣어주세요.'
          : /시트|헤더|양식/.test(detail)
            ? '실적 표를 찾지 못했습니다. 엑셀 양식을 확인해주세요.'
            : /활동 날짜·시간을 읽지/.test(detail)
              ? '활동 내역을 찾지 못했습니다. 일지 양식을 확인해주세요.'
              : '파일이 정상적으로 열리는지 확인한 뒤 다시 넣어주세요.';
  const issue = {
    person: file.info.person || '파일 확인',
    file: file.file.name,
    category: '읽기 실패',
    text: reason,
  };
  return { issues: [issue], label: '읽기 실패', statusText: '읽기 실패 · ' + reason };
}
