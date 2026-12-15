# 카드 실적 관리 (Card Performance Manager)

개인용 신용카드 월별 실적 관리 PWA입니다. 카드 발급·결제 기능은 없으며, 모든 데이터는
브라우저 IndexedDB에만 저장됩니다. 서버·로그인·외부 분석 SDK를 사용하지 않습니다.

## 주요 기능

- 카드 등록/수정/보관(삭제): 카드명, 할인율(0~100%, 0.1 단위), 월 목표 실적, 필수/선택, 표시 순서
- 메인 화면: 월 표시, 전체/필수/선택 목표·누적·잔액·완료 카드 수, 카드별 진행률
  - 메인 화면에는 사용금액 입력 기능이 없습니다.
- 카드 상세: 숫자 입력 + 숫자 키패드 + `+1/3/5/10만원` 버튼, 사용 내역 수정/삭제
- 계산: 누적 = 해당 월 인정금액 합계, 잔액 = `max(0, 목표 - 누적)`,
  완료 = 누적 ≥ 목표, 전체 잔액은 카드별 잔액의 합(초과분 상쇄 없음)
- 한국 시간(Asia/Seoul) 기준 월 자동 전환, 대상 연·월 확인 후 수동 새 달 시작, 실수로 시작한 새 달 취소
- 이전/다음 달 이동과 이번 달 바로가기, 이전 달에서도 사용금액 등록·수정·삭제(월별 독립)
- 정기 결제 항목: 등록 카드별로 항목을 관리하고, 선택한 달에 완료하면 실제 금액이 카드 사용 내역과 실적에 반영됩니다.
- 팀 저녁식대 계산기(설정 → 부가 기능): 단가·팀비와 팀원·그룹장·외주 인원으로 회식 금액을 즉시 계산하고 보고용 텍스트를 복사합니다. 마지막 입력은 월과 관계없이 자동 저장됩니다.
- 필수(파랑)·선택(주황) 색상 구분, 완료 초록 배지, 메인·상세 동일 체계 및 다크 모드 대응
- JSON 백업/복원(버전·필드·참조·중복·금액 검증, 단일 트랜잭션 교체)
- 다크 모드, 모바일 우선 UI, 오프라인 실행(PWA)
- 설정에서 글자 크기를 기본(100%), 크게(115%, 초기 선택), 매우 크게(130%) 중에서 선택할 수 있습니다. 선택값은 기기에 저장되어 재실행과 업데이트 후에도 유지됩니다.

## 개발

Node.js 22 이상과 npm이 필요합니다.

```bash
npm install
npm run dev        # 개발 서버 (루트 경로)
npm run typecheck  # TypeScript 검사
npm run lint       # ESLint
npm test           # Vitest 단위/통합 테스트
npm run build      # production 빌드 (dist)
npm run preview    # 빌드 결과 미리보기 (http://localhost:4173/CardPerformanceManager/)
```

E2E 테스트(Playwright, Chromium)는 production 빌드를 preview 서버로 띄워
`/CardPerformanceManager/` 하위 경로에서 실행합니다.

```bash
npx playwright install chromium
npm run test:e2e
```

## 배포 (GitHub Pages)

- Vite `base`는 `vite.config.ts`의 `PRODUCTION_BASE`(`/CardPerformanceManager/`)입니다.
  저장소 이름을 바꾸면 이 값을 함께 바꿉니다.
- `.github/workflows/deploy.yml`이 `main` 브랜치 push 시 lint, typecheck, test, build 후
  GitHub Pages로 배포합니다. 최초 1회 저장소 Settings → Pages → Source를
  "GitHub Actions"로 설정해야 합니다.
- 실제 배포 실행은 사용자 승인 후 진행합니다.

## 데이터와 백업

- 데이터는 이 브라우저의 IndexedDB에만 저장됩니다. 브라우저 데이터를 삭제하면 복구할 수
  없으므로 설정 화면에서 정기적으로 백업하세요.
- 백업 파일에는 실제 금융 데이터가 포함되므로 저장소에 커밋하지 마세요.
  `.gitignore`에 백업 파일 패턴이 등록되어 있습니다.
- 백업 v3에는 정기 결제 항목·월별 완료 이력과 팀 저녁식대 계산기 입력값이 포함됩니다. 기존 v1·v2 백업을 복원하면 현재 계산기 입력값은 유지됩니다.
- 금액은 1원 이상 999,999,999원 이하의 안전한 정수만 허용합니다.

## 테스트 구성

- `src/domain/*.test.ts`: 금액/월/집계 계산, 안전 정수 범위, 한국 월 경계
- `src/db/*.test.ts`: 카드/월/내역 저장소, 정기 결제 연동, 월별 독립 편집, 새 달 시작·취소, 백업 왕복·검증·실패 롤백
- `src/screens/*.test.tsx`, `src/screens/AppFlow.test.tsx`: 화면 통합 테스트
- `e2e/app.spec.ts`: 모바일 뷰포트, 하위 경로, 메인 입력 없음, 숫자 입력/키패드,
  새로고침 영속성, 새 달 시작·취소와 이전 달 편집·월 이동, 정기 결제 완료·취소, 백업/복원, 계산기 오프라인 입력·복사와 앱 오프라인 실행
