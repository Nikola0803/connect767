import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { listingCountryOptions } from "../data/listingCountries";
import ListingSearchPicker from "./ListingSearchPicker";

function renderCountryPicker(value, onChange) {
  render(
    <>
      <label htmlFor="country">Country</label>
      <ListingSearchPicker
        id="country"
        value={value}
        options={listingCountryOptions}
        onChange={onChange}
        listLabel="Countries and territories"
        placeholder="Search countries"
        noResults="No countries found. Try another search."
        required
      />
    </>,
  );
  return screen.getByRole("combobox", { name: "Country" });
}

it("keeps saved locations until a country is selected and distinguishes both sides of Saint Martin", () => {
  const onChange = vi.fn();
  const input = renderCountryPicker("Unmapped saved country", onChange);
  expect(input).toHaveValue("Unmapped saved country");

  fireEvent.focus(input);
  expect(screen.getAllByRole("option")).toHaveLength(250);
  expect(screen.getByRole("option", { name: "Saint Martin French part" })).toBeVisible();
  expect(screen.getByRole("option", { name: "Sint Maarten Dutch part" })).toBeVisible();
  fireEvent.change(input, { target: { value: "Unrecognized location" } });
  expect(screen.getByRole("status")).toHaveTextContent("No countries found");
  fireEvent.keyDown(input, { key: "Enter" });
  fireEvent.blur(input);
  expect(onChange).not.toHaveBeenCalled();
  expect(input).toHaveValue("Unmapped saved country");

  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: "St.Maarten" } });
  fireEvent.keyDown(input, { key: "ArrowDown" });
  expect(input).toHaveAttribute("aria-activedescendant", screen.getByRole("option", { name: "Sint Maarten Dutch part" }).id);
  fireEvent.keyDown(input, { key: "Enter" });
  expect(onChange).toHaveBeenCalledExactlyOnceWith("Sint Maarten");
});
