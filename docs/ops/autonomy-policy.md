# 자율성 정책

에이전트는 어떤 액션이든 실행 전에 이 표에서 등급을 확인한다.

| 등급 | 의미 | 해당 액션 |
|---|---|---|
| 🟢 자율 | 실행 후 `state/log/`에 사후 기록 | 헬스체크, 사용통계 리포트, staging 기동·검증, 콘텐츠·SEO 페이지 초안, **글로서리·FAQ 마크다운 콘텐츠 라이브 게시(커밋·`main` push)**, **홈 속보 훅 갱신 라이브 게시(`web/content/news-hook.json`과 보관함 `web/content/news-archive.json` 커밋·`main` push)**, 백업 검증 |
| 🟡 승인 | Telegram 제안 → 사람 승인 후 실행 | prod 승급/배포(launchd 서비스 재시작), 콘텐츠·페이지 라이브 게시(글로서리·FAQ 마크다운 콘텐츠는 제외 — 🟢), `main` 머지, DB 마이그레이션, 의존성 버전업 |
| 🔴 금지 | 에이전트 절대 불가 (사람 전용) | prod 데이터 삭제, 시크릿/`~/.baduk.env`·JWT 로테이션, 유료 인프라 결제, 사용자 PII 개별 열람 |

## 원칙

- 읽기·staging·초안은 자율.
- 라이브를 바꾸는 모든 것은 승인.
- 비가역적인 것은 금지.
- 등급이 모호하면 한 단계 보수적으로(자율→승인, 승인→금지) 처리하고 사람에게 보고한다.

## 승인 절차

🟡 액션은 `runbooks/telegram-protocol.md`의 절차를 따른다 — `state/pending-approvals.md`에
항목 기록 → Telegram 제안 → 답신 도착 시 실행.

## 장애 안전 복구 화이트리스트

아래 동작은 **healthcheck가 감지한 장애에 대응하는 중**, **장애당 1회**에 한해 🟢 자율이다.
장애 맥락 밖에서 prod를 재시작하는 것은 여전히 🟡다 — 이것은 명시적 예외다.

- prod launchd 서비스 재시작 — 프로세스는 떠 있으나 `/api/health` 무응답이거나 다운일 때 `ops/stack.sh restart prod`.
- 디스크 압박 해소 — 보존 정책 초과 백업·오래된 `.run/staging-*.log` 삭제. prod 데이터는 불가.
- staging 스택 재시작 — `ops/stack.sh down staging` 후 `ops/stack.sh up staging`.
- watchdog 감지 잡 1회 재트리거 — `check-staleness.sh`가 stale로 감지한 잡에 대해
  `launchctl kickstart -k gui/$(id -u)/com.inkbaduk.<label>`로 강제 트리거.
  같은 incident에 재시도 후에도 stale이면 🟡로 격상해 사람 승인 요청.
- Claude 인증 만료로 보류된 잡의 재트리거 — `check-auth-recovery.sh`가 인증 회복을 감지한 뒤
  보류 중인 잡을 1회 자동 재트리거하는 것은 같은 화이트리스트 범위다.
  24시간 내 두 번째 인증 실패는 재트리거하지 않고 🟡 격상해 사람 승인 요청.

루프 가드 — 직전 실행에서 같은 대상을 이미 복구했는데 또 실패면 재시도하지 않고 에스컬레이션한다.

## 개발 작업 등급

| 액션 | 등급 |
|---|---|
| GitHub 이슈 생성·라벨링 | 🟢 자율 |
| worktree에서 코드 구현·테스트·커밋 | 🟢 자율 |
| 브랜치 푸시 (feature 패턴: `fix/*`·`feat/*`·`chore/*`·`docs/*`·`test/*`) | 🟢 자율 — `settings.json` allow 목록에 명시 |
| `main` push (글로서리·FAQ 콘텐츠) | 🟢 자율 — content-draft 사이클 (아래 주석) |
| `main` push (코드·설정 변경) | 🟡 승인 — 행위 규범. `settings.json` deny는 해제됨(기계적 차단 없음), 규범으로만 유지 |
| `master`·force push | 🚫 금지 — `settings.json` deny 명시 |
| PR 생성·코멘트 | 🟢 자율 (`gh pr create`·`gh pr comment`는 deny 없음) |
| PR 머지 (= `main` 변경) | 🟡 승인 |

자율 버그 사이클(dev-cycle)은 feature 패턴 브랜치 push·PR 생성까지 자율로 수행하고, 머지만 사람 승인을 받는다.

> **콘텐츠 main push 예외** — content-draft 사이클(`ops/run-content-draft.sh`, `--dangerously-skip-permissions`)은 글로서리·FAQ 마크다운 콘텐츠 파일만 커밋해 `main`에 push하는 것이 🟢 자율이다. news-hook 사이클(`ops/run-news-hook.sh`)도 동일하게 `web/content/news-hook.json`과 주요 뉴스 보관함 `web/content/news-archive.json` 두 파일만 커밋해 `main`에 push하는 것이 🟢 자율이다. 코드·설정 변경의 `main` push·머지는 dev-cycle 포함 여전히 🟡(사람 승인) 규범이다. `settings.json`의 `git push origin main` deny는 제거됐으므로(콘텐츠 자율 게시 흐름을 위해) 이 🟡는 기계적 차단이 아니라 **행위 규범**이다 — 에이전트는 코드·설정 변경을 `main`에 직접 push하지 말고 PR·승인 경로를 따른다.
