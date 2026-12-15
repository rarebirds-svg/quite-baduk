#!/usr/bin/env python3
# 승인 전용 텔레그램 봇의 답장을 읽어 승인 대기 큐의 카드를 실행시키는 1회성 폴러(launchd가 1분마다 호출).
"""승인 답장을 처리한다. 설계는 docs/superpowers/specs/2026-12-15-approval-reply-design.md.

- 승인은 사용자가 본 카드 내용에 묶인다. 본문 지문이 다르면 실행하지 않고 지금 내용을 다시 보여 준다.
- 답장은 실행 전에 텔레그램에 확인 처리한다. 중간에 죽으면 카드가 큐에 남을 뿐 두 번 실행되지 않는다.
- 봇 토큰은 이 프로세스 안에서만 쓰고, 자식 프로세스 환경이나 로그로 내보내지 않는다.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
import time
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
OFFERED = LOG_DIR / "approval-offered.json"  # 이 봇이 내용을 다시 보여 준 카드의 지문과 시각
OFFER_SECS = 3600

AP_ID = r"AP-\d{8}-\d{2}"
COMMAND = re.compile(rf'["“”\']?(승인|반려)\s+({AP_ID})["“”\']?[.!]?')
BARE = re.compile(r"(승인|반려)[.!]?")
CARD_HEAD = re.compile(rf"🟡 ({AP_ID})\b(?:.*\[([0-9a-f]{{8}})\])?")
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


def replied_card(message: dict) -> tuple[str, str]:
    """답장한 대상이 봇의 카드면 (카드 ID, 본문 지문)을, 아니면 빈 값을 돌려준다."""
    card = message.get("reply_to_message") or {}
    head = CARD_HEAD.match(card.get("text") or "")
    if not head or not card.get("from", {}).get("is_bot"):
        return "", ""
    return head.group(1), head.group(2) or ""


def parse(message: dict) -> list[tuple[str, str]]:
    """메시지에서 (카드 ID, 결정)을 뽑는다. 한 줄이라도 명령이 아니면 전체를 버린다."""
    text = (message.get("text") or "").strip()
    if BARE.fullmatch(text):
        card_id, _ = replied_card(message)
        return [(card_id, text.rstrip(".!"))] if card_id else []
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


def digest(card: str) -> str:
    """카드 본문의 지문. 매 사이클 바뀌는 상태 줄은 뺀다."""
    body = re.sub(r"^- 상태:.*$", "", card, flags=re.M).strip()
    return hashlib.sha256(body.encode()).hexdigest()[:8]


def last_run(card_id: str) -> float:
    """이 카드의 마지막 실행이 끝난 시각. 실행한 적이 없으면 0."""
    if not EXEC_LOG.is_file():
        return 0
    ends = re.findall(rf"^\[(.{{19}})\] \S+ {card_id} 종료", EXEC_LOG.read_text(encoding="utf-8"), re.M)
    return datetime.strptime(ends[-1], "%Y-%m-%d %H:%M:%S").timestamp() if ends else 0


def api(token: str, method: str, params: dict) -> list | dict:
    req = urllib.request.Request(
        f"https://api.telegram.org/bot{token}/{method}",
        data=urllib.parse.urlencode(params).encode(),
    )
    with urllib.request.urlopen(req, timeout=20) as resp:  # noqa: S310 — 고정 호스트다.
        return json.loads(resp.read())["result"]


def execute(card_id: str, decision: str, card: str) -> int:
    """헤드리스 Claude로 카드 1건을 처리한다. 부분 실행 뒤 재시도는 위험하므로 다시 돌리지 않는다."""
    with tempfile.NamedTemporaryFile("w", suffix=".md", encoding="utf-8") as prompt:
        prompt.write(PROMPT.read_text(encoding="utf-8"))
        prompt.write(f"\n## 이번 대상\n\n- 카드: {card_id}\n- 결정: {decision}\n\n### 승인된 카드 본문\n{card}\n")
        prompt.flush()
        with EXEC_LOG.open("a", encoding="utf-8") as log:
            log.write(f"[{datetime.now():%Y-%m-%d %H:%M:%S}] {decision} {card_id} 시작\n")
            log.flush()
            env = {**os.environ, "CLAUDE_CHANNELS": "off",
                   "PATH": f"/opt/homebrew/bin:/usr/local/bin:{os.environ['PATH']}"}
            rc = subprocess.run(
                [str(ROOT / "ops/claude-headless.sh"), prompt.name],
                cwd=ROOT, env=env, stdin=subprocess.DEVNULL, stdout=log, stderr=log,
            ).returncode
            # 자식 출력이 개행 없이 끝나도 last_run()이 줄 머리에서 찾을 수 있게 줄을 바꾼다.
            log.write(f"\n[{datetime.now():%Y-%m-%d %H:%M:%S}] {decision} {card_id} 종료 rc={rc}\n")
    return rc


def offered() -> dict[str, list]:
    try:
        return json.loads(OFFERED.read_text(encoding="utf-8"))
    except (OSError, ValueError):  # 없거나 깨졌으면 내용을 다시 보여 주면 된다.
        return {}


def save_offer(card_id: str, fingerprint: str | None) -> None:
    """보여 준 카드를 기록한다. 지문이 None이면 지워서 한 번 보여 준 내용이 한 번만 실행되게 한다."""
    offers = {k: v for k, v in offered().items() if k != card_id}
    if fingerprint:
        offers[card_id] = [fingerprint, time.time()]
    tmp = OFFERED.with_suffix(".tmp")
    tmp.write_text(json.dumps(offers), encoding="utf-8")
    os.replace(tmp, OFFERED)


def saw_offer(card_id: str, fingerprint: str, sent: float) -> bool:
    """1시간 안에 같은 내용을 다시 보여 줬고, 그 뒤에 쓴 메시지인지."""
    shown, at = offered().get(card_id, ["", 0])
    return shown == fingerprint and at < sent <= at + OFFER_SECS


def handle(updates: list[dict], owner: str, say, run=execute) -> None:
    decisions: dict[str, set[str]] = {}
    seen: dict[str, str] = {}  # 카드 ID → 사용자가 답장한 카드의 지문
    sent_at: dict[str, float] = {}
    guessed: set[str] = set()  # 번호 없이 쓴 "승인"·"반려"를 이 카드로 추정했다
    for update in updates:
        message = update.get("message") or {}
        if not is_owner(message, owner) or message.get("text", "").startswith("/start"):
            continue
        commands = parse(message)
        text = message.get("text", "").strip()
        if not commands and BARE.fullmatch(text) and "reply_to_message" not in message:
            # 답장이 아니라 대화창에 그냥 쓴 "승인"·"반려". 대기 카드가 하나일 때만 그 카드로 본다.
            waiting = list(pending_cards(QUEUE.read_text(encoding="utf-8")))
            if len(waiting) == 1:
                commands = [(waiting[0], text.rstrip(".!"))]
                guessed.add(waiting[0])
            else:
                say("대기 중인 카드가 없습니다." if not waiting else
                    f"대기 중인 카드가 {len(waiting)}건입니다. 처리할 카드에 답장하거나 번호를 함께 보내 주세요.\n"
                    + "\n".join(waiting))
                continue
        if not commands:
            say(HELP)
        for card_id, decision in commands:
            decisions.setdefault(card_id, set()).add(decision)
            sent_at[card_id] = message.get("date", 0)
            replied_id, shown = replied_card(message)
            if replied_id == card_id:
                seen[card_id] = shown

    for card_id, wanted in decisions.items():
        if len(wanted) > 1:
            say(f"{card_id}에 승인과 반려가 함께 와서 처리하지 않았습니다. 하나만 다시 보내 주세요.")
            continue
        card = pending_cards(QUEUE.read_text(encoding="utf-8")).get(card_id)
        if card is None:
            say(f"{card_id}는 대기 중인 카드가 아닙니다. 이미 처리됐거나 번호가 다릅니다.")
            continue
        decision = next(iter(wanted))
        if sent_at[card_id] <= last_run(card_id):
            say(f"{card_id} {decision}은 앞선 실행이 끝나기 전에 보낸 답장이라 다시 실행하지 않았습니다.")
            continue
        fingerprint = digest(card)
        if ((decision == "승인" or card_id in guessed) and seen.get(card_id) != fingerprint
                and not saw_offer(card_id, fingerprint, sent_at[card_id])):
            body = card.strip()
            parts = [body[i:i + 3500] for i in range(0, len(body), 3500)]  # 텔레그램 한도 4096자
            # 어느 조각에 답장해도 카드를 알 수 있게 머리말을 모두 붙인다.
            parts = [f"🟡 {card_id}  내용 확인 {n}/{len(parts)}\n{part}" for n, part in enumerate(parts, 1)]
            parts[-1] += f'\n↳ 이 내용으로 진행하려면 1시간 안에 이 메시지에 "{decision}"(으)로 답장해 주세요.'
            if all(say(part) for part in parts):  # 전부 전달돼야 본 것으로 친다.
                save_offer(card_id, fingerprint)
            continue
        save_offer(card_id, None)
        say(f"{card_id} {decision}을 접수했습니다. 처리가 끝나면 다시 알려 드립니다.")
        rc = run(card_id, decision, card)
        left = pending_cards(QUEUE.read_text(encoding="utf-8")).get(card_id)
        if left is not None:
            status = re.search(r"^- 상태: (.*)$", left, re.M)
            say(f"⚠️ {card_id} 처리가 끝나지 않았습니다(종료 코드 {rc}). 카드는 대기 중으로 남아 있습니다.\n"
                f"상태  {status.group(1)[-300:] if status else '기록 없음'}")


def main() -> int:
    if sys.argv[1:2] == ["--digest"]:  # 카드를 보내는 쪽이 제목에 넣을 지문을 얻는다.
        print(digest(pending_cards(QUEUE.read_text(encoding="utf-8"))[sys.argv[2]]))
        return 0
    if TOKEN_FILE.is_file() and TOKEN_FILE.stat().st_mode & 0o077:
        print("approval-listener: 토큰 파일 권한이 0600이 아님", file=sys.stderr)
        return 4
    token = read_env(TOKEN_FILE, "TELEGRAM_BOT_TOKEN")
    owner = read_env(CHAT_FILE, "TELEGRAM_CHAT_ID")
    if not token or not owner:
        print("approval-listener: 봇 토큰 또는 TELEGRAM_CHAT_ID 없음", file=sys.stderr)
        return 4

    def say(text: str) -> bool:
        try:
            api(token, "sendMessage", {"chat_id": owner, "text": text})
            return True
        except Exception as e:  # noqa: BLE001 — 회신 실패가 승인 처리를 막으면 안 된다.
            print(f"approval-listener: 회신 실패 — {type(e).__name__}", file=sys.stderr)
            return False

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
