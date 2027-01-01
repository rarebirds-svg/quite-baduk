# Changelog

## [Unreleased]

### Added
- 대국 시간 제한 — 기본시간(9줄 5분·13줄 10분·19줄 20분, 시작할 때 빠르게 절반/보통/느긋하게 2배 선택) + 초읽기 30초 3회. 시계는 사용자 차례에만 서버 시각으로 흐르고(`app/core/clock.py`), 탭을 닫아도 30초 주기 정리 루프(`app/clock_sweeper.py`, `CLOCK_CHECK_INTERVAL_SEC`)가 시간패(`W+T`/`B+T`)로 끝낸다. 시간패는 일반 패배처럼 통계에 들어가고, 사용자가 한 수도 두지 않은 대국은 승패 없이 `abandoned`. 어드민 대국은 서버가 무제한으로 만든다. 마이그레이션 0025 (`games.time_control`, `clock_*`), 기존 대국은 시계 없이 1시간 무착수 규칙만 적용.
- 이미 끝난 대국에 다시 접속하면 WebSocket이 `game_over`를 보내 진행 중처럼 보이지 않는다.
- 어드민 구글 연동 회원 현황 (`/admin/members`, `GET /api/admin/members`) — 닉네임·이메일·연동일·최근 접속과 대국·승패·AI 찬스 사용권 잔여와 요약 수치. 전체 이메일은 `ADMIN_EMAILS`에 등록된 구글 계정으로 연동한 어드민에게만 보이고, 닉네임으로 들어온 어드민에게는 서버가 가린 값을 준다.
- 개인정보처리방침 개정 사전 공지 — 시행일 2026-12-13(12-17에서 앞당김). 상단 공지 띠(`components/PolicyNotice.tsx`, 닫으면 다시 안 뜸, 12/31까지)와 방침 페이지 상단 "개정 안내" 상자, 시행일 표기.
- 구글 연동 시작 시각 `GOOGLE_ENABLED_FROM`(그 전엔 키가 있어도 꺼짐, 재시작 없이 켜짐) · 여러 호스트 지원 — `GOOGLE_HOSTS`(쉼표 목록)에 든 호스트로 들어오면 콜백·복귀를 그 호스트로 한다. inkbaduk.com·www·baduk.poporyfamily.com이 각각 서비스돼 쿠키가 호스트별이라, 고정 콜백이면 state 불일치로 연동이 실패했다.
- 구글 계정 연동 노출 — 대국이 끝난 직후와 전적 화면에 "이 대국, 계속 보관할까요?" 카드(`components/SaveGamesNudge.tsx`)를 띄워 닉네임 세션 이용자에게 연동을 권한다. 연동 후엔 원래 보던 화면으로 돌아와 결과를 알린다. 기능 켜짐 여부 조회는 `lib/hooks/useGoogleLink.ts`로 한 번만 한다. 개인정보처리방침에 선택 연동 시 받는 항목(Google ID·이메일·이름), 보관, Google OAuth 이동, 필수 쿠키 목록을 반영했다.
- 영어 용어사전 51항목·FAQ 20항목 (`web/content/en/<kind>/<slug>.md`, 한국어와 같은 slug). `/en/glossary`·`/en/faq`가 영어 본문·제목·메타를 내고, 본문 내부 링크는 `/en` 경로로 바뀐다. 영어판 파일이 없는 항목(자동 게시 잡이 새로 올린 한국어 글 등)은 한국어로 폴백하고 canonical을 한국어 URL로 둔다. 영어 인덱스의 머리글자 필터는 초성 대신 알파벳.
- 프로 기보 기사명·기전명 인코딩 깨짐(UTF-8을 Latin-1로 읽은 mojibake)을 화면 단계에서 복구(`lib/proLocale.repairMojibake`) — 운영 DB 26건이 아직 깨진 채 저장돼 있어 `scripts/repair_pro_mojibake.py` 실행 전에도 바르게 보이도록. 이름 없이 흑/백만 적힌 옛 기보는 영어판에서 Black/White로 표시.
- URL 기반 다국어 — 영어판을 `/en/…` 경로로 제공한다(`web/middleware.ts`가 접두사를 떼어 같은 라우트로 rewrite). `<html lang>`·canonical·hreflang(ko/en/x-default=en)·OG locale이 요청 언어를 따르고, 사이트맵에 영어 URL과 `xhtml:link` 대안을 싣는다. 처음 온 비한국어권 브라우저는 `/en`으로 이동(로봇 제외), 언어 전환은 `locale` 쿠키로 기억한다. 본문이 아직 한국어뿐인 용어사전·FAQ·이 달의 명국·테마는 영어판 색인에서 제외(`lib/i18n/paths.ts`의 `hasEnglishVersion`).
- 입문 퍼널 측정 — 어드민 방문 통계 화면에 "방문 → 세션 시작 → 첫 착수 → 완주 → 재방문" 표(전체·언어별·국가별)를 추가했다 (`GET /api/admin/funnel?days=`, `app/core/analytics/funnel.py`, `components/admin/FunnelTable.tsx`). 세션 이력에 국가·언어(locale 쿠키 우선, 없으면 Accept-Language)·마지막 활동 시각을, 대국에 시작 세션 이력 id를 기록한다. 마이그레이션 0021 (기존 데이터는 가능한 범위에서 역채움).
- Capacitor 8 Android 앱 셸 (`web/android/`) — 기존 Next.js 웹앱을 네이티브 WebView로 감싼 모바일 클라이언트.
  - Bearer 토큰 인증 (`lib/sessionToken.ts`, Capacitor Preferences) — HttpOnly 쿠키와 병행; 웹 브라우저는 쿠키, 앱은 Bearer.
  - 정적 export 빌드 스크립트 (`web/scripts/build-app.sh`): `BUILD_TARGET=app`으로 `output:"export"` 전환, 웹 전용 라우트 임시 제외 후 `web/out` 생성.
  - 쿼리 진입점 라우트 헬퍼 (`lib/routes.ts`): 동적 세그먼트 대신 `/game/play?id=` 등 쿼리스트링 방식으로 네이티브 내비게이션.
  - 오프라인 배너 (`components/AppShellBridge.tsx`): 네트워크 단절 시 인라인 안내 표시.
  - 착수 햅틱: 착수 성공 시 Capacitor Haptics로 짧은 진동 피드백.
  - 앱 셸 환경에서 후원 링크 숨김 (`IS_APP_SHELL` 감지).
- CI 잡 `app-shell-build` 추가: `npm ci` + `bash scripts/build-app.sh` — 정적 export 가능 여부를 PR마다 검증.
- 착수 확인(2단계) 옵션 — 설정 › 착수 방식 (자동 / 한 번에 착수 / 확인 후 착수). 자동은 터치 기기(`pointer: coarse`)에서만 확인 단계를 두며, 가착수는 반투명 돌로 표시되고 같은 자리 재탭 또는 착수 버튼으로 확정한다 (`store/movePrefStore.ts`, `components/MoveConfirmToggle.tsx`).
- 착수음 토글을 대국 사이드바와 설정 화면에 노출 (`components/SoundToggle.tsx`) — 기존엔 복기 모달에만 있었다.
- 레전드 기사 인트로 카드 (`components/PersonaIntro.tsx`) — 첫 수 전에 기사 이름·국기·전성기·한 줄 소개를 보여준다.
- 비활성 계가 버튼에 툴팁 — 종반 감지 전에는 언제 열리는지 안내한다.
- 전적·기보 일괄 백업 — `GET /api/games/export`가 세션의 모든 대국을 SGF 파일 + `games.json` 요약으로 묶은 zip을 내려준다. 전적 화면 "모든 대국" 옆 버튼으로 노출. 닉네임 세션이 7일 뒤 사라져도 기보를 스스로 보관할 수 있다.
- 급수 문답이 판 크기도 함께 추천·적용 — "처음이에요"·"규칙은 알아요"·"작은 판 위주"는 9×9, 나머지는 19×19 (`components/RankAdvisor.tsx`의 `ADVISOR_PRESETS`).
- 상단 GNB에 용어사전(md 이상)·FAQ(닉네임 메뉴) 링크 추가 — 푸터에만 있던 입문·검색 유입 자산을 위로 올렸다. 앱 셸에서는 웹 전용 라우트라 숨긴다.
- 홈 랜딩 "오늘의 한 수" 프리뷰 카드 (`components/editorial/DailyPreviewCard.tsx`) — 오늘 문제의 판·차례·주제·난이도를 보여주고 `/daily`로 보낸다.
- 대국 종료 후 결과 공유 (`components/ResultShare.tsx`) — 1200×630 결과 카드 PNG 저장(모바일은 공유 시트, `lib/resultCard.ts`), 10수 이상 대국은 관전 링크 복사·기기 공유·X 공유.
- 레전드 기사 한마디 (`lib/personaComment.ts`) — AI 착수 직후 첫 수·따냄·우세·열세·주기(20수) 트리거에 맞춰 기사별 카피(19인 × 5트리거 × 2줄, ko/en `game.personaLines`)를 상대 캡션에 8초간 띄운다. 최소 8수 간격, 같은 트리거 연속 반복 금지. 설정 › 기사 인트로·코멘트로 인트로 카드와 함께 끌 수 있다.
- 구글 간편 계정 연동(옵트인) — 닉네임 세션은 그대로 두고 `GET /api/auth/google/start` → 콜백에서 세션과 그 대국들을 `accounts` 행에 귀속한다. 다른 기기·7일 만료 뒤에는 첫 화면 "Google로 이어하기"로 새 세션을 만들면 예전 대국이 그대로 보인다(소유권 판정 `app/ownership.py`: 세션 일치 OR 계정 일치). 설정 › 계정 연동에서 연동·해제. `GOOGLE_CLIENT_ID`/`SECRET`이 비어 있으면 기능 전체가 꺼진다. 마이그레이션 0020 (`accounts`, `sessions.account_id`, `games.account_id`).

### Changed
- 어드민 콘솔의 개수 표기에 천 단위 콤마를 붙임 — 콘솔 요약·필터·세션 표·쪽 번호, 방문 통계·퍼널, 회원 현황, 세션 상세 요약, 통계 차트·하루 평균, 기보 업로드 결과. 대국 번호(`#id`)는 식별자라 그대로 둔다.

### Fixed
- AI가 너무 일찍 기권하던 문제 — 자동 기권 기준이 19줄 38수·10집차부터여서 50수, 105수에도 돌을 거뒀다. `katago/config.cfg`의 기권 기준에 맞춰 판 면적의 40%(19줄 145수·13줄 68수·9줄 33수) 이상 두고 40집(13줄 25집, 9줄 15집) 이상 뒤진 상태가 AI 차례 7번 연속일 때만 기권한다.
- 추천 수 표시 가독성 — AI 찬스·복기·학습 모드·일일 챌린지의 판 위 번호를 옅은 점선 원 대신 채운 원과 굵은 흰 글자로 바꾸고 글자를 키웠다(`components/Board.tsx`). 색은 화면 다크 모드를 따라가지 않게 고정해 밝은 판 위에서 연녹색으로 묻히던 문제를 없앴다. 돌이 있는 자리에서는 돌 테두리가 보이도록 작게 그린다. 추천 수 목록의 번호도 같은 모양으로 맞췄다.
- 마이그레이션 누락 장애(OPS-20260907-01) 재발 방지 — `deploy/run_local_prod.sh`가 uvicorn 기동 전 `alembic upgrade head`를 실행하고, `GET /api/health`가 `migrations: {current, head, pending}`를 노출하며 누락 시 `status: degraded`로 내려간다. 기동 시에도 `schema.migrations_pending` 에러 로그를 남긴다 (`app/schema_status.py`).
- 같은 대국을 두 탭에서 열면 두 탭이 서로의 WebSocket을 1.5초마다 밀어내던 핑퐁 차단 — `SESSION_REPLACED`를 받은 탭은 재연결을 멈추고 "이 탭에서 이어두기" 버튼으로만 다시 붙는다. 오해를 부르던 "세션이 종료됐습니다" 문구도 연결 교체 안내로 교체.
- 사용자 기권 후 결과 줄이 `결과:`로 비던 문제 — 기권 응답의 `result`(`W+R`/`B+R`)를 화면에 반영.
- 첫 대국 힌트 코치마크와 30초 장고 프롬프트가 동시에 쌓이던 문제 — 코치마크가 닫힌 뒤에만 장고 타이머를 돌린다.
- 상단 테마·언어 토글의 접근성 이름이 `Theme: undefined`/영문 하드코딩이던 문제 — i18n 라벨로 교체.
- 프로 기보 기사명 인코딩 깨짐(`åœ‹æ ¾è ¡`) — `parse_pro_sgf`가 CA[] 없는 SGF를 ISO-8859-1로 읽던 sgfmill 기본값을 UTF-8로 고정하고, 주간 CWI 인제스트·시드·관리자 업로드가 HTTP 헤더 charset 대신 바이트를 직접 디코드(`decode_sgf_bytes`). 기적재 행은 `python -m scripts.repair_pro_mojibake`(`--dry-run` 지원)로 복구.

## [0.3.0] - 2026-06-06

### Added
- Public learning layer, browsable without an account:
  - Pro game library — 911 SGF records (625 masterpieces, 286 world-final games) with per-game
    analysis, themed collections, and a deterministic monthly "masterpiece" pick.
  - Daily challenge — 420 GoGameGuru puzzles with a daily deterministic pick and a random mode.
  - Glossary and FAQ — markdown articles with board diagrams and images.
  - Spectating — watch in-progress AI games and replay finished ones; pro games expose SEO metadata
    and a dynamic sitemap.
- Editorial Hardcover design system — paper/ink/oxblood/gold/moss tokens, serif/sans/mono
  typography, shadcn-based UI primitives, and custom editorial primitives.
- Admin console — sessions, login history, stats, and pro-game upload/management.
- Autonomous operations — launchd-scheduled agents for backups, content drafting, pro-game ingest,
  a health watchdog, and an orchestrator; plus a Cloudflare Workers external health monitor.
- Phase B single-node hardening — machine-restart recovery and hung-process auto-correction.

### Changed
- Authentication is now ephemeral nickname-only sessions (opaque random token in an HttpOnly cookie,
  1-hour idle TTL); email/password login removed.
- Dark mode migrated to `next-themes` (class-based) with full token coverage.
- Version bumped to 0.3.0 across `backend/pyproject.toml` and `web/package.json`.

### Notes
- The end-to-end (Playwright) job is temporarily disabled in CI pending a rewrite for the
  nickname-only flow.

## [0.2.0] - 2026-04-18

### Added
- 9×9 and 13×13 board sizes selectable at new-game time (default 19×19).
- Handicap tables extended to 9×9 (2–5 stones) and 13×13 (2–9 stones).

### Changed
- `Board` now carries its `size` as an instance attribute; `BOARD_SIZE` module constant removed from public API.
- `games.board_size` column added; `sgf_coord.gtp_to_xy` / `xy_to_gtp` take an explicit `size` argument.

### Removed
- Legacy 19×19-only DB schema. The 0002 migration drops and recreates `games`, `moves`, `analyses`.

## [0.1.0] - 2026-04-18

Initial release — MVP.

### Features
- Web-based Go board (19x19 SVG)
- Account system (email + password, JWT HttpOnly cookie)
- Rank selection: 18k, 15k, 12k, 10k, 7k, 5k, 3k, 1k, 1d, 3d, 5d, 7d (KataGo Human-SL model)
- Handicap games: 2–9 stones, Korean rules (komi 0.5)
- Even games: komi 6.5
- In-game actions: move, pass, resign, undo (2 plies), hint (top-3 winrate)
- Automatic rule enforcement: ko, suicide, capture
- Territory scoring (Korean rules)
- Game review: move-by-move replay + position analysis (winrate, top moves, ownership)
- SGF export (download)
- Personal history and stats
- i18n: Korean and English
- Dark mode
- Single-session policy per game (WebSocket)
- Auto-restart of KataGo subprocess with state replay
- Daily SQLite backup with 30-day rolling retention

### Architecture
- Frontend: Next.js 14 (App Router, TypeScript, Tailwind)
- Backend: FastAPI (Python 3.11, SQLAlchemy 2, Alembic, Pydantic v2)
- AI engine: KataGo v1.15.3 (Eigen CPU build) + `b18c384nbt-humanv0` model
- Database: SQLite with WAL
- Real-time: WebSocket
- Deployment: Docker Compose (web + backend + backup services)

### Quality
- 170 backend tests (pytest), Rules Engine 100% line coverage
- 8 frontend tests (Vitest)
- 5 end-to-end scenarios (Playwright)
- 5-agent parallel code review — see `docs/QUALITY_REPORT.md`

### Known Limitations
- No time controls (byoyomi, Fischer)
- No user-vs-user games
- No social login / OAuth
- No admin console
- Rate limiting only on login/signup (not on move/analyze endpoints)

See `docs/QUALITY_REPORT.md` for the full list of open recommendations.

[0.3.0]: https://github.com/rarebirds-svg/quite-baduk/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/rarebirds-svg/quite-baduk/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/rarebirds-svg/quite-baduk/releases/tag/v0.1.0
