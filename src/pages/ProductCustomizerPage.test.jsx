import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { toPng } from "html-to-image";
import { submitProductCustomOrder } from "../data/repository";
import ProductCustomizerPage from "./ProductCustomizerPage";

vi.mock("html-to-image", () => ({ toPng: vi.fn() }));
vi.mock("../data/repository", () => ({
  getProductTypes: async () => [],
  submitProductCustomOrder: vi.fn(),
}));

const preview = "data:image/png;base64,eA==";
const click = (name) => fireEvent.click(screen.getByRole("button", { name }));
function edit() {
  render(<MemoryRouter><ProductCustomizerPage /></MemoryRouter>);
  click(/T-Shirt/);
  click(/Add text/);
  const input = screen.getByLabelText("Design text");
  fireEvent.change(input, { target: { value: "Team" } });
  fireEvent.blur(input);
  click("Long");
}

beforeEach(() => {
  vi.resetAllMocks();
  toPng.mockResolvedValue(preview);
  submitProductCustomOrder.mockResolvedValue({ id: 7 });
});

describe("custom product order proofs", () => {
  it("sends the reviewed proof and sleeve with all decorated placements", async () => {
    edit();
    fireEvent.click(within(screen.getByRole("group", { name: "Garment views" })).getByRole("button", { name: "Back" }));
    click("Star");
    click(/Continue/);
    expect(await screen.findByAltText("Order design preview")).toHaveAttribute("src", preview);
    expect(screen.getByText(/Long sleeves/)).toBeInTheDocument();
    const [node] = toPng.mock.calls[0];
    expect(node.textContent).toContain("TEAM");
    expect(node.textContent).toContain("Front");
    expect(node.textContent).toContain("Back");
    expect(node.querySelector("button,input")).toBeNull();
    for (const value of ["1.5", "0", "501"]) {
      fireEvent.change(screen.getByLabelText("Quantity"), { target: { value } });
      expect(screen.getByRole("button", { name: /Request order/ })).toBeDisabled();
    }
    fireEvent.change(screen.getByLabelText("Quantity"), { target: { value: "12" } });
    fireEvent.change(screen.getByLabelText("Your email"), { target: { value: "customer@example.test" } });
    click(/Request order/);
    await screen.findByText("Order request sent");
    expect(submitProductCustomOrder).toHaveBeenCalledWith(expect.objectContaining({
      sleeveStyle: "long", previewImage: preview, estimatedTotal: "237.60",
      layers: [expect.objectContaining({ view: "front" }), expect.objectContaining({ view: "back" })],
    }));
  });

  it("blocks incomplete orders and regenerates the proof after edits", async () => {
    toPng.mockRejectedValueOnce(new Error("Capture failed"));
    edit();
    click(/Continue/);
    await screen.findByRole("alert");
    expect(screen.getByRole("button", { name: /Request order/ })).toBeDisabled();
    click("Retry");
    await screen.findByAltText("Order design preview");
    click(/Back to design/);
    click("Sleeveless");
    click(/Continue/);
    expect(await screen.findByText(/Sleeveless/)).toBeInTheDocument();
    await screen.findByAltText("Order design preview");
    expect(toPng).toHaveBeenCalledTimes(3);
    expect(submitProductCustomOrder).not.toHaveBeenCalled();
  });
});
