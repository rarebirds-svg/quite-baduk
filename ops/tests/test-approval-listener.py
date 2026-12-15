#!/usr/bin/env python3
# approval-listener.py의 본인 확인·명령 해석·큐 조회·처리 흐름을 네트워크 없이 검증한다.
from __future__ import annotations

import importlib.util
import tempfile
import unittest
from pathlib import Path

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
        original = al.QUEUE
        self.addCleanup(lambda: setattr(al, "QUEUE", original))
        al.QUEUE = Path(tmp.name) / "q.md"
        al.QUEUE.write_text(QUEUE, encoding="utf-8")
        self.said, self.ran = [], []

    def go(self, *messages, finish=True):
        def run(card_id, decision):
            self.ran.append((card_id, decision))
            if finish:
                al.QUEUE.write_text(QUEUE.replace(f"### {card_id}\n", "### 완료\n"), encoding="utf-8")
            return 0 if finish else 1
        al.handle([{"update_id": i, "message": m} for i, m in enumerate(messages)], OWNER, self.said.append, run)

    def test_runs_approved_card_and_stays_quiet_after_success(self):
        self.go(msg(f"승인 {A}"))
        self.assertEqual(self.ran, [(A, "승인")])
        self.assertEqual(len(self.said), 1)
        self.assertIn("접수", self.said[0])

    def test_reports_unfinished_card_with_its_status(self):
        self.go(msg(f"승인 {B}"), finish=False)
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
        self.go(msg(f"승인 {A}"), msg(f"승인 {A}"))
        self.assertEqual(self.ran, [(A, "승인")])


if __name__ == "__main__":
    unittest.main()
