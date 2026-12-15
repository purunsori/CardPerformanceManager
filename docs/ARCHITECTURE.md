# 구조

팀 저녁식대 계산기는 월별 카드 집계와 분리한다. 독립 화면에서 브라우저 로컬 저장소에 입력을 자동 저장하고 도메인에서 정수 연산으로 계산한다. 네트워크 없이 계산, 저장 및 클립보드 복사를 사용할 수 있다.

백업 생성은 단일 읽기 트랜잭션으로 읽고, 복원은 안전 사본 생성·검증과 적용을 하나의 쓰기 트랜잭션으로 수행한다. 서비스 워커는 `prompt` 방식으로 등록하며, 강제 새로고침 없이 대기 중인 워커를 사용자가 승인한 뒤 적용한다.

React + TypeScript + Vite + Tailwind CSS + Dexie/IndexedDB + PWA. 서버/로그인/외부 분석 SDK 없음. UI, 도메인 계산, 저장소 계층 분리. Vitest, Playwright. 안정 버전 선택 후 lockfile 커밋. GitHub Pages 하위 경로에 맞춘 base, hash routing, service worker scope 설정. 최초 온라인 설치 이후 오프라인 사용. 앱 업데이트 시 DB 보존. 오류 표시 및 저장 실패 처리. 금액은 안전한 정수 범위로 제한하고 합계 오버플로 검증. 한국어 UI, Asia/Seoul 월 기준.
