import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import ListingIndustryPicker from "./ListingIndustryPicker";

function PickerFixture({ initialValue = "", onChange }) {
  const [value, setValue] = useState(initialValue);

  return (
    <div>
      <label htmlFor="category">Industry</label>
      <ListingIndustryPicker
        id="category"
        value={value}
        onChange={(slug) => {
          setValue(slug);
          onChange(slug);
        }}
      />
    </div>
  );
}

describe("ListingIndustryPicker", () => {
  it("filters by industry and saves the exact slug of the clicked result", () => {
    const onChange = vi.fn();
    render(<PickerFixture onChange={onChange} />);
    const input = screen.getByRole("combobox", { name: "Industry" });

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "catering" } });

    expect(screen.getAllByRole("option")).toHaveLength(2);
    expect(screen.getByRole("option", { name: /^Catering Services\b/ })).toBeVisible();
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("option", { name: /^Catering\b(?! Services)/ }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith("catering");
    expect(input).toHaveValue("Catering");
    expect(input).toHaveAttribute("aria-expanded", "false");
  });

  it("finds a parent category or an alias and accepts keyboard selection", () => {
    const onChange = vi.fn();
    render(<PickerFixture onChange={onChange} />);
    const input = screen.getByRole("combobox", { name: "Industry" });

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "eat & drink" } });
    expect(screen.getByRole("option", { name: /^Catering\b(?! Services)/ })).toBeVisible();
    expect(screen.queryByRole("option", { name: /^Catering Services\b/ })).not.toBeInTheDocument();

    fireEvent.change(input, { target: { value: "disc jockey" } });
    const result = screen.getByRole("option", { name: /^DJ Services\b/ });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input).toHaveAttribute("aria-activedescendant", result.id);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).toHaveBeenCalledExactlyOnceWith("dj-services");
    expect(input).toHaveValue("DJ Services");
  });

  it("restores the saved industry when search text is dismissed by Escape or blur", () => {
    const onChange = vi.fn();
    render(<PickerFixture initialValue="general-contractor" onChange={onChange} />);
    const input = screen.getByRole("combobox", { name: "Industry" });

    expect(input).toHaveValue("General Contractor");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "construction" } });
    expect(screen.getByRole("option", { name: /^Electrical Construction\b/ })).toBeVisible();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input).toHaveValue("General Contractor");
    expect(input).toHaveAttribute("aria-expanded", "false");

    fireEvent.change(input, { target: { value: "unknown industry zzz" } });
    expect(screen.queryByRole("option")).not.toBeInTheDocument();
    fireEvent.blur(input);
    expect(input).toHaveValue("General Contractor");
    expect(onChange).not.toHaveBeenCalled();
  });
});
