import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AIDesignStudioPage from "./AIDesignStudioPage";

vi.mock("../lib/config", () => ({ config: { customApiUrl: "https://studio.test/api" }, isLiveApi: true }));

const reply = (data, status = 200) => ({ ok: status === 200, status, json: async () => data });
const session = { authenticated: true, limit: 2, remaining: 1 };

async function openDetails(signedIn = true) {
  if (signedIn) {
    localStorage.setItem("c767_auth_token", "synthetic-session");
    localStorage.setItem("c767_auth_user", JSON.stringify({ id: 17, profilePhoto: "a", profilePhotoFallback: "b" }));
  }
  render(<MemoryRouter><AIDesignStudioPage /></MemoryRouter>);
  await screen.findByText("AI connected");
  for (const name of [/Jersey/, /Choose style/, /Modern & Bold/, /Your details/]) {
    fireEvent.click(screen.getByRole("button", { name }));
  }
  fireEvent.change(screen.getByPlaceholderText(/Island FC/), { target: { value: "Fixture Club" } });
  if (signedIn) fireEvent.click(screen.getByRole("button", { name: /Generate Design/ }));
}

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(reply({ configured: true })));
});

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe("standalone design generation", () => {
  it("sends member authorization, an owned project and a request ID to the secured handler", async () => {
    fetch.mockResolvedValueOnce(reply(session))
      .mockResolvedValueOnce(reply({ projectId: "owned-project" }))
      .mockResolvedValueOnce(reply({ b64: "eA==", mimeType: "image/webp", previewOnly: true }));
    await openDetails();
    expect(await screen.findByText("Your design is ready")).toBeInTheDocument();
    const [path, options] = fetch.mock.calls[3];
    expect(path).toBe("/api/generate-design");
    expect(options.headers).toMatchObject({
      Authorization: "Bearer synthetic-session",
      "X-C767-Request-Id": expect.any(String),
    });
    expect(JSON.parse(options.body)).toMatchObject({ projectId: "owned-project", brandName: "Fixture Club" });
    expect(screen.getByRole("img")).toHaveAttribute("src", "data:image/webp;base64,eA==");
  });

  it("takes guests to buyer sign-in before making generation requests", async () => {
    await openDetails(false);
    expect(screen.getByRole("link", { name: /Sign in/ })).toHaveAttribute("href", "/auth/login?redirect=%2Fdesign-studio&buyer=1");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("stops without reserving when the quota is exhausted", async () => {
    fetch.mockResolvedValueOnce(reply({ ...session, remaining: 0 })).mockResolvedValueOnce(reply({ projectId: "owned-project" }));
    await openDetails();
    expect(await screen.findByRole("alert")).toHaveTextContent("allowance");
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("handles an expired generation request without automatically retrying it", async () => {
    fetch.mockResolvedValueOnce(reply(session))
      .mockResolvedValueOnce(reply({ projectId: "owned-project" }))
      .mockResolvedValueOnce(reply({ error: "Sign in again.", requiresAccount: true }, 401));
    await openDetails();
    expect(await screen.findByRole("alert")).toHaveTextContent("Sign in again.");
    expect(screen.getByRole("link", { name: /Sign in to generate/ })).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(4);
  });
});
