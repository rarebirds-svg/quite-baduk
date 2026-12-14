from pydantic import BaseModel, Field


class SessionCreateRequest(BaseModel):
    nickname: str = Field(min_length=1, max_length=128)


class AccountPublic(BaseModel):
    provider: str
    email: str | None = None
    # 새 대국 화면의 '급수'(AI 상대 기력) 기본값. 아직 고른 적이 없으면 None.
    preferred_rank: str | None = None


class SessionPublic(BaseModel):
    id: int
    nickname: str
    # 앱 셸(Capacitor)용 Bearer 토큰. 세션 생성 응답에만 채워진다.
    token: str | None = None
    # 연동된 외부 계정. 없으면 None (순수 닉네임 세션).
    account: AccountPublic | None = None


class NicknameAvailability(BaseModel):
    available: bool
    reason: str | None = None  # "taken" | "invalid"
