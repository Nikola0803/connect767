import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import PositionPicker from "./PositionPicker";

function renderCover(props = {}) {
  const onCropChange = vi.fn();
  render(<PositionPicker src="/cover.png" fit="smart" onCropChange={onCropChange} {...props} />);
  return onCropChange;
}

const click = (name) => fireEvent.click(screen.getByRole("button", { name }));

describe("PositionPicker cover controls", () => {
  it.each(["smart", "contain"])("keeps the %s preview passive even if dragged, tapped or scrolled", (fit) => {
    const change = renderCover({ fit });
    const frame = screen.getByAltText("Position preview").parentElement;
    expect(frame).toHaveClass("touch-auto", "aspect-[4/3]");
    fireEvent.mouseDown(frame, { clientX: 10, clientY: 20 });
    fireEvent.mouseMove(window, { clientX: 30, clientY: 40 });
    fireEvent.mouseUp(window);
    fireEvent.click(frame);
    expect(fireEvent.wheel(frame, { deltaY: 120 })).toBe(true);
    expect(screen.queryByRole("slider")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(change).not.toHaveBeenCalled();
  });

  it.each([
    [1672, 941, "object-contain", true],
    [1600, 1200, "object-cover", false],
  ])("matches Smart directory framing for a %i × %i cover", (width, height, objectFit, hasBackdrop) => {
    renderCover();

    const image = screen.getByAltText("Position preview");
    Object.defineProperties(image, {
      naturalWidth: { value: width },
      naturalHeight: { value: height },
    });
    fireEvent.load(image);

    expect(image).toHaveClass(objectFit);
    expect(Boolean(screen.queryByText(/soft background/i))).toBe(hasBackdrop);
    expect(Boolean(image.parentElement.querySelector('img[aria-hidden="true"]'))).toBe(hasBackdrop);
  });


  it("keeps a manual crop in sync with the card and only commits on Apply", () => {
    const change = renderCover({ fit: "contain", title: "Island Trails" });
    click("Reposition");
    expect(screen.getByText("Island Trails")).toBeVisible();
    const frame = screen.getByRole("group", { name: "Cover photo position" });
    fireEvent.keyDown(frame, { key: "ArrowRight" });
    const card = screen.getByAltText("Directory cover preview");
    expect(card).toHaveStyle({ objectPosition: "45% 50%", transform: "scale(1.1)" });
    expect(change).not.toHaveBeenCalled();
    click("Apply");
    expect(change).toHaveBeenCalledExactlyOnceWith("cover", { position: "45% 50%", zoom: 1.1 });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("restores the prior crop after Cancel and applies Reset only on confirmation", () => {
    const change = renderCover({ fit: "cover", position: "20% 80%", zoom: 1.5 });
    click("Reposition");
    click("Zoom in");
    expect(screen.getByRole("slider")).toHaveValue("1.6");
    click("Cancel");
    expect(change).not.toHaveBeenCalled();
    click("Reposition");
    expect(screen.getByRole("slider")).toHaveValue("1.5");
    expect(screen.getByAltText("Directory cover preview")).toHaveStyle({ objectPosition: "20% 80%" });
    click("Zoom out");
    expect(screen.getByRole("slider")).toHaveValue("1.4");
    click("Reset");
    expect(screen.getByRole("slider")).toHaveValue("1");
    click("Apply");
    expect(change).toHaveBeenCalledExactlyOnceWith("cover", { position: "50% 50%", zoom: 1 });
  });

  it("clears manual adjustments when selecting either automatic fit", () => {
    const change = renderCover({ fit: "cover", position: "20% 80%", zoom: 1.5 });
    click("Full image");
    expect(change).toHaveBeenLastCalledWith("contain", { position: "50% 50%", zoom: 1 });
    click("Smart");
    expect(change).toHaveBeenLastCalledWith("smart", { position: "50% 50%", zoom: 1 });
  });

  it("lets keyboard users reposition a draggable photo and preserves the stored percentage format", () => {
    const onPositionChange = vi.fn();
    const onZoomChange = vi.fn();
    render(<PositionPicker shape="logo" src="/logo.jpg" position="center" zoom={1} onPositionChange={onPositionChange} onZoomChange={onZoomChange} />);
    const frame = screen.getByRole("group", { name: /photo position/i });
    expect(frame).toHaveAttribute("tabindex", "0");
    fireEvent.keyDown(frame, { key: "ArrowRight" });
    expect(onZoomChange).toHaveBeenCalledWith(1.1);
    expect(onPositionChange).toHaveBeenCalledWith("45% 50%");
  });

  it("shows the same working reposition and zoom toolbar on profile photos", () => {
    const onPositionChange = vi.fn();
    const onZoomChange = vi.fn();
    render(
      <PositionPicker
        src="https://example.com/profile.jpg"
        shape="logo"
        position="center"
        zoom={1.2}
        onPositionChange={onPositionChange}
        onZoomChange={onZoomChange}
      />,
    );

    const handle = screen.getByRole("button", { name: "Reposition photo" });
    expect(handle.parentElement).not.toHaveClass("absolute");
    expect(handle.parentElement).toHaveClass("mt-3");
    fireEvent.mouseDown(handle, { clientX: 100, clientY: 100 });
    fireEvent.mouseMove(window, { clientX: 112, clientY: 105 });
    fireEvent.mouseUp(window);
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));

    expect(onPositionChange).toHaveBeenCalled();
    expect(onZoomChange).toHaveBeenCalledWith(1.3);
  });
});
