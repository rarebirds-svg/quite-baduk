#!/usr/bin/env python3
# approval-listener.py의 본인 확인·명령 해석·큐 조회·처리 흐름을 네트워크 없이 검증한다.
from __future__ import annotations

import importlib.util
import tempfile
import unittest
from pathlib import Path
from unittest import mock

SPEC = importlib.util.spec_from_file_location(
    "approval_listener", Path(__file__).resolve().parent.parent / "approval-listener.py")
al = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(al)

OWNER = "42"
A, B = "AP-20261213-01", "AP-20261215-01"
QUEUE = f"""# 승인 대기 큐

## 대기 중

### {A}
- 액션: 머지
- 상태: 대기

### {B}
- 상태: 중단 (22:00) — 착수가 이어짐

## 처리 완료 — 최근

### AP-20261001-01 — 처리 완료
"""


def msg(text, **extra):
    base = {"text": text, "chat": {"id": 42, "type": "private"}, "from": {"id": 42}}
    return {**base, **extra}


class ParseTest(unittest.TestCase):
    def test_explicit_commands(self):
        for text in (f"승인 {A}", f'"승인 {A}"', f" 승인  {A}. "):
            self.assertEqual(al.parse(msg(text)), [(A, "승인")], text)
        self.assertEqual(al.parse(msg(f"승인 {A}\n\n반려 {B}")), [(A, "승인"), (B, "반려")])

    def test_rejects_anything_ambiguous(self):
        card = f'🟡 {A}  PR 머지\n↳ "승인 {A}" / "반려 {A}"'
        for text in ("", "승인", f"승인하지 마 {A}", f"승인 {A} 하지 마", f"승인 {A}\n아니다", card, f"승인 {A}9"):
            self.assertEqual(al.parse(msg(text)), [], text)

    def test_bare_reply_to_bot_card(self):
        card = {"text": f"🟡 {A}  제목", "from": {"is_bot": True}}
        self.assertEqual(al.parse(msg("승인", reply_to_message=card)), [(A, "승인")])
        self.assertEqual(al.parse(msg("반려.", reply_to_message=card)), [(A, "반려")])
        self.assertEqual(al.parse(msg("승인", reply_to_message={**card, "from": {"is_bot": False}})), [])
        self.assertEqual(al.parse(msg("승인", reply_to_message={**card, "text": "다이제스트"})), [])


class OwnerTest(unittest.TestCase):
    def test_only_direct_private_messages_from_owner(self):
        self.assertTrue(al.is_owner(msg("x"), OWNER))
        self.assertFalse(al.is_owner(msg("x", **{"from": {"id": 7}}), OWNER))
        self.assertFalse(al.is_owner(msg("x", chat={"id": 42, "type": "group"}), OWNER))
        self.assertFalse(al.is_owner(msg("x", forward_origin={}), OWNER))
        self.assertFalse(al.is_owner({}, OWNER))


class HandleTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        for name in ("QUEUE", "EXEC_LOG", "OFFERED", "HEARTBEAT", "TOKEN_FILE", "CHAT_FILE"):
            self.addCleanup(setattr, al, name, getattr(al, name))
            setattr(al, name, Path(tmp.name) / name)
        al.QUEUE.write_text(QUEUE, encoding="utf-8")
        self.said, self.ran, self.delivered = [], [], True

    def go(self, *messages, finish=True):
        def run(card_id, decision, card):
            self.ran.append((card_id, decision))
            if finish:
                al.QUEUE.write_text(QUEUE.replace(f"### {card_id}\n", "### 완료\n"), encoding="utf-8")
            return 0 if finish else 1
        al.handle([{"update_id": i, "message": m} for i, m in enumerate(messages)], OWNER, self.say, run)

    def say(self, text):
        self.said.append(text)
        return self.delivered

    def approve(self, card_id, text="승인", date=100, body=None):
        body = body or al.pending_cards(QUEUE)[card_id]
        card = {"text": f"🟡 {card_id}  제목 [{al.digest(body)}]\n무엇  x", "from": {"is_bot": True}}
        return msg(text, date=date, reply_to_message=card)

    def test_runs_approved_card_and_stays_quiet_after_success(self):
        self.go(self.approve(A))
        self.assertEqual(self.ran, [(A, "승인")])
        self.assertEqual(len(self.said), 1)
        self.assertIn("접수", self.said[0])

    def test_reports_unfinished_card_with_its_status(self):
        self.go(self.approve(B), finish=False)
        self.assertIn("끝나지 않았습니다", self.said[-1])
        self.assertIn("착수가 이어짐", self.said[-1])

    def test_stranger_is_ignored_silently(self):
        self.go(msg(f"승인 {A}", **{"from": {"id": 7}}))
        self.assertEqual((self.ran, self.said), ([], []))

    def test_unknown_done_and_conflicting_do_not_run(self):
        self.go(msg("승인 AP-20261001-01"), msg(f"승인 {A}"), msg(f"반려 {A}"), msg("응"))
        self.assertEqual(self.ran, [])
        self.assertEqual(len(self.said), 3)

    def test_duplicate_approval_runs_once(self):
        self.go(self.approve(A), self.approve(A, f"승인 {A}"))
        self.assertEqual(self.ran, [(A, "승인")])

    def test_changed_or_unseen_card_is_shown_again_instead_of_run(self):
        self.go(self.approve(A, body="\n- 액션: 예전 내용\n"), msg(f"승인 {B}", date=100))
        self.assertEqual(self.ran, [])
        self.assertEqual(len(self.said), 2)
        # 다시 보여 준 카드에 답장하면 실행된다.
        self.go(msg("승인", date=al.offered()[A][1] + 5,
                    reply_to_message={"text": self.said[0], "from": {"is_bot": True}}))
        self.assertEqual(self.ran, [(A, "승인")])

    def test_plain_approval_shows_the_only_card_then_runs_on_second(self):
        al.QUEUE.write_text(QUEUE.replace(f"### {B}\n", ""), encoding="utf-8")
        self.go(msg("승인", date=100), msg("승인", date=101))
        self.assertEqual(self.ran, [])
        self.assertIn("내용 확인", self.said[0])
        shown_at = al.offered()[A][1]
        self.go(msg("승인", date=shown_at - 1))  # 보여 주기 전에 쓴 메시지
        self.assertEqual(self.ran, [])
        self.go(msg("승인", date=al.offered()[A][1] + 5))
        self.assertEqual(self.ran, [(A, "승인")])

    def test_offer_is_used_once(self):
        self.go(msg(f"승인 {A}", date=100))
        at = al.offered()[A][1]
        self.go(msg(f"승인 {A}", date=at + 5), finish=False)
        self.go(msg(f"승인 {A}", date=at + 60), finish=False)
        self.assertEqual(len(self.ran), 1)

    def test_plain_rejection_is_confirmed_too(self):
        al.QUEUE.write_text(QUEUE.replace(f"### {B}\n", ""), encoding="utf-8")
        self.go(msg("반려", date=100))
        self.assertEqual(self.ran, [])
        self.go(msg("반려", date=al.offered()[A][1] + 5))
        self.assertEqual(self.ran, [(A, "반려")])

    def test_long_card_is_shown_in_full(self):
        al.QUEUE.write_text(QUEUE.replace("- 액션: 머지", "- 액션: " + "가" * 8000 + "끝"), encoding="utf-8")
        self.go(msg(f"승인 {A}", date=100))
        self.assertEqual("".join(self.said).count("가"), 8000)
        self.assertIn("끝", "".join(self.said))
        self.assertLess(max(map(len, self.said)), 4096)
        self.go(msg("승인", date=al.offered()[A][1] + 5,
                    reply_to_message={"text": self.said[-1], "from": {"is_bot": True}}))
        self.assertEqual(self.ran, [(A, "승인")])

    def test_broken_offer_file_shows_again(self):
        al.OFFERED.write_text("{", encoding="utf-8")
        self.go(msg(f"승인 {A}", date=100))
        self.assertIn(A, al.offered())

    def test_undelivered_offer_does_not_count_as_seen(self):
        self.delivered = False
        self.go(msg(f"승인 {A}", date=100))
        self.assertEqual(al.offered(), {})

    def test_offer_expires_and_is_bound_to_content(self):
        self.go(msg(f"승인 {A}", date=100))
        fingerprint, at = al.offered()[A]
        self.assertTrue(al.saw_offer(A, fingerprint, at + 5))
        self.assertFalse(al.saw_offer(A, fingerprint, at + al.OFFER_SECS + 1))
        self.assertFalse(al.saw_offer(A, "00000000", at + 5))

    def test_plain_approval_with_several_or_no_cards_asks(self):
        self.go(msg("승인", date=100))
        self.assertIn(A, self.said[0])
        self.assertIn(B, self.said[0])
        al.QUEUE.write_text("## 대기 중\n\n(없음)\n", encoding="utf-8")
        self.go(msg("승인", date=100))
        self.assertIn("없습니다", self.said[1])
        self.assertEqual(self.ran, [])

    def test_status_line_does_not_change_digest(self):
        card = al.pending_cards(QUEUE)[A]
        self.assertEqual(al.digest(card), al.digest(card.replace("대기", "대기 (24시간째)")))
        self.assertNotEqual(al.digest(card), al.digest(card.replace("머지", "삭제")))

    def test_rejection_needs_no_fingerprint(self):
        self.go(msg(f"반려 {A}", date=100))
        self.assertEqual(self.ran, [(A, "반려")])

    def test_reply_sent_before_last_run_ended_is_not_rerun(self):
        al.EXEC_LOG.write_text(f"[2026-12-15 22:00:00] 승인 {A} 종료 rc=0\n", encoding="utf-8")
        ended = al.last_run(A)
        self.go(self.approve(A, date=ended - 60))
        self.assertEqual(self.ran, [])
        self.go(self.approve(A, date=ended + 60))
        self.assertEqual(self.ran, [(A, "승인")])

    def main(self, api):
        al.TOKEN_FILE.write_text("TELEGRAM_BOT_TOKEN=t\n")
        al.TOKEN_FILE.chmod(0o600)
        al.CHAT_FILE.write_text("TELEGRAM_CHAT_ID=42\n")
        with mock.patch.object(al, "api", api), mock.patch.object(al.sys, "argv", ["x"]), \
                mock.patch.object(al, "handle", lambda *a: self.ran.append("handle")):
            return al.main()

    def test_main_confirms_before_handling(self):
        calls = []

        def api(token, method, params):
            calls.append(params.get("offset"))
            self.assertEqual(self.ran, [])
            return [{"update_id": 7}]
        self.assertEqual(self.main(api), 0)
        self.assertEqual((calls, self.ran), ([None, 8], ["handle"]))
        self.assertTrue(al.HEARTBEAT.exists())

    def test_main_does_not_handle_when_confirm_fails(self):
        def api(token, method, params):
            if "offset" in params:
                raise OSError
            return [{"update_id": 7}]
        self.assertEqual(self.main(api), 3)
        self.assertEqual(self.ran, [])
        self.assertFalse(al.HEARTBEAT.exists())


if __name__ == "__main__":
    unittest.main()
