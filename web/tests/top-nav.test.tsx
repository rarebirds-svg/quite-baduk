// 상단 메뉴 — 로그인 여부와 무관한 네 메뉴, 언어·테마 메뉴의 접근성 이름,
// 대국 화면의 얇은 머리줄을 확인한다.
import { beforeEach, describe, it, expect, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";

const path = vi.hoisted(() => ({ value: "/" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => path.value,
}));
vi.mock("@/lib/api", () => ({
  api: vi.fn().mockResolvedValue({}),
  API_BASE: "",
  authHeaders: () => ({}),
}));

import TopNav from "@/components/TopNav";
import { useAuthStore } from "@/store/authStore";
import { activeSection, chromeMode, sectionHref } from "@/lib/nav";

// 세션이 있으면 관리자 여부 조회가 끝난 뒤 상태가 한 번 더 바뀐다 — 그 갱신까지 기다린다.
const settle = () => act(async () => {});

beforeEach(() => {
  path.value = "/";
  useAuthStore.setState({ session: null, isAdmin: false });
});

describe("TopNav", () => {
  it("never exposes 'undefined' and names the language/theme menu", () => {
    // ThemeProvider 없이 렌더 → next-themes의 theme는 undefined (SSR/첫 렌더와 동일).
    const { container } = render(<TopNav />);
    expect(container.innerHTML).not.toContain("undefined");
    expect(screen.getByRole("button", { name: "언어·테마" })).toBeTruthy();
    for (const b of container.querySelectorAll("button")) {
      expect(b.getAttribute("aria-label") ?? "").not.toMatch(/Theme:/);
    }
  });

  it("shows the same menus before and after starting a session", async () => {
    const names = () =>
      Array.from(document.querySelectorAll("nav ul > li")).map((li) => li.textContent);
    const first = render(<TopNav />);
    expect(names()).toEqual(["대국", "관전", "배우기", "뉴스", "내 기록"]);
    expect(screen.getByRole("link", { name: "대국" }).getAttribute("href")).toBe("/#start");
    expect(screen.getByRole("link", { name: "뉴스" }).getAttribute("href")).toBe("/news");
    expect(screen.getByRole("link", { name: "바로 시작" })).toBeTruthy();
    first.unmount();

    useAuthStore.setState({ session: { nickname: "돌바람" } as never });
    render(<TopNav />);
    await settle();
    expect(names()).toEqual(["대국", "관전", "배우기", "뉴스", "내 기록"]);
    expect(screen.getByRole("link", { name: "대국" }).getAttribute("href")).toBe("/game/new");
    expect(screen.getByRole("link", { name: "내 기록" }).getAttribute("href")).toBe("/history");
    expect(screen.getByRole("button", { name: "돌바람" })).toBeTruthy();
  });

  it("marks the current menu", () => {
    path.value = "/spectate/pro";
    render(<TopNav />);
    expect(screen.getByRole("link", { name: "관전" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("link", { name: "대국" }).getAttribute("aria-current")).toBeNull();
  });

  it("slims down to logo and exit on the play screen", async () => {
    path.value = "/game/play/7";
    useAuthStore.setState({ session: { nickname: "돌바람" } as never });
    render(<TopNav />);
    await settle();
    expect(screen.getByRole("link", { name: /나가기/ }).getAttribute("href")).toBe("/");
    expect(screen.queryByRole("link", { name: "관전" })).toBeNull();
    expect(screen.queryByRole("button", { name: "돌바람" })).toBeNull();
  });
});

describe("nav helpers", () => {
  it("classifies play, viewer and ordinary screens in both languages", () => {
    expect(chromeMode("/game/play/3")).toBe("focus");
    expect(chromeMode("/en/game/play")).toBe("focus");
    expect(chromeMode("/spectate/41")).toBe("viewer");
    expect(chromeMode("/en/spectate/pro/9")).toBe("viewer");
    expect(chromeMode("/game/review/5")).toBe("viewer");
    expect(chromeMode("/spectate")).toBe("default");
    expect(chromeMode("/spectate/pro")).toBe("default");
    expect(chromeMode("/game/new")).toBe("default");
  });

  it("maps paths to menu sections", () => {
    expect(activeSection("/game/new")).toBe("play");
    expect(activeSection("/en/spectate/pro")).toBe("watch");
    expect(activeSection("/glossary/atari")).toBe("learn");
    expect(activeSection("/daily")).toBe("learn");
    expect(activeSection("/en/news")).toBe("news");
    expect(activeSection("/game/review/5")).toBe("records");
    expect(activeSection("/")).toBeNull();
  });

  it("sends visitors without a session to the start form", () => {
    expect(sectionHref("play", false)).toBe("/#start");
    expect(sectionHref("records", false)).toBe("/#start");
    expect(sectionHref("watch", false)).toBe("/spectate");
    expect(sectionHref("news", false)).toBe("/news");
    expect(sectionHref("records", true)).toBe("/history");
  });
});
