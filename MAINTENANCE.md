# Activity Log 유지보수 가이드

## 처음 실행할 때

Node.js 24, npm, Chrome을 준비합니다. 저장소 루트에서 `npm ci --ignore-scripts` 후 `npm run verify`를 실행합니다. 빌드된 사이트를 직접 볼 때는 `python -m http.server 8766 --bind 127.0.0.1 --directory _site`를 사용합니다. [로컬 미리보기](http://127.0.0.1:8766/)에서 가상 명단으로 확인합니다.

## 변경할 위치

| 담당 기능 | 파일 |
| --- | --- |
| 화면 전환, 상태, 저장, 파일 처리 연결 | app.mjs |
| 팝업, 문의, DOM 공통 처리 | ui/details.mjs, ui/support.mjs, ui/dom.mjs |
| 제출 검토 화면과 교체 처리 | submission.mjs |
| 파일 읽기, 대기열, 이미지 PDF | journal-reader.mjs, upload-queue.mjs, pdf-ocr.mjs, pdf-boxes.mjs |
| 공통 업무 API | core.mjs |
| 날짜, 한글, 엑셀, 파일 분류 | domain/dates.mjs, hwp.mjs, excel.mjs, files.mjs |
| 제출, 이월, 대조 및 오류 판단 | domain/roster.mjs, monthly.mjs, reconcile.mjs, review.mjs, reading.mjs |
| 활동비와 최종 출력 | domain/fees.mjs, output.mjs, post.mjs, convert.mjs |
| 디자인 | tokens.json, tokens.css, style.css, pages.css, home.css, responsive.css |

화면에서는 core.mjs의 공개 함수를 사용합니다. domain 내부에서는 필요한 모듈만 직접 가져옵니다. DOM과 브라우저 저장소에 접근하지 않습니다. 업로드 원본, 실제 명단, OCR 텍스트, 실제 사용자 화면을 저장소에 넣지 않습니다.

## 회귀 검사

- `npm run format`은 직접 관리하는 JS와 CSS를 정리합니다. 외부 라이브러리는 수정하지 않습니다.
- `npm run check`는 정적 검사, 서식, 구문, 단위 및 회귀 검사를 실행합니다. 결과는 test-results/quality-last-run.json에 남습니다.
- `npm run build`는 tools/site.json에 등록된 코드와 자산만 _site에 복사합니다. 새 모듈은 source에 추가합니다. 외부 자산 변경 시 출처와 라이선스를 확인하고 해당 파일의 SHA-256만 갱신합니다. 이전 파일이 남아 빌드가 실패하면 _site 내용을 확인한 뒤 생성물만 정리합니다.
- `npm run browser`는 빌드 결과를 임시 로컬 서버와 격리된 Chrome에서 검사합니다. 가상 입력을 사용하고 다운로드와 복사를 가로챕니다. 실제 Excel에서 열기, 한글 글꼴 대체, 스캔 품질별 인식률은 별도로 확인합니다.
- `npm run verify`는 check, build, browser 순서로 실행합니다. 새 버전에서 기존 파일과 이월분을 혼합하지 않도록 개인 월별 파일과 승인 후 통합 출력을 각각 확인합니다.

## 배포 및 복구

이 변경을 원격에 반영한 이후에만 새 절차가 적용됩니다. 기존 운영 이력은 그대로 보존합니다. 검토용 브랜치에서 변경 내역과 검사 결과를 확인하고 승인 후 main에 병합합니다. 일반 푸시로는 새 워크플로가 배포되지 않습니다. 릴리스가 승인되면 GitHub Actions에서 Activity Log를 main 대상으로 수동 실행합니다. 검증에 성공한 동일 산출물만 Pages에 전달됩니다.

배포 후 실제 버전과 5단계 동작을 확인한 다음 해당 커밋에 버전 태그를 붙입니다. 문제가 있으면 마지막 검증 버전에서 필요한 앱 파일을 복원하는 변경을 새로 만들고 같은 검증 절차를 거칩니다. 과거 워크플로와 압축 파일을 통째로 복구하거나 브랜치를 강제로 덮어쓰지 않습니다. v2.5.3은 복구 기준으로 로컬에만 만든 태그입니다.

## 이미지 PDF와 Windows Excel 추가 검사

1. `npm run verify`로 검사와 빌드를 마칩니다.
2. `node tools/browser.mjs --ocr --excel`로 일반·저대비·쪽 번호·표 스캔을 가상 데이터로 생성하고 활동일, 시작·종료 시간, 작성일을 대조합니다. 표는 두 번 측정하며 시간은 OCR 엔진 초기화를 제외한 참고값입니다. 브라우저가 내보낸 가상 실적 파일은 배포 경로 밖의 test-results/synthetic-export.xlsx에 저장됩니다.
3. 직전 단계가 성공하면 Windows Excel 설치 환경에서 `pwsh -NoProfile -File tools/check-excel.ps1`을 실행합니다. 자동화용 Excel에서 읽기 전용으로 열어 복구 모드, 앞자리 0, 정렬, 이월 및 수정 반영을 검사합니다. 인터넷에서 받은 파일의 제한된 보기와 개별 PC 보안 설정은 검사 대상에서 제외됩니다.
