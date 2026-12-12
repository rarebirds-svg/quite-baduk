# CWI 자동 수집 스크립트의 단위 테스트.
from __future__ import annotations

import httpx
import pytest
from sqlalchemy import func, select

from app.models import ProGame
from scripts.ingest_cwi_weekly import (
    crawl_sgf_links,
    extract_sgf_links,
    extract_sgf_links_with_year,
    extract_subdir_links,
    is_cwi_url,
    max_year,
    newest_first,
)


@pytest.fixture(autouse=True)
def _no_page_delay(monkeypatch):
    import scripts.ingest_cwi_weekly as mod
    monkeypatch.setattr(mod, "PAGE_DELAY_SEC", 0)


def test_is_cwi_url_allows_cwi():
    assert is_cwi_url("https://homepages.cwi.nl/~aeb/go/games/foo.sgf") is True
    assert is_cwi_url("http://homepages.cwi.nl/~aeb/go/games/sub/bar.sgf") is True


def test_is_cwi_url_rejects_others():
    assert is_cwi_url("https://gokifu.com/foo.sgf") is False
    assert is_cwi_url("https://example.com/foo.sgf") is False
    assert is_cwi_url("https://homepages.cwi.nl/other/path.sgf") is False
    assert is_cwi_url("file:///etc/passwd") is False


def test_extract_sgf_links_returns_absolute_cwi_urls():
    html = (
        '<html><body>'
        '<a href="games/foo.sgf">foo</a>'
        '<a href="bar.html">bar</a>'
        '<a href="baz.sgf">baz</a>'
        '<a href="https://evil.com/danger.sgf">danger</a>'
        '</body></html>'
    )
    base = "https://homepages.cwi.nl/~aeb/go/games/"
    links = extract_sgf_links(html, base)
    assert "https://homepages.cwi.nl/~aeb/go/games/games/foo.sgf" in links
    assert "https://homepages.cwi.nl/~aeb/go/games/baz.sgf" in links
    assert all(is_cwi_url(u) for u in links)
    assert "https://evil.com/danger.sgf" not in links
    assert not any(u.endswith(".html") for u in links)


def test_extract_subdir_links_returns_cwi_dirs_only():
    html = (
        '<html><body>'
        '<a href="games/Agon/">Agon</a>'
        '<a href="?C=N;O=A">sort</a>'
        '<a href="/~aeb/go/">parent</a>'
        '<a href="foo.sgf">file</a>'
        '<a href="https://evil.com/x/">evil</a>'
        '</body></html>'
    )
    base = "https://homepages.cwi.nl/~aeb/go/games/"
    dirs = extract_subdir_links(html, base)
    assert dirs == ["https://homepages.cwi.nl/~aeb/go/games/games/Agon/"]


_BASE = "https://homepages.cwi.nl/~aeb/go/games/"


def _tree_handler():
    pages = {
        _BASE: '<a href="games/sub1/">sub1</a><a href="top.sgf">t</a>',
        _BASE + "games/sub1/": (
            '<a href="deep/">deep</a><a href="a.sgf">a</a><a href="../">up</a>'
        ),
        _BASE + "games/sub1/deep/": '<a href="b.sgf">b</a>',
    }
    def handler(request):
        url = str(request.url)
        if url in pages:
            return httpx.Response(200, text=pages[url])
        if url.endswith(".sgf"):
            return httpx.Response(200, text="(;FF[4]SZ[19];B[pd])")
        return httpx.Response(404)
    return handler


@pytest.mark.asyncio
async def test_crawl_finds_nested_sgfs():
    async with httpx.AsyncClient(transport=httpx.MockTransport(_tree_handler())) as http:
        links = await crawl_sgf_links(http, _BASE, max_depth=4, max_pages=50)
    assert _BASE + "top.sgf" in links
    assert _BASE + "games/sub1/a.sgf" in links
    assert _BASE + "games/sub1/deep/b.sgf" in links


@pytest.mark.asyncio
async def test_crawl_respects_max_depth():
    async with httpx.AsyncClient(transport=httpx.MockTransport(_tree_handler())) as http:
        links = await crawl_sgf_links(http, _BASE, max_depth=1, max_pages=50)
    assert _BASE + "games/sub1/a.sgf" in links
    assert _BASE + "games/sub1/deep/b.sgf" not in links


@pytest.mark.asyncio
async def test_crawl_respects_max_pages():
    async with httpx.AsyncClient(transport=httpx.MockTransport(_tree_handler())) as http:
        links = await crawl_sgf_links(http, _BASE, max_depth=4, max_pages=1)
    assert links == [_BASE + "top.sgf"]


def test_extract_sgf_links_with_year_prefers_url_then_line_then_page():
    base = "https://homepages.cwi.nl/~aeb/go/games/games/Judan/64/"
    html = (
        "<h1>64th Judan (2025-2026)</h1>\n"
        '<a href="../Title/Jud-2026-5.sgf">5</a> 2024-01-01\n'
        '2025-11-06 <a href="1.sgf">1</a> Kyo Kagen\n'
        '<a href="prelim.sgf">p</a>\n'
    )
    got = extract_sgf_links_with_year(html, base)
    assert got == {
        "https://homepages.cwi.nl/~aeb/go/games/games/Judan/Title/Jud-2026-5.sgf": 2026,
        base + "1.sgf": 2025,
        base + "prelim.sgf": 2026,  # 줄에 연도가 없으면 페이지 최댓값
    }


def test_max_year_ignores_future_and_non_years():
    assert max_year("move 3000, 1850 and 2026") == 2026
    assert max_year("no year here 12345") == 0
    assert max_year("9999 2999") == 0


def test_newest_first_is_stable_within_year():
    links = {"a": 1850, "b": 2026, "c": 2026, "d": 0, "e": 2025}
    assert newest_first(links) == ["b", "c", "e", "a", "d"]


def test_seen_cache_roundtrip(tmp_path, monkeypatch):
    import scripts.ingest_cwi_weekly as mod
    monkeypatch.setattr(mod, "SEEN_PATH", tmp_path / ".baduk" / "ingest-cwi-seen.txt")
    assert mod.load_seen() == set()
    mod.append_seen(["u1", "u2"])
    mod.append_seen([])
    mod.append_seen(["u3"])
    assert mod.load_seen() == {"u1", "u2", "u3"}


def _patch_client(monkeypatch, handler, calls=None):
    real_client = httpx.AsyncClient

    def wrapped(request):
        if calls is not None:
            calls.append(str(request.url))
        return handler(request)

    def patched_client(*args, **kwargs):
        kwargs.pop("timeout", None)
        kwargs.pop("follow_redirects", None)
        return real_client(transport=httpx.MockTransport(wrapped))
    monkeypatch.setattr(httpx, "AsyncClient", patched_client)


async def _memory_session(monkeypatch, mod):
    from sqlalchemy.ext.asyncio import (
        AsyncSession,
        async_sessionmaker,
        create_async_engine,
    )

    import app.models  # noqa: F401
    from app.db import Base
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    maker = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)
    monkeypatch.setattr(mod, "AsyncSessionLocal", maker)
    return maker


@pytest.mark.asyncio
async def test_main_async_newest_first_and_skips_seen_next_run(tmp_path, monkeypatch):
    """상한에 걸려도 최신 대국이 먼저 들어오고, 다음 회차는 받은 SGF를 다시 받지 않는다."""
    import scripts.ingest_cwi_weekly as mod
    monkeypatch.setattr(mod, "SEEN_PATH", tmp_path / ".baduk" / "ingest-cwi-seen.txt")
    monkeypatch.setattr(mod, "MAX_NEW_PER_RUN", 2)
    monkeypatch.delenv(mod.NEW_URLS_ENV, raising=False)

    base = "https://homepages.cwi.nl/~aeb/go/games/"
    index_html = (
        '<a href="old-1850.sgf">a</a>\n'
        '<a href="old-1900.sgf">b</a>\n'
        '<a href="new-2026.sgf">c</a>\n'
        '<a href="mid-2020.sgf">d</a>\n'
    )

    def handler(request):
        url = str(request.url)
        if url == base:
            return httpx.Response(200, text=index_html)
        if url.endswith(".sgf"):
            year = url.rsplit("-", 1)[1][:4]
            return httpx.Response(
                200, text=f"(;FF[4]GM[1]SZ[19]EV[E]DT[{year}-01-01];B[pd];W[dc])"
            )
        return httpx.Response(404)

    calls: list[str] = []
    _patch_client(monkeypatch, handler, calls)
    maker = await _memory_session(monkeypatch, mod)

    first = await mod.main_async()
    assert first["new"] == 2
    async with maker() as db:
        dates = sorted(
            str(d) for d in (await db.execute(select(ProGame.game_date))).scalars()
        )
    assert dates == ["2020-01-01", "2026-01-01"]

    calls.clear()
    second = await mod.main_async()
    assert second["skipped_seen"] == 2
    assert second["new"] == 2
    assert base + "new-2026.sgf" not in calls
    assert base + "mid-2020.sgf" not in calls

    third = await mod.main_async()
    assert third["fetched"] == 0
    assert third["skipped_seen"] == 4


@pytest.mark.asyncio
async def test_main_async_caps_new(tmp_path, monkeypatch):
    import scripts.ingest_cwi_weekly as mod
    monkeypatch.setattr(mod, "SEEN_PATH", tmp_path / ".baduk" / "ingest-cwi-seen.txt")
    monkeypatch.setattr(mod, "MAX_NEW_PER_RUN", 2)

    base = "https://homepages.cwi.nl/~aeb/go/games/"
    index_html = "".join(f'<a href="g{i}.sgf">g{i}</a>' for i in range(4))

    def handler(request):
        url = str(request.url)
        if url == base:
            return httpx.Response(200, text=index_html)
        if url.endswith(".sgf"):
            n = url.rstrip(".sgf")[-1]
            return httpx.Response(200, text=f"(;FF[4]GM[1]SZ[19]EV[E{n}];B[pd];W[dc])")
        return httpx.Response(404)

    real_client = httpx.AsyncClient
    def patched_client(*args, **kwargs):
        kwargs.pop("timeout", None)
        kwargs.pop("follow_redirects", None)
        return real_client(transport=httpx.MockTransport(handler))
    monkeypatch.setattr(httpx, "AsyncClient", patched_client)

    from sqlalchemy.ext.asyncio import (
        AsyncSession,
        async_sessionmaker,
        create_async_engine,
    )

    import app.models  # noqa: F401
    from app.db import Base
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    monkeypatch.setattr(
        mod, "AsyncSessionLocal",
        async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession),
    )

    summary = await mod.main_async()
    assert summary["new"] == 2
    # 상한에서 멈추면 아직 안 받은 SGF는 캐시에 남지 않아 다음 회차가 이어받는다.
    assert len(mod.load_seen()) == 2


@pytest.mark.asyncio
async def test_main_async_ingests_new_sgfs(tmp_path, monkeypatch):
    """index → SGF → parse → insert 전체 경로. httpx.MockTransport로 모킹."""
    import scripts.ingest_cwi_weekly as mod
    monkeypatch.setattr(mod, "SEEN_PATH", tmp_path / ".baduk" / "ingest-cwi-seen.txt")

    index_html = (
        '<a href="game1.sgf">g1</a>'
        '<a href="game2.sgf">g2</a>'
    )
    sgf_body = (
        b"(;FF[4]GM[1]SZ[19]KM[6.5]"
        b"PB[Black]BR[7d]PW[White]WR[9p]"
        b"EV[Test Event]DT[2024-01-01]RE[B+R]"
        b";B[pd];W[dc])"
    )

    base = "https://homepages.cwi.nl/~aeb/go/games/"

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if url == base:
            return httpx.Response(200, text=index_html)
        if url.endswith(".sgf"):
            return httpx.Response(200, content=sgf_body)
        return httpx.Response(404)

    # AsyncClient를 가로채 MockTransport 주입
    import httpx
    real_client = httpx.AsyncClient
    def patched_client(*args, **kwargs):
        kwargs.pop("timeout", None)
        kwargs.pop("follow_redirects", None)
        return real_client(transport=httpx.MockTransport(handler))
    monkeypatch.setattr(httpx, "AsyncClient", patched_client)

    # DB를 테스트용 인메모리 DB로 교체
    from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

    import app.models  # noqa: F401
    from app.db import Base
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    test_session = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)
    monkeypatch.setattr(mod, "AsyncSessionLocal", test_session)

    urls_file = tmp_path / "new-urls.txt"
    monkeypatch.setenv(mod.NEW_URLS_ENV, str(urls_file))

    summary = await mod.main_async()
    assert summary["fetched"] == 2
    # 같은 SGF 본문이라 content_hash가 같음 → 하나는 신규, 하나는 중복
    assert summary["new"] + summary["duplicate"] == 2
    assert summary["error"] == 0

    # 신규 삽입분의 공개 URL이 러너(IndexNow 제출)용 파일로 떨어진다.
    lines = urls_file.read_text().splitlines()
    assert len(lines) == summary["new"]
    assert all(u.startswith(f"{mod.PUBLIC_BASE_URL}/spectate/pro/") for u in lines)


@pytest.mark.asyncio
async def test_main_async_does_not_hold_write_lock_during_fetch(tmp_path, monkeypatch):
    """#87 — SGF fetch(네트워크 I/O) 중에 쓰기 락을 잡고 있으면 안 된다.

    파일 DB를 쓰고, 각 SGF 요청 시점마다 별도 커넥션이 짧은 busy_timeout으로 INSERT를
    시도한다. ingest가 fetch 도중 트랜잭션을 열어 두면 이 프로브가 'database is locked'로
    실패한다 — 실제 prod에서 진행 중 대국의 착수가 실패한 경로와 같다."""
    import sqlite3

    import scripts.ingest_cwi_weekly as mod
    monkeypatch.setattr(mod, "SEEN_PATH", tmp_path / ".baduk" / "ingest-cwi-seen.txt")

    db_file = tmp_path / "ingest.db"
    base = "https://homepages.cwi.nl/~aeb/go/games/"
    index_html = "".join(f'<a href="g{i}.sgf">g{i}</a>' for i in range(4))
    lock_errors: list[str] = []

    def handler(request):
        url = str(request.url)
        if url == base:
            return httpx.Response(200, text=index_html)
        if url.endswith(".sgf"):
            # ingest 세션이 쓰기 락을 쥐고 있으면 여기서 곧바로 locked가 난다.
            probe = sqlite3.connect(db_file, timeout=0.2)
            try:
                probe.execute("INSERT INTO probe(url) VALUES (?)", (url,))
                probe.commit()
            except sqlite3.OperationalError as exc:
                lock_errors.append(f"{url}: {exc}")
            finally:
                probe.close()
            n = url.rstrip(".sgf")[-1]
            return httpx.Response(200, text=f"(;FF[4]GM[1]SZ[19]EV[E{n}];B[pd];W[dc])")
        return httpx.Response(404)

    real_client = httpx.AsyncClient
    def patched_client(*args, **kwargs):
        kwargs.pop("timeout", None)
        kwargs.pop("follow_redirects", None)
        return real_client(transport=httpx.MockTransport(handler))
    monkeypatch.setattr(httpx, "AsyncClient", patched_client)

    from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

    import app.models  # noqa: F401
    from app.db import Base
    engine = create_async_engine(f"sqlite+aiosqlite:///{db_file}")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        await conn.exec_driver_sql("CREATE TABLE probe(url TEXT)")
    monkeypatch.setattr(
        mod, "AsyncSessionLocal",
        async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession),
    )

    # 셸에 CWI_NEW_URLS_FILE이 있으면 운영용 URL 파일을 덮어쓰므로 격리한다.
    monkeypatch.delenv(mod.NEW_URLS_ENV, raising=False)

    try:
        summary = await mod.main_async()
        async with engine.connect() as conn:
            persisted = (
                await conn.execute(select(func.count()).select_from(ProGame))
            ).scalar_one()
    finally:
        await engine.dispose()
    assert summary["new"] == 4
    assert persisted == 4  # add_all + commit이 실제로 영속화됐는지
    assert lock_errors == []


def test_page_cap_covers_real_archive_size():
    """CWI 디렉터리 페이지는 1,800장이 넘는다 — 상한이 그보다 작으면 깊은 목록을 못 본다."""
    import scripts.ingest_cwi_weekly as mod
    assert mod.MAX_PAGES >= 2000
