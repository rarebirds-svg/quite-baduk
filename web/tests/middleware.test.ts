// 미들웨어 — /en rewrite, 언어 쿠키·Accept-Language 기반 이동, 로봇 예외.
import { describe, it, expect } from "vitest";
import { NextRequest } from "next/server";

import { middleware } from "../middleware";

function req(path: string, headers: Record<string, string> = {}) {
  return new NextRequest(new URL(path, "https://inkbaduk.com"), { headers });
}

describe("middleware", () => {
  it("rewrites /en paths to the bare route and passes the locale downstream", () => {
    const res = middleware(req("/en/daily"));
    expect(res.headers.get("x-middleware-rewrite")).toBe("http://inkbaduk.com/daily");
    expect(res.headers.get("x-middleware-request-x-inkbaduk-locale")).toBe("en");
    expect(res.headers.get("x-middleware-request-x-inkbaduk-path")).toBe("/daily");
    expect(res.cookies.get("locale")?.value).toBe("en");
  });

  it("sends /en/admin to the language-neutral admin path", () => {
    const res = middleware(req("/en/admin"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("https://inkbaduk.com/admin");
  });

  it("keeps Korean browsers on the unprefixed path", () => {
    const res = middleware(req("/daily", { "accept-language": "ko-KR,ko;q=0.9" }));
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("x-middleware-request-x-inkbaduk-locale")).toBe("ko");
  });

  it("redirects a first-time English browser to /en, keeping the query", () => {
    const res = middleware(req("/daily?d=3", { "accept-language": "en-US,en;q=0.9" }));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("https://inkbaduk.com/en/daily?d=3");
  });

  it("follows an explicit Korean choice over the browser language", () => {
    const res = middleware(
      req("/", { "accept-language": "en-US", cookie: "locale=ko" }),
    );
    expect(res.headers.get("location")).toBeNull();
  });

  it("follows a saved English choice", () => {
    const res = middleware(req("/spectate", { cookie: "locale=en" }));
    expect(res.headers.get("location")).toBe("https://inkbaduk.com/en/spectate");
  });

  it("never auto-redirects crawlers", () => {
    const res = middleware(
      req("/", { "accept-language": "en-US", "user-agent": "Mozilla/5.0 (compatible; Googlebot/2.1)" }),
    );
    expect(res.headers.get("location")).toBeNull();
  });

  it("does not language-redirect RSC prefetches without a saved choice", () => {
    const res = middleware(req("/daily", { "accept-language": "en-US", rsc: "1" }));
    expect(res.headers.get("location")).toBeNull();
  });

  it("passes the dev server's second pass over a rewritten /en request through", () => {
    const first = middleware(req("/en", { "accept-language": "en-US" }));
    const token = first.headers.get("x-middleware-request-x-inkbaduk-internal");
    expect(token).toBeTruthy();
    const second = middleware(
      req("/", { "accept-language": "en-US", "x-inkbaduk-internal": token as string }),
    );
    expect(second.headers.get("location")).toBeNull();
  });

  it("ignores a forged internal marker", () => {
    const res = middleware(req("/", { "accept-language": "en-US", "x-inkbaduk-internal": "x" }));
    expect(res.status).toBe(307);
  });

  it("keeps the server's own origin behind a TLS-terminating proxy", () => {
    // Cloudflare 터널 뒤: 공개 https, 서버 자신은 평문 http://localhost:3000
    const proxied = (path: string, headers: Record<string, string> = {}) =>
      new NextRequest(new URL(path, "http://localhost:3000"), {
        headers: { host: "www.inkbaduk.com", "x-forwarded-proto": "https", ...headers },
      });
    const rewrite = middleware(proxied("/en/daily"));
    expect(rewrite.headers.get("x-middleware-rewrite")).toBe("http://localhost:3000/daily");
    const redirect = middleware(proxied("/", { "accept-language": "en-US" }));
    expect(redirect.headers.get("location")).toBe("https://www.inkbaduk.com/en");
    const neutral = middleware(proxied("/en/admin?x=1"));
    expect(neutral.headers.get("location")).toBe("https://www.inkbaduk.com/admin?x=1");
  });
});
