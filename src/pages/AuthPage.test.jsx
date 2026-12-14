import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { login, register } from "../lib/authClient";
import AuthPage from "./AuthPage";

vi.mock("../lib/authClient", () => ({ login: vi.fn(), register: vi.fn() }));

function Destination() {
  const { pathname, search, hash } = useLocation();
  return <h1>{pathname + search + hash}</h1>;
}

function renderAuth(path) {
  return render(<MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/auth/*" element={<AuthPage />} />
    <Route path="*" element={<Destination />} />
  </Routes></MemoryRouter>);
}

const profile = "/listings/island-designer?tab=photos#network";
const continuation = `?redirect=${encodeURIComponent(profile)}&member=1`;
const memberCredentials = { name: "Network Test Member", email: "network-member@example.test", password: "Test-only-password" };

function submitMemberSignup() {
  fireEvent.change(screen.getByLabelText("Full name"), { target: { value: memberCredentials.name } });
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: memberCredentials.email } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: memberCredentials.password } });
  fireEvent.change(screen.getByLabelText("Confirm password"), { target: { value: memberCredentials.password } });
  fireEvent.click(screen.getByRole("checkbox", { name: /agree/ }));
  fireEvent.click(screen.getByRole("button", { name: "Create account" }));
}

function submitMemberSignIn() {
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: memberCredentials.email } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: memberCredentials.password } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in", exact: true }));
}

beforeEach(() => {
  localStorage.clear();
  vi.resetAllMocks();
});

describe("AuthPage minimalist authentication layout", () => {
  it("shows the streamlined sign-in experience", () => {
    renderAuth("/auth/login");

    expect(screen.getByRole("heading", { name: "Welcome back" })).toBeVisible();
    expect(screen.getByText("Manage your listings, orders, and uniform designs.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Sign In" })).toHaveClass("bg-primary-600", "text-white");
    expect(screen.getByRole("button", { name: "Sign in" })).not.toHaveTextContent("→");
    expect(screen.getByRole("link", { name: "Create an account" })).toHaveAttribute("href", "/auth/register");
    expect(screen.getByLabelText("Email")).toHaveClass("pl-10", "sm:pl-10");
    expect(screen.getByLabelText("Password")).toHaveClass("pl-10", "sm:pl-10", "pr-10", "sm:pr-10");
  });

  it("shows the buyer registration fields", () => {
    renderAuth("/auth/register/buyer");

    expect(screen.getByRole("heading", { name: "Create your buyer account" })).toBeVisible();
    expect(screen.getByLabelText("Full name")).toBeVisible();
    expect(screen.getByLabelText("Confirm password")).toBeVisible();
    expect(screen.queryByText("At least 8 characters")).not.toBeInTheDocument();
    fireEvent.focus(screen.getByLabelText("Password"));
    expect(screen.getByText("At least 8 characters")).toBeVisible();
    expect(screen.getByRole("button", { name: "Create account" })).not.toHaveTextContent("→");
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/auth/login");
  });

  it("uses the same active green tab treatment in both states", () => {
    renderAuth("/auth/register/buyer");
    const tabs = screen.getByRole("button", { name: "Register" }).parentElement;
    expect(within(tabs).getByRole("button", { name: "Register" })).toHaveClass("bg-primary-600", "text-white");
  });

  it("keeps a safe studio return path while switching between sign in and registration", () => {
    renderAuth("/auth/login?redirect=%2Funiforms%3Fsport%3Dsoccer");

    expect(screen.getByRole("link", { name: "Create an account" })).toHaveAttribute(
      "href",
      "/auth/register/buyer?redirect=%2Funiforms%3Fsport%3Dsoccer&buyer=1",
    );
    fireEvent.click(screen.getByRole("button", { name: "Register" }));
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      "/auth/login?redirect=%2Funiforms%3Fsport%3Dsoccer&buyer=1",
    );
  });

  it("registers through the private customer flow and returns to the same listing", async () => {
    register.mockResolvedValue({ token: "test-token", user: { accountType: "customer" } });
    renderAuth(`/auth/login${continuation}`);

    const signup = screen.getByRole("link", { name: "Create an account" });
    expect(signup).toHaveAttribute("href", `/auth/register/member${continuation}`);
    fireEvent.click(signup);
    expect(screen.getByRole("heading", { name: "Create your member account" })).toBeVisible();
    submitMemberSignup();

    expect(await screen.findByRole("heading", { name: profile })).toBeVisible();
    expect(register).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ ...memberCredentials, accountType: "customer" }));
  });

  it("returns an existing member to the listing after ordinary sign-in", async () => {
    login.mockResolvedValue({ token: "test-token", user: { accountType: "customer" } });
    renderAuth(`/auth/login${continuation}`);
    submitMemberSignIn();
    expect(await screen.findByRole("heading", { name: profile })).toBeVisible();
    expect(register).not.toHaveBeenCalled();
  });

  it("preserves the listing when verification leads back to a fresh sign-in page", async () => {
    register.mockResolvedValue({ verificationRequired: true });
    login.mockResolvedValue({ token: "test-token", user: { accountType: "customer" } });
    const signup = renderAuth(`/auth/register/member${continuation}`);
    submitMemberSignup();
    expect(await screen.findByRole("link", { name: "Return to sign in" })).toHaveAttribute("href", `/auth/login${continuation}`);
    signup.unmount();

    renderAuth("/auth/login");
    submitMemberSignIn();
    expect(await screen.findByRole("heading", { name: profile })).toBeVisible();
  });

  it("falls back to the directory when the member return is external", async () => {
    register.mockResolvedValue({ token: "test-token", user: { accountType: "customer" } });
    renderAuth("/auth/register/member?redirect=https%3A%2F%2Foutside.example&member=1");
    submitMemberSignup();
    expect(await screen.findByRole("heading", { name: "/listings" })).toBeVisible();
  });
});
