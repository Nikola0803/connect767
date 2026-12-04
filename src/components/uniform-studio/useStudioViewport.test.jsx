import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import useStudioViewport from "./useStudioViewport";

let viewport;
function Workspace() {
  const { shellRef, keyboardOpen, compact } = useStudioViewport();
  return <div ref={shellRef} data-testid="shell" data-keyboard-open={keyboardOpen} data-compact={compact}><textarea aria-label="Prompt" /><button>Minimize</button></div>;
}
beforeEach(() => {
  viewport = new EventTarget();
  viewport.height = 844;
  viewport.scale = 1;
  viewport.offsetTop = 0;
  vi.stubGlobal("visualViewport", viewport);
  vi.stubGlobal("innerWidth", 390);
  vi.stubGlobal("innerHeight", 844);
  vi.stubGlobal("matchMedia", () => Object.assign(new EventTarget(), { matches: true }));
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
describe("studio visual viewport", () => {
  it("fits the visual viewport and retains keyboard layout until the keyboard closes", () => {
    render(<Workspace />);
    act(() => screen.getByRole("textbox").focus());
    act(() => { viewport.height = 440; viewport.dispatchEvent(new Event("resize")); });
    expect(screen.getByTestId("shell")).toHaveAttribute("data-keyboard-open", "true");
    expect(screen.getByTestId("shell").style.getPropertyValue("--studio-viewport-height")).toBe("440px");
    act(() => screen.getByRole("button").focus());
    expect(screen.getByTestId("shell")).toHaveAttribute("data-keyboard-open", "true");
    act(() => { viewport.height = 844; viewport.dispatchEvent(new Event("resize")); });
    expect(screen.getByTestId("shell")).toHaveAttribute("data-keyboard-open", "false");
  });
  it("does not treat landscape resizing without an input focus as a keyboard", () => {
    render(<Workspace />);
    act(() => { viewport.height = 390; viewport.dispatchEvent(new Event("resize")); });
    expect(screen.getByTestId("shell")).toHaveAttribute("data-keyboard-open", "false");
  });

  it("preserves the workspace while a focused user pinch-zooms", () => {
    render(<Workspace />);
    act(() => screen.getByRole("textbox").focus());
    act(() => {
      viewport.scale = 2;
      viewport.height = 420;
      viewport.offsetTop = 120;
      viewport.dispatchEvent(new Event("resize"));
    });
    const shell = screen.getByTestId("shell");
    expect(shell).toHaveAttribute("data-keyboard-open", "false");
    expect(shell.style.getPropertyValue("--studio-viewport-height")).toBe("844px");
    expect(shell.style.getPropertyValue("--studio-viewport-top")).toBe("0px");
  });

  it("fits a landscape keyboard even when the layout and visual viewports both resize", () => {
    render(<Workspace />);
    act(() => screen.getByRole("textbox").focus());
    act(() => {
      vi.stubGlobal("innerWidth", 844);
      vi.stubGlobal("innerHeight", 390);
      viewport.height = 390;
      viewport.dispatchEvent(new Event("resize"));
    });
    const shell = screen.getByTestId("shell");
    expect(shell).toHaveAttribute("data-keyboard-open", "false");
    act(() => {
      vi.stubGlobal("innerHeight", 250);
      viewport.height = 250;
      viewport.offsetTop = 18;
      viewport.dispatchEvent(new Event("resize"));
    });
    expect(shell).toHaveAttribute("data-keyboard-open", "true");
    expect(shell.style.getPropertyValue("--studio-viewport-top")).toBe("18px");
    expect(shell.style.getPropertyValue("--studio-viewport-height")).toBe("250px");
  });
});
