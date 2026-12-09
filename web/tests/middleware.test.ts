// 미들웨어 — /en rewrite, 언어 쿠키·Accept-Language 기반 이동, 로봇 예외.
import { describe, it, expect } from "vitest";
import { NextRequest } from "next/server";

import { middleware } from "../middleware";

function req(path: string, headers: Record<string, string> = {}) {
  return new NextRequest(new URL(path, "https://inkbaduk.com"), { headers });
}

describe("middleware", () => {
  it("passes the locale of /en paths downstream without an absolute rewrite", () => {
    const res = middleware(req("/en/daily"));
    // 실제 라우트 연결은 next.config.js beforeFiles rewrite 몫 — 미들웨어는 출처를 만들지 않는다.
    expect(res.headers.get("x-middleware-rewrite")).toBeNull();
    expect(res.headers.get("x-middleware-next")).toBe("1");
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

  it("uses the forwarded public host behind a proxy", () => {
    const res = middleware(
      new NextRequest(new URL("/", "http://localhost:3000"), {
        headers: {
          "accept-language": "en-US",
          "x-forwarded-proto": "https",
          "x-forwarded-host": "www.inkbaduk.com",
        },
      }),
    );
    expect(res.headers.get("location")).toBe("https://www.inkbaduk.com/en");
  });

  it("never sends visitors to https://localhost when the proxy rewrites Host", () => {
    const res = middleware(
      new NextRequest(new URL("/glossary", "https://localhost:3000"), {
        headers: { "accept-language": "en-US", "x-forwarded-proto": "https", host: "localhost:3000" },
      }),
    );
    expect(res.headers.get("location")).toBe("https://inkbaduk.com/en/glossary");
  });

  it("keeps plain local http origins for dev and e2e", () => {
    const res = middleware(
      new NextRequest(new URL("/", "http://localhost:13000"), {
        headers: { "accept-language": "en-US", host: "localhost:13000" },
      }),
    );
    expect(res.headers.get("location")).toBe("http://localhost:13000/en");
  });

  it("handles the Cloudflare tunnel setup (public https, server on plain http)", () => {
    const proxied = (path: string, headers: Record<string, string> = {}) =>
      new NextRequest(new URL(path, "http://localhost:3000"), {
        headers: { host: "www.inkbaduk.com", "x-forwarded-proto": "https", ...headers },
      });
    const en = middleware(proxied("/en/daily"));
    expect(en.headers.get("x-middleware-rewrite")).toBeNull();
    expect(en.headers.get("x-middleware-request-x-inkbaduk-locale")).toBe("en");
    const redirect = middleware(proxied("/", { "accept-language": "en-US" }));
    expect(redirect.headers.get("location")).toBe("https://www.inkbaduk.com/en");
    const neutral = middleware(proxied("/en/admin?x=1"));
    expect(neutral.headers.get("location")).toBe("https://www.inkbaduk.com/admin?x=1");
  });
});
