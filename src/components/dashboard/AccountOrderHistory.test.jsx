import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { getMyAccountOrders } from "../../data/repository";
import AccountOrderHistory from "./AccountOrderHistory";

vi.mock("../../data/repository", () => ({ getMyAccountOrders: vi.fn() }));

function order(id, kind, name) {
  return {
    id, number: String(id), kind, status: "processing", statusLabel: "Processing",
    total: "48.00", currency: "USD",
    items: [{ id: 1, name, quantity: 2 }],
  };
}

it("keeps shop and uniform purchases separate when earlier orders are loaded", async () => {
  const shopOrder = order(102, "shop", "Classic T-shirt");
  const uniformOrder = order(101, "uniform", "Football kit");
  getMyAccountOrders.mockResolvedValueOnce({ orders: [shopOrder], hasMore: true });
  getMyAccountOrders.mockResolvedValueOnce({ orders: [shopOrder, uniformOrder], hasMore: false });
  render(<AccountOrderHistory />);

  const shop = within(screen.getByRole("region", { name: "Shop orders" }));
  const uniforms = within(screen.getByRole("region", { name: "Custom uniform orders" }));
  expect(await shop.findByText("Classic T-shirt")).toBeInTheDocument();
  expect(uniforms.queryByText("Classic T-shirt")).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Load earlier orders" }));
  expect(await uniforms.findByText("Football kit")).toBeInTheDocument();
  expect(shop.getAllByText("Classic T-shirt")).toHaveLength(1);
  expect(getMyAccountOrders).toHaveBeenLastCalledWith(2);
  expect(screen.queryByRole("button", { name: "Load earlier orders" })).not.toBeInTheDocument();
});
