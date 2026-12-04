import { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { UsShippingStatus, UsShippingStreet, useUsShippingAddress } from "./UsShippingAddress";
import { customClient } from "../lib/apiClient";

vi.mock("../lib/apiClient", () => ({ customClient: { post: vi.fn() } }));

const initial = { address1: "50 Test Street", address2: "", city: "Austin", state: "TX", postcode: "78701", country: "US" };
const config = { required: true, autocomplete: true, reviewAvailable: true };

function ShippingFixture({ country = "US", active = true }) {
  const [shipping, setShipping] = useState({ ...initial, country });
  const patch = (key) => (event) => setShipping((value) => ({ ...value, [key]: event.target.value }));
  const verification = useUsShippingAddress({ shipping, setShipping, config, email: "customer@example.com", active });
  return <div>
    <UsShippingStreet verification={verification} aria-label="Street" value={shipping.address1} onChange={patch("address1")} />
    <input aria-label="Apartment" value={shipping.address2} onChange={patch("address2")} />
    <input aria-label="City" value={shipping.city} onChange={patch("city")} />
    <input aria-label="ZIP" value={shipping.postcode} onChange={patch("postcode")} />
    <UsShippingStatus verification={verification} />
    <button type="button" disabled={!verification.canShip}>Pay</button>
  </div>;
}

describe("U.S. shipping verification", () => {
  beforeEach(() => {
    customClient.post.mockReset();
    sessionStorage.clear();
  });

  it("allows keyboard selection and requires a separate USPS verification", async () => {
    const suggestion = { ...initial, address1: "80 Test Ave", address2: "APT 2", city: "Houston", postcode: "77044" };
    customClient.post.mockResolvedValueOnce({ suggestions: [suggestion] });
    customClient.post.mockResolvedValueOnce({ status: "verified", address: suggestion });
    render(<ShippingFixture />);
    const street = screen.getByRole("combobox", { name: "Street" });
    fireEvent.focus(street);
    fireEvent.change(street, { target: { value: "80 Test" } });
    expect(await screen.findByRole("option")).toHaveTextContent("80 Test Ave");
    fireEvent.keyDown(street, { key: "ArrowDown" });
    fireEvent.keyDown(street, { key: "Enter" });
    expect(screen.getByLabelText("Apartment")).toHaveValue("APT 2");
    expect(screen.getByLabelText("City")).toHaveValue("Houston");
    expect(screen.getByRole("button", { name: "Pay" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Verify address" }));
    expect(await screen.findByText("Address verified")).toBeVisible();
    expect(screen.getByRole("button", { name: "Pay" })).toBeEnabled();
    fireEvent.change(screen.getByLabelText("Apartment"), { target: { value: "APT 3" } });
    expect(screen.getByRole("button", { name: "Pay" })).toBeDisabled();
  });

  it("shows the missing unit and requires confirmation of the recommended address", async () => {
    const recommended = { ...initial, address1: "50 Test St", address2: "APT 5", postcode: "78701-1234" };
    customClient.post.mockResolvedValueOnce({ status: "secondary_required" });
    customClient.post.mockResolvedValueOnce({ status: "correction", address: recommended });
    customClient.post.mockResolvedValueOnce({ status: "verified", address: recommended });
    render(<ShippingFixture />);
    fireEvent.click(screen.getByRole("button", { name: "Verify address" }));
    expect(await screen.findByText("Apartment or suite number required")).toBeVisible();
    fireEvent.change(screen.getByLabelText("Apartment"), { target: { value: "APT 5" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify address" }));
    expect(await screen.findByText("Recommended address")).toBeVisible();
    expect(screen.getByLabelText("ZIP")).toHaveValue("78701");
    expect(screen.getByRole("button", { name: "Pay" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Confirm recommended address" }));
    await waitFor(() => expect(screen.getByLabelText("ZIP")).toHaveValue("78701-1234"));
    expect(customClient.post.mock.calls[2][1].shipping).toEqual(recommended);
    expect(screen.getByRole("button", { name: "Pay" })).toBeEnabled();
  });

  it("uses an opaque reference to recheck a manual review after an outage", async () => {
    customClient.post.mockRejectedValueOnce(new Error("Provider unavailable"));
    customClient.post.mockResolvedValueOnce({ status: "manual_review", reference: "C767-ADR-12", reviewToken: "review-token" });
    customClient.post.mockResolvedValueOnce({ status: "verified", address: initial });
    render(<ShippingFixture />);
    fireEvent.click(screen.getByRole("button", { name: "Verify address" }));
    expect(await screen.findByText("Provider unavailable")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Request manual review" }));
    expect(await screen.findByText("C767-ADR-12")).toBeVisible();
    expect(sessionStorage.getItem("c767_address_review_shop")).toBe("review-token");
    expect(screen.getByRole("button", { name: "Pay" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Recheck address" }));
    expect(await screen.findByText("Address verified")).toBeVisible();
    expect(customClient.post.mock.calls[2][1].reviewToken).toBe("review-token");
  });

  it.each([{ country: "DM" }, { country: "CA" }, { country: "US", active: false }])("preserves checkout outside the verification scope for %o", (props) => {
    render(<ShippingFixture {...props} />);
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pay" })).toBeEnabled();
    expect(customClient.post).not.toHaveBeenCalled();
  });
});
