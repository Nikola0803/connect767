import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getProductBySlug } from "../data/repository";
import { useCart } from "../hooks/useCart";
import { mapWcProduct } from "../lib/mappers";
import ProductDetailPage from "./ProductDetailPage";

vi.mock("../data/repository", () => ({ getProductBySlug: vi.fn() }));
vi.mock("../hooks/useCart", () => ({ useCart: vi.fn() }));

const shirt = {
  slug: "3d-puff-connect767-t-shirts",
  name: "3D Puff Connect767 T-Shirts",
  type: "variable",
  price: "25",
  purchasable: false,
  stock_status: "outofstock",
  attributes: [
    { name: "Size", options: ["Medium"] },
    { name: "Color", options: ["Black", "Navy Blue"] },
  ],
  variations: [
    { id: 23, attributes: { attribute_pa_size: "medium", attribute_pa_color: "black" }, price: "25", stock_status: "outofstock" },
    { id: 25, attributes: { attribute_pa_size: "medium", attribute_pa_color: "navy-blue" }, price: "25", stock_status: "instock" },
  ],
};

const basketball = {
  slug: "basketball-uniform-design-5",
  name: "Basketball Uniform Design 5",
  type: "simple",
  price: "25",
  ready_made: true,
  uniform_category: "basketball",
  minimum_order_quantity: 10,
  stock_status: "instock",
  description: "<p>The listed price is for one complete uniform set, which includes a jersey and shorts.</p>"
    + "<p>All uniforms are made to order. Please allow approximately 3&ndash;4 weeks from order confirmation to delivery.</p>"
    + "<p>Uniform colors, including sock colors, can be customized.</p>",
};

function openProduct(raw) {
  getProductBySlug.mockResolvedValue(mapWcProduct(raw));
  render(
    <MemoryRouter initialEntries={[`/shop/${raw.slug}`]}>
      <Routes><Route path="/shop/:slug" element={<ProductDetailPage />} /></Routes>
    </MemoryRouter>,
  );
}

describe("ProductDetailPage purchase choices", () => {
  const addItem = vi.fn(() => true);

  beforeEach(() => {
    localStorage.clear();
    addItem.mockClear();
    useCart.mockReturnValue({ addItem });
  });

  it("offers selection despite a sold-out parent and adds only the available variation", async () => {
    openProduct(shirt);
    expect(await screen.findByRole("button", { name: "Choose size and color" })).toBeDisabled();
    expect(screen.queryByText(/currently out of stock/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Black" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "MEDIUM" }));
    fireEvent.click(screen.getByRole("button", { name: "Navy Blue" }));
    expect(screen.getByText("In stock and ready to ship.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add to cart" }));
    expect(addItem).toHaveBeenCalledWith(expect.objectContaining({ slug: shirt.slug }), expect.objectContaining({ id: 25 }), 1);
  });

  it("shows product-level out of stock only after all variations are sold out", async () => {
    openProduct({ ...shirt, variations: shirt.variations.map((variation) => ({ ...variation, stock_status: "outofstock" })) });
    expect(await screen.findByRole("button", { name: "Out of stock" })).toBeDisabled();
    expect(screen.getByText("Currently out of stock.")).toBeInTheDocument();
    expect(addItem).not.toHaveBeenCalled();
  });

  it("keeps an exact in-stock choice available when an earlier wildcard variation is sold out", async () => {
    openProduct({
      ...shirt,
      variations: [{ ...shirt.variations[0], attributes: { attribute_pa_size: "medium", attribute_pa_color: "" } }, shirt.variations[1]],
    });
    await screen.findByRole("button", { name: "Choose size and color" });
    fireEvent.click(screen.getByRole("button", { name: "MEDIUM" }));
    fireEvent.click(screen.getByRole("button", { name: "Navy Blue" }));
    fireEvent.click(screen.getByRole("button", { name: "Add to cart" }));
    expect(addItem).toHaveBeenCalledWith(expect.objectContaining({ slug: shirt.slug }), expect.objectContaining({ id: 25 }), 1);
  });

  it("offers an eligible backorder when there is no recorded on-hand inventory", async () => {
    openProduct({
      ...shirt,
      variations: [shirt.variations[0], { ...shirt.variations[1], stock_status: "onbackorder", stock_quantity: 0, backorders_allowed: true }],
    });
    await screen.findByRole("button", { name: "Choose size and color" });
    fireEvent.click(screen.getByRole("button", { name: "Navy Blue" }));
    fireEvent.click(screen.getByRole("button", { name: "MEDIUM" }));
    expect(screen.getByText("Available on backorder.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add to cart" })).toBeEnabled();
  });

  it("shows catalog pricing and delivery for the basketball kit without inferring socks from customization copy", async () => {
    openProduct(basketball);
    expect(await screen.findByText("$25 USD per kit · 10-kit minimum · $250 USD before shipping and tax")).toBeInTheDocument();
    expect(screen.getByText("Includes a jersey and shorts.")).toBeInTheDocument();
    expect(screen.getByText("No sock selection required. Sock inclusion is unconfirmed.")).toBeInTheDocument();
    expect(screen.getByText(/Made to order\. Please allow approximately 3–4 weeks from order confirmation to delivery\./)).toBeInTheDocument();
    expect(screen.queryByText("In stock and ready to ship.")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add to cart" }));
    expect(addItem).toHaveBeenCalledWith(expect.objectContaining({
      minimumOrderQuantity: 10,
      uniformKitContents: "Includes a jersey and shorts.",
      uniformSocksIncluded: null,
      productionTimeline: "Please allow approximately 3–4 weeks from order confirmation to delivery.",
    }), null, 1);
  });
});
