import React, { useState } from "react";
import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import useCoverGestures from "./useCoverGestures";

function editor({ naturalRatio = 4 / 3, position = "center", zoom = 1 } = {}) {
  const changed = vi.fn();
  function Frame({ src }) {
    const [crop, setCrop] = useState({ position, zoom });
    const handlers = useCoverGestures({
      src, naturalRatio, ...crop,
      onChange(next) {
        changed(next);
        setCrop(next);
      },
    });
    return <div tabIndex={0} {...handlers} />;
  }
  const { container, rerender, unmount } = render(<Frame src="photo.jpg" />);
  const frame = container.firstElementChild;
  frame.getBoundingClientRect = () => ({ width: 400, height: 300, left: 40, top: 20 });
  frame.setPointerCapture = vi.fn();
  function pointer(type, x, y, id = 1) {
    const e = new MouseEvent(type, { bubbles: true, clientX: x + 40, clientY: y + 20 });
    Object.defineProperty(e, "pointerId", { value: id });
    fireEvent(frame, e);
  }
  return {
    frame, changed, pointer, unmount,
    replace: () => rerender(<Frame src="replacement.jpg" />),
    last: () => changed.mock.lastCall[0],
  };
}

describe("manual cover gestures", () => {
  it("leaves taps alone and ignores stale pointers after cancellation or replacement", () => {
    const { pointer, changed, frame, replace } = editor();
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
      pointer("pointerdown", 50, 50);
      pointer("pointermove", 50, 50);
      pointer(type, 50, 50);
      pointer("pointermove", 80, 80);
    }
    expect(frame.setPointerCapture).toHaveBeenCalledWith(1);
    pointer("pointerdown", 50, 50);
    replace();
    pointer("pointermove", 80, 80);
    expect(changed).not.toHaveBeenCalled();
  });

  it("adds just enough zoom to pan a matching cover freely and clamps at the edges", () => {
    const { pointer, last } = editor();
    pointer("pointerdown", 200, 150);
    pointer("pointermove", 300, 180);
    expect(last()).toEqual({ position: "0% 30%", zoom: 1.5 });
    pointer("pointermove", 100, 120);
    expect(last()).toEqual({ position: "100% 70%", zoom: 1.5 });
    pointer("pointermove", 200, 150);
    expect(last()).toEqual({ position: "50% 50%", zoom: 1 });
    pointer("pointermove", 700, -300);
    expect(last()).toEqual({ position: "0% 100%", zoom: 2.5 });
  });

  it("uses the crop already available on wide artwork before increasing zoom", () => {
    const { pointer, last } = editor({ naturalRatio: 2 });
    pointer("pointerdown", 200, 150);
    pointer("pointermove", 250, 150);
    expect(last()).toEqual({ position: "25% 50%", zoom: 1 });
    pointer("pointermove", 250, 75);
    expect(last()).toEqual({ position: "40% 100%", zoom: 1.5 });
  });

  it("keeps a selected zoom and accumulates fine movements from a legacy position", () => {
    const { pointer, last } = editor({ position: "top-left", zoom: 2 });
    pointer("pointerdown", 200, 150);
    for (let i = 1; i <= 60; i++) pointer("pointermove", 200 - i, 150 - i);
    expect(last()).toEqual({ position: "15% 20%", zoom: 2 });
  });

  it("anchors a moving pinch and resumes single-finger panning without jumping", () => {
    const { pointer, last } = editor();
    pointer("pointerdown", 100, 150);
    pointer("pointerdown", 200, 150, 2);
    pointer("pointermove", 300, 150, 2);
    expect(last()).toEqual({ position: "25% 50%", zoom: 2 });
    pointer("pointerup", 300, 150, 2);
    pointer("pointermove", 140, 120);
    expect(last()).toEqual({ position: "15% 60%", zoom: 2 });
  });

  it("anchors wheel zoom at the cursor and removes the listener on unmount", () => {
    const { frame, last, unmount } = editor();
    const wheel = (deltaY) => fireEvent.wheel(frame, { clientX: 140, clientY: 95, deltaY });
    expect(wheel(-1)).toBe(false);
    expect(last().zoom).toBeGreaterThan(1);
    expect(last().position).toBe("25% 25%");
    wheel(-1000);
    expect(last().zoom).toBe(2.5);
    wheel(1000);
    expect(last().zoom).toBe(1);
    unmount();
    expect(wheel(-1)).toBe(true);
  });

  it("supports keyboard pan and zoom without swallowing navigation keys", () => {
    const { frame, last } = editor();
    expect(fireEvent.keyDown(frame, { key: "ArrowUp" })).toBe(false);
    expect(last()).toEqual({ position: "50% 55%", zoom: 1.1 });
    fireEvent.keyDown(frame, { key: "ArrowRight", shiftKey: true });
    expect(last().position).toBe("40% 55%");
    fireEvent.keyDown(frame, { key: "+" });
    expect(last().zoom).toBeCloseTo(1.2);
    fireEvent.keyDown(frame, { key: "-" });
    expect(last().zoom).toBeCloseTo(1.1);
    expect(fireEvent.keyDown(frame, { key: "Tab" })).toBe(true);
  });
});
