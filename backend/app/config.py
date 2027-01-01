import datetime as _dt
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    # Deployment env. "production" turns on stricter defaults
    # (Secure cookies, HSTS, etc.).
    app_env: str = "development"

    db_path: str = "./data/baduk.db"
    katago_bin_path: str = "/usr/local/bin/katago"
    katago_model_path: str = "/katago/models/b18c384nbt-humanv0.bin.gz"
    katago_config_path: str = "/katago/config.cfg"
    katago_human_model_path: str = ""  # optional; when set, adapter passes -human-model
    katago_timeout_sec: int = 60
    katago_mock: bool = False
    # Worker pool size. With Metal on M4, 4 concurrent KataGo subprocesses
    # share one GPU comfortably; raise after profiling if you ever see all
    # four queues backed up at peak. 1 is fine for tests/dev.
    katago_pool_size: int = 4
    cors_origins: str = "http://localhost:3000"

    # Nickname-session auth. Sliding expiry — every request refreshes
    # ``last_seen_at`` (and the cookie), so a session only dies after 90
    # consecutive days without a visit.
    session_ttl_sec: int = 604_800  # 7 days
    session_purge_interval_sec: int = 3600
    # 마지막 착수(없으면 대국 시작) 뒤로 이만큼 수가 없으면 진행 중 대국을 '중단'
    # (abandoned)으로 바꾼다 — 2026-12-13 운영 결정 1시간. 0이면 끈다.
    stale_game_idle_sec: int = 3600
    stale_game_check_interval_sec: int = 300
    # 시간 제한을 넘긴 대국을 찾아 시간패로 끝내는 주기(app/clock_sweeper.py). 0이면 끈다.
    clock_check_interval_sec: int = 30
    # 어드민이 아닌 사용자(손님 포함)에게 대국 한 판마다 무료로 주는 AI 찬스(힌트) 횟수.
    # 이를 넘으면 계정의 사용권(app/entitlements.py)에서 차감한다.
    ai_chance_free_per_game: int = 3
    # 예상 형세 대국당 무료 횟수(AI 찬스와 따로 센다). 넘으면 같은 사용권에서 차감.
    estimate_free_per_game: int = 3
    # 관리자 관전 형세판단 전용 엔진 — 이만큼 안 쓰면 내려서 메모리를 돌려준다.
    admin_analysis_idle_sec: int = 600
    # When unset, cookie_secure is True in production and False otherwise.
    # Explicit `COOKIE_SECURE=true|false` always wins.
    cookie_secure_override: bool | None = None
    # Cookie SameSite policy for the session cookie. Defaults to "lax"
    # for browser-only deployments; set to "none" when serving Capacitor
    # WebViews (cross-origin for the same product). The cookie is always
    # HttpOnly + (in production) Secure.
    cookie_samesite: Literal["lax", "strict", "none"] = "lax"
    nickname_min_len: int = 2
    nickname_max_len: int = 32

    # When True, trust the ``CF-Connecting-IP`` header for client IP
    # identification (rate limiting, audit logging). Set this only when the
    # FastAPI process is reachable exclusively through Cloudflare (e.g. via
    # cloudflared tunnel) — otherwise a client can spoof the header.
    # ``X-Forwarded-For`` is never trusted: it is too easy for clients to set.
    cf_trusted_proxy: bool = False

    # Google Search Console API. 미설정 시 GSC 연동은 꺼진 상태로 동작.
    gsc_property_url: str = ""          # env: GSC_PROPERTY_URL (예: sc-domain:inkbaduk.com)
    gsc_service_account_json: str = ""  # env: GSC_SERVICE_ACCOUNT_JSON (키 파일 경로)

    # 구글 간편 계정 연동(옵트인). client_id/secret이 비어 있으면 기능 전체가 꺼진다.
    google_client_id: str = ""
    google_client_secret: str = ""
    # 구글 콘솔에 등록한 콜백 URL. 비우면 public_base_url + /api/auth/google/callback.
    google_redirect_uri: str = ""
    # 사용자에게 보이는 사이트 주소(예: https://inkbaduk.com). 로그인 뒤 돌아올 곳.
    public_base_url: str = ""
    # 같은 사이트를 여러 호스트로 서비스할 때(예: inkbaduk.com,www.inkbaduk.com) 쉼표로 나열.
    # 요청 호스트가 여기 있으면 그 호스트(https)로 콜백·복귀해 state·세션 쿠키가 어긋나지 않는다.
    # 구글 콘솔에는 호스트마다 https://<호스트>/api/auth/google/callback 을 등록한다.
    google_hosts: str = ""
    # 이 시각(ISO 8601, 시간대 포함 권장) 전에는 키가 있어도 연동을 끈다. 개인정보처리방침
    # 시행일에 맞춰 재시작 없이 켜기 위함. 비우면 제한 없음. 예: 2026-12-17T00:00:00+09:00
    google_enabled_from: str = ""
    # 어드민으로 인정할 구글 계정 이메일(쉼표 구분, 대소문자 무시). 이 이메일로 구글 연동한
    # 세션은 닉네임과 무관하게 어드민이다. 운영값은 ~/.baduk.env에만 둔다.
    admin_emails: str = ""

    @property
    def google_enabled(self) -> bool:
        if not (self.google_client_id and self.google_client_secret):
            return False
        if self.google_enabled_from:
            start = _dt.datetime.fromisoformat(self.google_enabled_from)
            if start.tzinfo is None:
                start = start.replace(tzinfo=_dt.UTC)
            if _dt.datetime.now(_dt.UTC) < start:
                return False
        return True

    @property
    def admin_email_set(self) -> set[str]:
        return {e.strip().lower() for e in self.admin_emails.split(",") if e.strip()}

    @property
    def google_host_list(self) -> set[str]:
        return {h.strip().lower() for h in self.google_hosts.split(",") if h.strip()}

    @property
    def google_redirect(self) -> str:
        if self.google_redirect_uri:
            return self.google_redirect_uri
        return f"{self.public_base_url.rstrip('/')}/api/auth/google/callback"

    @property
    def is_production(self) -> bool:
        return self.app_env.lower() == "production"

    @property
    def cors_origins_list(self) -> list[str]:
        """Parsed `cors_origins` tolerant of whitespace around commas and
        empty segments. ``" http://a , http://b ,"`` → ``["http://a", "http://b"]``.
        """
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def cookie_secure(self) -> bool:
        if self.cookie_secure_override is not None:
            return self.cookie_secure_override
        return self.is_production


settings = Settings()
