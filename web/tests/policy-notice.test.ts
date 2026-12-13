// 개인정보처리방침 개정 공지 노출 조건.
import { describe, expect, it } from "vitest";
import { POLICY_NOTICE_UNTIL, shouldShowPolicyNotice } from "@/components/PolicyNotice";

const before = Date.parse("2026-12-10T12:00:00Z");

describe("shouldShowPolicyNotice", () => {
  it("shows on public pages in both languages until the end date", () => {
    expect(shouldShowPolicyNotice(before, "/", false)).toBe(true);
    expect(shouldShowPolicyNotice(before, "/en/glossary", false)).toBe(true);
  });
  it("hides once dismissed, after the end date, and on admin screens", () => {
    expect(shouldShowPolicyNotice(before, "/", true)).toBe(false);
    expect(shouldShowPolicyNotice(POLICY_NOTICE_UNTIL, "/", false)).toBe(false);
    expect(shouldShowPolicyNotice(before, "/admin/analytics", false)).toBe(false);
  });
  it("stays out of the way on the play screen", () => {
    expect(shouldShowPolicyNotice(before, "/game/play/12", false)).toBe(false);
    expect(shouldShowPolicyNotice(before, "/en/game/play", false)).toBe(false);
    expect(shouldShowPolicyNotice(before, "/game/new", false)).toBe(true);
  });
});
