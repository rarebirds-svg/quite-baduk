// 구글 연동 권유 카드 — 기능이 켜지고, 세션이 있고, 아직 연동 전일 때만 보인다.
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state: { google: boolean; session: Record<string, unknown> | null } = {
  google: true,
  session: { nickname: "tester", account: null },
};

vi.mock("@/lib/api", () => ({
  api: vi.fn((path: string) =>
    path === "/api/auth/providers"
      ? Promise.resolve({ google: state.google })
      : Promise.resolve(state.session),
  ),
}));
vi.mock("@/store/authStore", () => ({
  useAuthStore: (sel: (s: unknown) => unknown) =>
    sel({ session: state.session, setSession: vi.fn() }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { toast } from "sonner";
import SaveGamesNudge from "@/components/SaveGamesNudge";
import { resetGoogleLinkCache } from "@/lib/hooks/useGoogleLink";

beforeEach(() => {
  resetGoogleLinkCache();
  state.google = true;
  state.session = { nickname: "tester", account: null };
  window.history.replaceState(null, "", "/game/play/7");
});

describe("SaveGamesNudge", () => {
  it("offers Google linking that returns to the current page", async () => {
    render(<SaveGamesNudge />);
    const link = await screen.findByRole("link");
    expect(link.getAttribute("href")).toBe(
      `/api/auth/google/start?next=${encodeURIComponent("/game/play/7")}`,
    );
  });

  it("stays hidden once the session is linked", async () => {
    state.session = { nickname: "tester", account: { email: "a@b.c" } };
    const { container } = render(<SaveGamesNudge />);
    await new Promise((r) => setTimeout(r, 0));
    expect(container).toBeEmptyDOMElement();
  });

  it("stays hidden when Google linking is off on the server", async () => {
    state.google = false;
    const { container } = render(<SaveGamesNudge />);
    await new Promise((r) => setTimeout(r, 0));
    expect(container).toBeEmptyDOMElement();
  });

  it("announces a finished link and cleans the URL", async () => {
    window.history.replaceState(null, "", "/history?linked=1");
    render(<SaveGamesNudge variant="history" />);
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(window.location.search).toBe("");
  });
});
