import { describe, it, expect, beforeEach, vi } from "vitest";
import { wpClient, customClient, getStoredToken, setStoredToken, getStoredUser, setStoredUser, ApiError } from "./apiClient";
import { clearRequestCache } from "./requestCache";

function jsonResponse(body, ok = true, status = 200) {
  return {
    ok,
    status,
    statusText: "status",
    text: async () => JSON.stringify(body),
  };
}

beforeEach(() => {
  localStorage.clear();
  clearRequestCache();
  vi.restoreAllMocks();
});

describe("token/user storage round-trip", () => {
  it("stores and retrieves the auth token", () => {
    expect(getStoredToken()).toBeNull();
    setStoredToken("abc123");
    expect(getStoredToken()).toBe("abc123");
  });

  it("clears the token when set to a falsy value", () => {
    setStoredToken("abc123");
    setStoredToken(null);
    expect(getStoredToken()).toBeNull();
  });

  it("stores and retrieves the cached user as parsed JSON", () => {
    setStoredUser({ id: 1, email: "a@b.com" });
    expect(getStoredUser()).toEqual({ id: 1, email: "a@b.com" });
  });

  it("dispatches a c767-auth-changed event when the token changes", () => {
    const handler = vi.fn();
    window.addEventListener("c767-auth-changed", handler);
    setStoredToken("xyz");
    expect(handler).toHaveBeenCalledTimes(1);
    window.removeEventListener("c767-auth-changed", handler);
  });

  it("dispatches a c767-auth-changed event when the cached user changes", () => {
    const handler = vi.fn();
    window.addEventListener("c767-auth-changed", handler);
    setStoredUser({ id: 1, profilePhoto: "https://example.com/avatar.jpg" });
    expect(handler).toHaveBeenCalledTimes(1);
    window.removeEventListener("c767-auth-changed", handler);
  });
});

describe("wpClient/customClient request building", () => {
  it("GET builds a query string, skipping empty/undefined/null params", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);

    await wpClient.get("/listing", { search: "cafe", empty: "", missing: undefined, nil: null });

    const [url] = fetchMock.mock.calls[0];
    expect(url).toContain("search=cafe");
    expect(url).not.toContain("empty=");
    expect(url).not.toContain("missing=");
    expect(url).not.toContain("nil=");
  });

  it("attaches a Bearer token when one is stored", async () => {
    setStoredToken("my-token");
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);

    await customClient.get("/vendor-products/mine");

    const [, options] = fetchMock.mock.calls[0];
    expect(options.headers.get("Authorization")).toBe("Bearer my-token");
  });

  it("sends a public catalogue GET without headers that require a CORS preflight", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);

    await customClient.get("/shop/products");

    const [, options] = fetchMock.mock.calls[0];
    expect([...options.headers]).toEqual([]);
    expect(options.body).toBeUndefined();
  });

  it("never sets Content-Type for a FormData body, letting the browser set the multipart boundary", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);

    const form = new FormData();
    form.append("name", "test");
    await customClient.post("/vendor-products", form);

    const [, options] = fetchMock.mock.calls[0];
    expect(options.headers.has("Content-Type")).toBe(false);
    expect(options.body).toBe(form);
  });

  it("sets Content-Type: application/json for a plain object body", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);

    await customClient.post("/uniform-quotes", { name: "test" });

    const [, options] = fetchMock.mock.calls[0];
    expect(options.headers.get("Content-Type")).toBe("application/json");
    expect(options.body).toBe(JSON.stringify({ name: "test" }));
  });

  it("preserves caller-supplied headers without adding a second value for the same name", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);

    await customClient.post("/uniform-quotes", { name: "test" }, {
      headers: { "content-type": "application/json; charset=utf-8" },
    });

    const [, options] = fetchMock.mock.calls[0];
    expect(options.headers.get("Content-Type")).toBe("application/json; charset=utf-8");
  });

  it("throws an ApiError with the server's message on a non-ok response", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ message: "Incorrect email or password." }, false, 401));
    vi.stubGlobal("fetch", fetchMock);

    await expect(customClient.post("/auth/login", { email: "a@b.com", password: "wrong" })).rejects.toMatchObject({
      name: "ApiError",
      status: 401,
      message: "Incorrect email or password.",
    });
  });

  it("ApiError falls back to the response statusText when the server sends no message", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({}, false, 500));
    vi.stubGlobal("fetch", fetchMock);

    await expect(customClient.get("/shop/products")).rejects.toBeInstanceOf(ApiError);
  });

  it("turns a non-JSON success response into a clear integration error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      statusText: "OK",
      text: async () => "<html>proxy error</html>",
    }));

    await expect(customClient.get("/shop/products")).rejects.toMatchObject({
      name: "ApiError",
      status: 502,
      message: "The server returned an invalid response.",
    });
  });

  it("retries one transient GET failure without retrying writes", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ message: "Temporarily unavailable." }, false, 503))
      .mockResolvedValueOnce(jsonResponse({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(customClient.get("/shop/products", {}, { retryDelayMs: 0 })).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    fetchMock.mockClear();
    fetchMock.mockResolvedValue(jsonResponse({ message: "Temporarily unavailable." }, false, 503));
    await expect(customClient.post("/uniform-quotes", { name: "test" })).rejects.toBeInstanceOf(ApiError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not clear a replacement session when a delayed draft request returns 401", async () => {
    let respond;
    vi.stubGlobal("fetch", () => new Promise((resolve) => { respond = resolve; }));
    setStoredToken("old-session");
    const old = customClient.post("/listings/draft", {});
    setStoredToken("new-session");
    setStoredUser({ id: 22 });
    respond(jsonResponse({ code: "c767_expired_token" }, false, 401));
    await expect(old).rejects.toMatchObject({ status: 401 });
    expect(getStoredUser()).toEqual({ id: 22 });
    expect(getStoredToken()).toBe("new-session");
  });

  it("clears a stale local session when an authenticated request returns 401", async () => {
    setStoredToken("expired-token");
    setStoredUser({ id: 1, email: "owner@example.com" });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({
      code: "c767_expired_token",
      message: "Token expired.",
    }, false, 401)));

    await expect(customClient.get("/listings/mine")).rejects.toBeInstanceOf(ApiError);
    expect(getStoredToken()).toBeNull();
    expect(getStoredUser()).toBeNull();
  });

  it("keeps the session when a route returns a non-authentication 401", async () => {
    setStoredToken("still-valid-token");
    setStoredUser({ id: 1, email: "owner@example.com" });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({
      code: "rest_forbidden",
      message: "Sorry, you are not allowed to do that.",
    }, false, 401)));

    await expect(customClient.post("/community/posts", { text: "Update" })).rejects.toBeInstanceOf(ApiError);
    expect(getStoredToken()).toBe("still-valid-token");
    expect(getStoredUser()).toEqual({ id: 1, email: "owner@example.com" });
  });
});
