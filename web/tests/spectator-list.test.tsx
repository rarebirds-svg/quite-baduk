// 관전자 목록 — 하트비트 전송·표시·떠날 때 leave 호출 검증.
import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/appShell", () => ({ IS_APP_SHELL: false }));

import { SpectatorList, useSpectators, type SpectatorsPayload } from "@/components/SpectatorList";

function Harness({ live }: { live: boolean }) {
  const data = useSpectators(7, live);
  return <SpectatorList data={data} />;
}

const payload: SpectatorsPayload = {
  total: 4,
  guests: 2,
  viewers: [
    { nickname: "me", country: "KR", is_you: true },
    { nickname: "bob", country: null, is_you: false },
  ],
  heartbeat_sec: 10,
};

describe("SpectatorList", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    fetchMock = vi.fn(async () => new Response(JSON.stringify(payload), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("진행 중이면 하트비트를 보내고 총원·닉네임·손님 수를 보여준다", async () => {
    const { unmount } = render(<Harness live />);
    await waitFor(() => expect(screen.getByText("bob")).toBeTruthy());
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/spectate/7/presence");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body).viewer_id).toBeTruthy();
    expect(screen.getByText("me")).toBeTruthy();
    expect(screen.getByRole("heading").textContent).toMatch(/4/);
    expect(screen.getByText(/2/, { selector: "li" })).toBeTruthy();

    act(() => unmount());
    const last = fetchMock.mock.calls.at(-1)!;
    expect(last[0]).toBe("/api/spectate/7/presence/leave");
  });

  it("종료 대국에서는 아무것도 보내지 않고 숨긴다", () => {
    const { container } = render(<Harness live={false} />);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(container.innerHTML).toBe("");
  });
});
