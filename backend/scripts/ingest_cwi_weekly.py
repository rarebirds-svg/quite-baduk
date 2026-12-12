# CWI 퍼블릭 도메인 컬렉션에서 신규 프로 SGF를 주1회 자동 ingest한다.
"""CWI 자동 수집 스크립트.

Usage (launchd가 호출):
    python -m scripts.ingest_cwi_weekly

소스: homepages.cwi.nl/~aeb/go/games/ 만 허용 (라이선스 정책 — pro-game-sgf-source 메모리).
캐시: ~/.baduk/ingest-cwi-seen.txt 에 이미 받아 처리한 SGF URL을 한 줄에 하나씩 남긴다.
      다음 회차는 이 URL을 다시 받지 않는다(매주 수천 건을 다시 받던 낭비 제거).
순서: 아직 안 받은 SGF를 최신 대국부터 처리한다 — 회당 상한(MAX_NEW_PER_RUN)이
      옛 아카이브 백로그보다 새로 올라온 대국에 먼저 쓰이도록.
중복: pro_games.content_hash로 차단.
"""
from __future__ import annotations

import asyncio
import os
import re
import sys
from datetime import date
from pathlib import Path
from urllib.parse import urljoin, urlparse

import httpx
import structlog
from sqlalchemy import select

from app.core.pro.classify import classify_collection
from app.core.sgf.import_sgf import (
    InvalidProSgf,
    ParsedProGame,
    decode_sgf_bytes,
    parse_pro_sgf,
)
from app.db import AsyncSessionLocal
from app.models import ProGame

log = structlog.get_logger()

CWI_INDEX_URL = "https://homepages.cwi.nl/~aeb/go/games/"
ALLOWED_HOSTS = {"homepages.cwi.nl"}
ALLOWED_PATH_PREFIX = "/~aeb/go/games/"
SEEN_PATH = Path.home() / ".baduk" / "ingest-cwi-seen.txt"
MAX_DEPTH = 4
# CWI 디렉터리 페이지는 1,800개가 넘는다(2026-12 실측: 500장에서 대기열 1,358장 남음).
# 예전 상한 500으로는 깊은 기전·기수 목록에 닿지 못해 그 안의 신규 대국을 영영 못 받았다.
MAX_PAGES = 5000
# 디렉터리 페이지 사이 간격(초) — 개인 홈페이지 서버에 부담을 주지 않도록.
PAGE_DELAY_SEC = 0.2
MAX_NEW_PER_RUN = 200
# 신규 기보 공개 URL 목록을 적어둘 파일 경로를 러너가 이 환경변수로 지정한다 (IndexNow 제출용).
NEW_URLS_ENV = "CWI_NEW_URLS_FILE"
PUBLIC_BASE_URL = "https://inkbaduk.com"

_HREF_RE = re.compile(r'href=["\']([^"\']+)["\']', flags=re.IGNORECASE)
_TAG_RE = re.compile(r"<[^>]+>")
_YEAR_RE = re.compile(r"(?<!\d)(1[6-9]\d\d|20\d\d)(?!\d)")


def is_cwi_url(url: str) -> bool:
    """CWI 컬렉션 도메인+경로 화이트리스트. 라이선스 정책 강제."""
    try:
        parsed = urlparse(url)
    except Exception:
        return False
    if parsed.scheme not in {"http", "https"}:
        return False
    if parsed.hostname not in ALLOWED_HOSTS:
        return False
    if not parsed.path.startswith(ALLOWED_PATH_PREFIX):
        return False
    return True


def max_year(text: str) -> int:
    """text 안의 연도(1600~내년) 중 최댓값. 없으면 0."""
    limit = date.today().year + 1
    years = [int(y) for y in _YEAR_RE.findall(text) if int(y) <= limit]
    return max(years, default=0)


def extract_sgf_links_with_year(html: str, base_url: str) -> dict[str, int]:
    """HTML에서 .sgf 링크를 절대 URL → 추정 대국 연도로 추출. CWI 도메인만 통과.

    연도는 ① URL 경로(예: Title/Jud-2026-5.sgf) ② 링크가 있는 줄(CWI 목록은 대국일을
    링크와 같은 줄에 적는다) ③ 페이지 전체 최댓값 순으로 정한다. 정확한 날짜가 아니라
    '무엇부터 받을지' 정하는 우선순위 키일 뿐이다 — 실제 대국일은 SGF DT로 적재된다."""
    page_year = max_year(_TAG_RE.sub(" ", html))
    out: dict[str, int] = {}
    for line in html.splitlines():
        hrefs = _HREF_RE.findall(line)
        if not hrefs:
            continue
        line_year = max_year(_TAG_RE.sub(" ", line))
        for href in hrefs:
            if not href.lower().endswith(".sgf"):
                continue
            absolute = urljoin(base_url, href)
            if not is_cwi_url(absolute) or absolute in out:
                continue
            url_year = max_year(urlparse(absolute).path)
            out[absolute] = url_year or line_year or page_year
    return out


def extract_sgf_links(html: str, base_url: str) -> list[str]:
    """HTML에서 .sgf 링크를 절대 URL로 추출(문서 순서·중복 제거). CWI 도메인만 통과."""
    return list(extract_sgf_links_with_year(html, base_url))


def extract_subdir_links(html: str, base_url: str) -> list[str]:
    """HTML에서 하위 디렉터리(/ 로 끝나는) 링크를 절대 URL로 추출. CWI만 통과.
    Apache 정렬 링크(?…)·상위(prefix 밖)·외부 도메인은 제외한다."""
    hrefs = _HREF_RE.findall(html)
    out: list[str] = []
    for href in hrefs:
        if not href.endswith("/"):
            continue
        if href.startswith("?") or href.startswith("../") or href == "./":
            continue
        absolute = urljoin(base_url, href)
        if is_cwi_url(absolute):
            out.append(absolute)
    return list(dict.fromkeys(out))


async def crawl_sgf_links_ranked(
    http: httpx.AsyncClient,
    start_url: str,
    *,
    max_depth: int,
    max_pages: int,
) -> dict[str, int]:
    """start_url에서 CWI 하위 디렉터리를 BFS로 따라가 .sgf 절대 URL → 추정 연도를 모은다.
    visited-set으로 순환 방지, max_depth/max_pages로 폭주 방지."""
    queue: list[tuple[str, int]] = [(start_url, 0)]
    visited: set[str] = set()
    found: dict[str, int] = {}
    pages = 0
    while queue and pages < max_pages:
        url, depth = queue.pop(0)
        if url in visited:
            continue
        visited.add(url)
        if pages and PAGE_DELAY_SEC > 0:
            await asyncio.sleep(PAGE_DELAY_SEC)
        try:
            resp = await http.get(url)
            resp.raise_for_status()
            html = resp.text
        except Exception as exc:  # noqa: BLE001 — 디렉터리 1장 실패는 건너뛰고 계속
            log.warning("cwi.dir.fetch_failed", url=url, err=str(exc))
            continue
        pages += 1
        for sgf, year in extract_sgf_links_with_year(html, url).items():
            found[sgf] = max(year, found.get(sgf, 0))
        if depth < max_depth:
            for sub in extract_subdir_links(html, url):
                if sub not in visited:
                    queue.append((sub, depth + 1))
    log.info(
        "cwi.crawl.done", pages=pages, sgf_links=len(found), page_cap_hit=bool(queue)
    )
    return found


async def crawl_sgf_links(
    http: httpx.AsyncClient,
    start_url: str,
    *,
    max_depth: int,
    max_pages: int,
) -> list[str]:
    """crawl_sgf_links_ranked의 URL만 발견 순서대로 돌려준다."""
    ranked = await crawl_sgf_links_ranked(
        http, start_url, max_depth=max_depth, max_pages=max_pages
    )
    return list(ranked)


def newest_first(links: dict[str, int]) -> list[str]:
    """추정 연도 내림차순. 같은 연도 안에서는 발견 순서를 유지한다(안정 정렬)."""
    return sorted(links, key=lambda u: links[u], reverse=True)


def load_seen() -> set[str]:
    """이미 받아 처리한 SGF URL 집합. 파일이 없으면 빈 집합."""
    if not SEEN_PATH.exists():
        return set()
    lines = SEEN_PATH.read_text(encoding="utf-8").splitlines()
    return {ln.strip() for ln in lines if ln.strip()}


def append_seen(urls: list[str]) -> None:
    """처리한 SGF URL을 캐시에 덧붙인다. 실패해도 다음 회차에 다시 받을 뿐이라 경고만 남긴다."""
    if not urls:
        return
    try:
        SEEN_PATH.parent.mkdir(parents=True, exist_ok=True)
        with SEEN_PATH.open("a", encoding="utf-8") as fh:
            fh.write("".join(f"{u}\n" for u in urls))
    except OSError as exc:
        log.warning("cwi.seen.write_failed", path=str(SEEN_PATH), err=str(exc))


def _build_pro_game(parsed: ParsedProGame) -> ProGame | None:
    """parse_pro_sgf 결과에서 ProGame 인스턴스 생성. ProGame.from_parsed() 위임."""
    try:
        return ProGame.from_parsed(
            parsed,
            collection=classify_collection(parsed.event),
            source_note=CWI_INDEX_URL,
        )
    except (AttributeError, TypeError) as exc:
        log.warning("cwi.progame.build_failed", err=str(exc))
        return None


def write_new_urls(game_ids: list[int]) -> None:
    """신규 기보의 공개 URL을 한 줄에 하나씩 파일로 남긴다. 경로 미지정이면 아무것도 하지 않는다.

    ingest 본연의 동작을 막지 않도록 쓰기 실패는 경고만 남기고 삼킨다."""
    path = os.environ.get(NEW_URLS_ENV)
    if not path:
        return
    body = "".join(f"{PUBLIC_BASE_URL}/spectate/pro/{gid}\n" for gid in game_ids)
    try:
        Path(path).write_text(body, encoding="utf-8")
    except OSError as exc:
        log.warning("cwi.new_urls.write_failed", path=path, err=str(exc))


async def main_async() -> dict[str, int]:
    """1회 ingest 루프. 결과 카운트 반환."""
    summary: dict[str, int] = {
        "fetched": 0, "new": 0, "duplicate": 0, "error": 0, "skipped_seen": 0,
    }
    async with httpx.AsyncClient(timeout=30.0, follow_redirects=True) as http:
        # 예전에는 최상위 인덱스 md5가 같으면 회차 전체를 건너뛰었다. CWI는 기전별 하위
        # 목록만 고치고 인덱스는 그대로 두는 일이 많아 그 게이트가 신규 대국을 놓친다.
        # 대신 디렉터리 목록은 매번 훑고, 이미 받은 SGF URL만 건너뛴다.
        ranked = await crawl_sgf_links_ranked(
            http, CWI_INDEX_URL, max_depth=MAX_DEPTH, max_pages=MAX_PAGES
        )
        if not ranked:
            log.error("cwi.crawl.empty")
            return summary
        seen = load_seen()
        links = [u for u in newest_first(ranked) if u not in seen]
        summary["skipped_seen"] = len(ranked) - len(links)
        processed: list[str] = []

        # 루프 안에서는 fetch·파싱·중복 검사만 하고 INSERT는 하지 않는다. 루프 중에
        # db.add를 하면 다음 중복 검사 select가 autoflush로 INSERT를 실행해 쓰기 락을
        # 잡은 채 이후 네트워크 I/O(수십 초)를 계속하고, 그 창에 들어온 진행 중 대국의
        # 착수가 busy_timeout을 넘겨 "database is locked"로 실패한다 (#87).
        pending: list[ProGame] = []
        seen_hashes: set[str] = set()
        async with AsyncSessionLocal() as db:
            for url in links:
                summary["fetched"] += 1
                try:
                    sgf_resp = await http.get(url)
                    sgf_resp.raise_for_status()
                    # 헤더 charset 대신 바이트를 직접 디코드 — 아카이브 서버의
                    # 잘못된 charset 선언으로 기사명이 깨지던 원인.
                    sgf_text = decode_sgf_bytes(sgf_resp.content)
                except Exception as exc:
                    log.warning("cwi.sgf.fetch_failed", url=url, err=str(exc))
                    summary["error"] += 1
                    continue
                # 받아 온 파일은 결과(신규·중복·파싱 실패)와 무관하게 다시 받을 필요가 없다.
                processed.append(url)

                try:
                    parsed = parse_pro_sgf(sgf_text)
                except InvalidProSgf as exc:
                    log.warning("cwi.sgf.parse_failed", url=url, err=str(exc))
                    summary["error"] += 1
                    continue

                if parsed.content_hash in seen_hashes:
                    summary["duplicate"] += 1
                    continue
                existing = await db.execute(
                    select(ProGame.id).where(ProGame.content_hash == parsed.content_hash)
                )
                if existing.scalar() is not None:
                    summary["duplicate"] += 1
                    continue

                pro = _build_pro_game(parsed)
                if pro is None:
                    summary["error"] += 1
                    continue
                seen_hashes.add(parsed.content_hash)
                pending.append(pro)
                summary["new"] += 1
                if summary["new"] >= MAX_NEW_PER_RUN:
                    log.info("cwi.ingest.capped", cap=MAX_NEW_PER_RUN)
                    break

            # 네트워크 I/O가 끝난 뒤 INSERT+commit을 짧은 트랜잭션 하나로 몰아 쓰기 락
            # 보유 시간을 밀리초 수준으로 줄인다.
            db.add_all(pending)
            await db.commit()
            write_new_urls([pro.id for pro in pending if pro.id is not None])
        # commit이 끝난 뒤에만 기록한다 — commit이 실패하면 다음 회차가 다시 받는다.
        append_seen(processed)

    log.info("cwi.ingest.complete", **summary)
    return summary


def main() -> int:
    summary = asyncio.run(main_async())
    print(
        f"CWI ingest 완료: fetched={summary['fetched']} new={summary['new']} "
        f"duplicate={summary['duplicate']} error={summary['error']} "
        f"skipped_seen={summary['skipped_seen']}"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
