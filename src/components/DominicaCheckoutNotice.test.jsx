import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import DominicaCheckoutNotice from "./DominicaCheckoutNotice";

describe("early Dominica checkout messaging", () => {
  it("names both options conditionally before the destination is selected", () => {
    render(<DominicaCheckoutNotice items={[{ storeAvailability: "both", needsShipping: true }]} />);
    expect(screen.getByRole("note")).toHaveTextContent("Local pickup and pay-in-person may be available.");
  });

  it("does not promise pickup for a digital-only purchase", () => {
    render(<DominicaCheckoutNotice items={[{ storeAvailability: "dominica", needsShipping: false }]} />);
    expect(screen.getByRole("note")).toHaveTextContent("Pay-in-person may be available.");
    expect(screen.getByRole("note")).not.toHaveTextContent("Local pickup");
  });

  it("does not offer local checkout for a mixed cart containing a US-only item", () => {
    render(<DominicaCheckoutNotice items={[
      { readyMade: true, storeAvailability: "both", needsShipping: true },
      { storeAvailability: "united_states", needsShipping: true },
    ]} />);
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
  });

  it("keeps local options available for compatible uniform and merchandise lines", () => {
    render(<DominicaCheckoutNotice items={[
      { readyMade: true, storeAvailability: "both", needsShipping: true },
      { storeAvailability: "dominica", needsShipping: true },
    ]} />);
    expect(screen.getByRole("note")).toHaveTextContent("Local pickup and pay-in-person may be available.");
  });

  it("keeps the message conditional for cart items saved before market metadata was stored", () => {
    render(<DominicaCheckoutNotice items={[{ needsShipping: true }]} />);
    expect(screen.getByRole("note")).toHaveTextContent("may be available");
  });
});
