import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import PositionPicker from "./PositionPicker";

function Editor({ position = "center", zoom = 1, shape = "cover" }) {
  const [crop, setCrop] = useState(position);
  const [scale, setScale] = useState(zoom);
  return (
    <PositionPicker
      src="/photo.jpg"
      shape={shape}
      position={crop}
      zoom={scale}
      onPositionChange={setCrop}
      onZoomChange={setScale}
    />
  );
}

function renderEditor(width, height, props) {
  render(<Editor {...props} />);
  const image = screen.getByRole("img", { name: props?.shape === "logo" ? "Position preview" : "Cover photo" });
  const frame = screen.getByRole("group", { name: /Photo position/ });
  const slider = screen.getByRole("slider", { name: "Photo zoom" });
  Object.defineProperties(image, {
    naturalWidth: { value: width },
    naturalHeight: { value: height },
  });
  fireEvent.load(image);
  frame.getBoundingClientRect = () => props?.shape === "logo"
    ? { width: 128, height: 128 }
    : { width: 400, height: 300 };
  return { image, frame, slider };
}

describe("PositionPicker", () => {
  it.each([[1672, 941], [1600, 1200], [800, 1600]])(
    "shows one draggable, full-bleed 4:3 cover for a %i × %i photo",
    (width, height) => {
      const { image, frame, slider } = renderEditor(width, height, { position: "22% 65%", zoom: 1.35 });

      expect(frame).toHaveClass("touch-none", "aspect-[4/3]", "w-full", "overflow-hidden");
      expect(frame.querySelectorAll("img")).toHaveLength(1);
      expect(image).toHaveClass("object-cover");
      expect(image).toHaveAttribute("draggable", "false");
      expect(image).toHaveAttribute("loading", "eager");
      expect(image).toHaveStyle({ objectPosition: "22% 65%", transformOrigin: "22% 65%", transform: "scale(1.35)" });
      expect(screen.queryByRole("button", { name: /smart|fit full image/i })).not.toBeInTheDocument();
      expect(slider).toBeEnabled();
    },
  );

  it("pans a wide cover horizontally at 1× and leaves its vertical anchor intact", () => {
    const { frame, image, slider } = renderEditor(2000, 1000, { position: "50% 28%" });
    fireEvent.mouseDown(frame, { clientX: 100, clientY: 100 });
    fireEvent.mouseMove(window, { clientX: 140, clientY: 115 });
    expect(image).toHaveStyle({ objectPosition: "30% 28%" });

    fireEvent.mouseMove(window, { clientX: -300, clientY: 135 });
    fireEvent.mouseUp(window);
    fireEvent.mouseMove(window, { clientX: 100, clientY: 100 });
    expect(image).toHaveStyle({ objectPosition: "100% 28%" });
    expect(slider).toHaveValue("1");
  });

  it("pans a portrait cover vertically with touch and stops on cancellation", () => {
    const { frame, image, slider } = renderEditor(800, 1600);
    fireEvent.touchStart(frame, { touches: [{ clientX: 120, clientY: 150 }] });
    fireEvent.touchMove(window, { touches: [{ clientX: 110, clientY: 50 }] });
    fireEvent.touchCancel(window);
    fireEvent.touchMove(window, { touches: [{ clientX: 100, clientY: 100 }] });

    expect(image).toHaveStyle({ objectPosition: "50% 70%" });
    expect(slider).toHaveValue("1");
  });

  it("uses the current preview size for each drag after a resize", () => {
    const { frame, image } = renderEditor(2000, 1000);
    fireEvent.mouseDown(frame, { clientX: 100, clientY: 100 });
    fireEvent.mouseMove(window, { clientX: 140, clientY: 100 });
    fireEvent.mouseUp(window);
    expect(image).toHaveStyle({ objectPosition: "30% 50%" });

    frame.getBoundingClientRect = () => ({ width: 200, height: 150 });
    fireEvent.mouseDown(frame, { clientX: 100, clientY: 100 });
    fireEvent.mouseMove(window, { clientX: 80, clientY: 100 });
    fireEvent.mouseUp(window);
    expect(image).toHaveStyle({ objectPosition: "50% 50%" });
  });

  it("keeps the drag handle usable for a square cover without forcing zoom", () => {
    const { image, slider } = renderEditor(1000, 1000);
    const handle = screen.getByRole("button", { name: "Reposition photo" });
    fireEvent.mouseDown(handle, { clientX: 100, clientY: 100 });
    fireEvent.mouseMove(window, { clientX: 100, clientY: 140 });
    fireEvent.mouseUp(window);

    expect(image).toHaveStyle({ objectPosition: "50% 10%" });
    expect(slider).toHaveValue("1");
  });

  it("uses arrow keys on the movable axis without changing zoom", () => {
    const { frame, image, slider } = renderEditor(1200, 2000);
    expect(frame).toHaveAttribute("tabindex", "0");
    fireEvent.click(screen.getByRole("button", { name: "Reposition photo" }));
    expect(frame).toHaveFocus();
    fireEvent.keyDown(frame, { key: "ArrowRight" });
    fireEvent.keyDown(frame, { key: "ArrowUp" });

    expect(image).toHaveStyle({ objectPosition: "50% 55%" });
    expect(slider).toHaveValue("1");
  });

  it("allows an exact 4:3 photo to move on both axes and leaves a tap unchanged", () => {
    const { frame, image, slider } = renderEditor(1600, 1200);
    fireEvent.mouseDown(frame, { clientX: 100, clientY: 100 });
    fireEvent.mouseUp(window);
    expect(slider).toHaveValue("1");

    fireEvent.mouseDown(frame, { clientX: 100, clientY: 100 });
    fireEvent.mouseMove(window, { clientX: 110, clientY: 97 });
    fireEvent.mouseUp(window);
    expect(slider).toHaveValue("1.1");
    expect(image).toHaveStyle({ objectPosition: "25% 60%", transformOrigin: "25% 60%" });

    fireEvent.click(screen.getByRole("button", { name: "Reset position" }));
    expect(image).toHaveStyle({ objectPosition: "50% 50%" });
    expect(slider).toHaveValue("1");
    fireEvent.keyDown(frame, { key: "ArrowRight" });
    expect(image).toHaveStyle({ objectPosition: "45% 50%", transform: "scale(1.1)" });
  });

  it("uses the same zoom for the buttons, slider and two-axis crop", () => {
    const { frame, image, slider } = renderEditor(2000, 1000);
    const zoomOut = screen.getByRole("button", { name: "Zoom out" });
    const zoomIn = screen.getByRole("button", { name: "Zoom in" });
    expect(zoomOut).toBeDisabled();
    fireEvent.click(zoomIn);
    expect(slider).toHaveValue("1.1");
    fireEvent.change(slider, { target: { value: "2.5" } });
    expect(zoomIn).toBeDisabled();
    fireEvent.click(zoomOut);
    fireEvent.keyDown(frame, { key: "ArrowDown" });
    expect(image).toHaveStyle({ objectPosition: "50% 45%", transform: "scale(2.4)" });
  });

  it("retains the round profile photo and its drag and zoom controls", () => {
    const { frame, image, slider } = renderEditor(600, 600, { shape: "logo", zoom: 1.2 });
    expect(frame).toHaveClass("rounded-full");
    expect(frame).not.toHaveClass("aspect-[4/3]");
    const handle = screen.getByRole("button", { name: "Reposition photo" });
    fireEvent.mouseDown(handle, { clientX: 100, clientY: 100 });
    fireEvent.mouseMove(window, { clientX: 112, clientY: 105 });
    fireEvent.mouseUp(window);
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(image).toHaveStyle({ objectPosition: "3% 30%", transform: "scale(1.3)" });
    expect(slider).toHaveValue("1.3");
  });
});
