#!/usr/bin/env python3
# 승인 전용 텔레그램 봇의 답장을 읽어 승인 대기 큐의 카드를 실행시키는 1회성 폴러(launchd가 1분마다 호출).
"""승인 답장을 처리한다. 설계는 docs/superpowers/specs/2026-12-15-approval-reply-design.md.

- 답장은 실행 전에 텔레그램에 확인 처리한다. 중간에 죽으면 카드가 큐에 남을 뿐 두 번 실행되지 않는다.
- 봇 토큰은 이 프로세스 안에서만 쓰고, 자식 프로세스 환경이나 로그로 내보내지 않는다.
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import tempfile
import urllib.parse
import urllib.request
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TOKEN_FILE = Path.home() / ".config/inkbaduk/approval-bot.env"
CHAT_FILE = ROOT / "ops/ops.env"
QUEUE = ROOT / "docs/ops/state/pending-approvals.md"
PROMPT = ROOT / "docs/ops/approval-execute-prompt.md"
LOG_DIR = ROOT / "docs/ops/state/log"
HEARTBEAT = LOG_DIR / "approval-listener-runs.log"
EXEC_LOG = LOG_DIR / "approval-execute-runs.log"

AP_ID = r"AP-\d{8}-\d{2}"
COMMAND = re.compile(rf'["“”\']?(승인|반려)\s+({AP_ID})["“”\']?[.!]?')
BARE = re.compile(r"(승인|반려)[.!]?")
CARD_HEAD = re.compile(rf"🟡 ({AP_ID})\b")
HELP = '알아듣지 못했습니다. 카드에 "승인" 또는 "반려"로 답장하거나 "승인 AP-20261215-01"처럼 보내 주세요.'


def read_env(path: Path, key: str) -> str:
    if not path.is_file():
        return ""
    for line in path.read_text(encoding="utf-8").splitlines():
        name, sep, value = line.strip().removeprefix("export ").partition("=")
        if sep and name.strip() == key:
            return value.strip().strip("'\"")
    return ""


def is_owner(message: dict, owner: str) -> bool:
    """주인이 1:1 대화방에서 직접 쓴 메시지만 인정한다. 전달된 메시지는 남의 글일 수 있어 뺀다."""
    chat = message.get("chat", {})
    return (
        chat.get("type") == "private"
        and str(chat.get("id")) == owner
        and str(message.get("from", {}).get("id")) == owner
        and "forward_origin" not in message
        and "forward_date" not in message
    )


def parse(message: dict) -> list[tuple[str, str]]:
    """메시지에서 (카드 ID, 결정)을 뽑는다. 한 줄이라도 명령이 아니면 전체를 버린다."""
    text = (message.get("text") or "").strip()
    if BARE.fullmatch(text):
        card = message.get("reply_to_message") or {}
        head = CARD_HEAD.match(card.get("text") or "")
        if head and card.get("from", {}).get("is_bot"):
            return [(head.group(1), text.rstrip(".!"))]
        return []
    found = [COMMAND.fullmatch(line.strip()) for line in text.splitlines() if line.strip()]
    if not all(found):
        return []
    return [(m.group(2), m.group(1)) for m in found if m]


def pending_cards(queue_text: str) -> dict[str, str]:
    """'대기 중' 절의 카드 ID별 본문."""
    section = re.search(r"^## 대기 중\s*$(.*?)(?=^## |\Z)", queue_text, re.M | re.S)
    if not section:
        return {}
    parts = re.split(rf"^### ({AP_ID})\b", section.group(1), flags=re.M)
    return dict(zip(parts[1::2], parts[2::2]))


def api(token: str, method: str, params: dict) -> list | dict:
    req = urllib.request.Request(
        f"https://api.telegram.org/bot{token}/{method}",
        data=urllib.parse.urlencode(params).encode(),
    )
    with urllib.request.urlopen(req, timeout=20) as resp:  # noqa: S310 — 고정 호스트다.
        return json.loads(resp.read())["result"]


def execute(card_id: str, decision: str) -> int:
    """헤드리스 Claude로 카드 1건을 처리한다. 부분 실행 뒤 재시도는 위험하므로 다시 돌리지 않는다."""
    with tempfile.NamedTemporaryFile("w", suffix=".md", encoding="utf-8") as prompt:
        prompt.write(PROMPT.read_text(encoding="utf-8"))
        prompt.write(f"\n## 이번 대상\n\n- 카드: {card_id}\n- 결정: {decision}\n")
        prompt.flush()
        with EXEC_LOG.open("a", encoding="utf-8") as log:
            log.write(f"[{datetime.now():%Y-%m-%d %H:%M:%S}] {decision} {card_id} 시작\n")
            log.flush()
            env = {**os.environ, "PATH": f"/opt/homebrew/bin:/usr/local/bin:{os.environ['PATH']}"}
            rc = subprocess.run(
                [str(ROOT / "ops/claude-headless.sh"), prompt.name],
                cwd=ROOT, env=env, stdin=subprocess.DEVNULL, stdout=log, stderr=log,
            ).returncode
            log.write(f"[{datetime.now():%Y-%m-%d %H:%M:%S}] {decision} {card_id} 종료 rc={rc}\n")
    return rc


def handle(updates: list[dict], owner: str, say, run=execute) -> None:
    decisions: dict[str, set[str]] = {}
    for update in updates:
        message = update.get("message") or {}
        if not is_owner(message, owner) or message.get("text", "").startswith("/start"):
            continue
        commands = parse(message)
        if not commands:
            say(HELP)
        for card_id, decision in commands:
            decisions.setdefault(card_id, set()).add(decision)

    for card_id, wanted in decisions.items():
        if len(wanted) > 1:
            say(f"{card_id}에 승인과 반려가 함께 와서 처리하지 않았습니다. 하나만 다시 보내 주세요.")
            continue
        if card_id not in pending_cards(QUEUE.read_text(encoding="utf-8")):
            say(f"{card_id}는 대기 중인 카드가 아닙니다. 이미 처리됐거나 번호가 다릅니다.")
            continue
        decision = next(iter(wanted))
        say(f"{card_id} {decision}을 접수했습니다. 처리가 끝나면 다시 알려 드립니다.")
        rc = run(card_id, decision)
        left = pending_cards(QUEUE.read_text(encoding="utf-8")).get(card_id)
        if left is not None:
            status = re.search(r"^- 상태: (.*)$", left, re.M)
            say(f"⚠️ {card_id} 처리가 끝나지 않았습니다(종료 코드 {rc}). 카드는 대기 중으로 남아 있습니다.\n"
                f"상태  {status.group(1)[-300:] if status else '기록 없음'}")


def main() -> int:
    token = read_env(TOKEN_FILE, "TELEGRAM_BOT_TOKEN")
    owner = read_env(CHAT_FILE, "TELEGRAM_CHAT_ID")
    if not token or not owner:
        print("approval-listener: 봇 토큰 또는 TELEGRAM_CHAT_ID 없음", file=sys.stderr)
        return 4

    def say(text: str) -> None:
        try:
            api(token, "sendMessage", {"chat_id": owner, "text": text})
        except Exception as e:  # noqa: BLE001 — 회신 실패가 승인 처리를 막으면 안 된다.
            print(f"approval-listener: 회신 실패 — {type(e).__name__}", file=sys.stderr)

    try:
        updates = api(token, "getUpdates", {"timeout": 0, "allowed_updates": '["message"]'})
        if updates:
            api(token, "getUpdates", {"timeout": 0, "limit": 1, "offset": updates[-1]["update_id"] + 1})
    except Exception as e:  # noqa: BLE001 — 예외 문자열에 토큰이 든 URL이 섞일 수 있어 종류만 남긴다.
        print(f"approval-listener: 수신 실패 — {type(e).__name__}", file=sys.stderr)
        return 3

    # 수신이 성공했다는 표시. watchdog이 이 시각으로 정지를 감지한다(한 줄만 유지).
    HEARTBEAT.write_text(f"[{datetime.now():%Y-%m-%d %H:%M:%S}] approval-listener 종료\n", encoding="utf-8")
    handle(updates, owner, say)
    return 0


if __name__ == "__main__":
    sys.exit(main())
