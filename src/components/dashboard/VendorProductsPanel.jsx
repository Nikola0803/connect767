import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  getMyVendorProducts,
  createVendorProduct,
  updateVendorProduct,
  deleteVendorProduct,
  getMyVendorOrders,
  getMyVendorAnalytics,
  updateMyVendorOrder,
} from "../../data/repository";
import Button from "../ui/Button";
import { FormField, Input, Textarea, Select } from "../ui/FormField";
import StorefrontCustomizer from "./StorefrontCustomizer";
import ProductInventoryEditor from "./ProductInventoryEditor";
import {
  inferProductType,
  inventoryRowsToVariants,
  validateInventoryForm,
  variantsToInventoryRows,
} from "../../lib/productInventory";
import {
  DASHBOARD_EYEBROW,
  DASHBOARD_OVERVIEW_HEADING,
  DASHBOARD_OVERVIEW_SURFACE,
  DASHBOARD_PANEL,
  DASHBOARD_SECTION_HEADING,
  DASHBOARD_SECTION_SUBTITLE,
} from "./dashboardStyles";

function formatPrice(cents) {
  return `$${(Number(cents || 0) / 100).toFixed(2)}`;
}

const emptyForm = {
  listingId: "",
  name: "",
  priceDollars: "",
  description: "",
  imageFile: null,
  imagePreview: "",
  fulfillmentMode: "shipping",
  shippingFeeDollars: "0.00",
  pickupInstructions: "",
  sku: "",
  category: "",
  storeAvailability: "both",
  productType: "simple",
  trackStock: false,
  stockQuantity: "",
  lowStockThreshold: "3",
  variants: [],
};

/**
 * Dashboard "Products & Services" + "Sales" — the seller side of the
 * marketplace feature that shows "Buy" cards on a listing's public profile
 * (see ListingProducts.jsx). Every listing tier can add products; ownership
 * is enforced again server-side in class-rest-vendor-products.php.
 *
 * The same form doubles as the "Edit product" form — editingId tracks
 * which existing product (if any) a submit should update, vs. creating a
 * new one. Photos are real uploads (multipart, handled server-side by
 * handle_image_upload() → media_handle_upload()), not a URL text field.
 *
 * "Sales" is read-only, for manual payout bookkeeping — payment goes to
 * this site's own Stripe account (platform-collects model), so the owner
 * needs to see what sold in order to pay each vendor out separately.
 */
export default function VendorProductsPanel({ listings = [], initialListingId = "", initialStorefrontListingId = "" }) {
  const [products, setProducts] = useState([]);
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);
  const [analytics, setAnalytics] = useState(null);
  const [managementOpen, setManagementOpen] = useState(Boolean(initialListingId || initialStorefrontListingId));
  const [activeTab, setActiveTab] = useState(initialStorefrontListingId ? "design" : initialListingId ? "products" : "overview");
  const productFormRef = useRef(null);
  const storefrontCandidates = useMemo(
    () => listings.filter((listing) => listing?.sellProducts === true),
    [listings],
  );

  const existingStoreListingId = products.find((product) =>
    storefrontCandidates.some((listing) => String(listing.id) === String(product.listingId)),
  )?.listingId;
  const requestedStoreListingId = initialStorefrontListingId || initialListingId;
  const storefrontListing = storefrontCandidates.find((listing) => String(listing.id) === String(existingStoreListingId))
    || storefrontCandidates.find((listing) => String(listing.id) === String(requestedStoreListingId))
    || storefrontCandidates[0];
  const storefrontListingId = storefrontListing ? String(storefrontListing.id) : "";
  const storefrontListings = storefrontListing ? [storefrontListing] : [];
  const storefrontProducts = products.filter((product) => String(product.listingId) === storefrontListingId);

  const load = () => {
    setLoading(true);
    Promise.all([getMyVendorProducts(), getMyVendorOrders(), getMyVendorAnalytics().catch(() => null)])
      .then(([p, o, stats]) => {
        setProducts(p || []);
        setOrders(o || []);
        setAnalytics(stats || null);
      })
      .catch(() => {
        setProducts([]);
        setOrders([]);
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!initialListingId || !storefrontCandidates.some((listing) => String(listing.id) === String(initialListingId))) {
      return;
    }
    setEditingId(null);
    setForm({ ...emptyForm, listingId: String(initialListingId) });
    setError(null);
    setShowForm(true);
  }, [initialListingId, storefrontCandidates]);

  useEffect(() => {
    if (!initialListingId && !initialStorefrontListingId) return;
    setManagementOpen(true);
    setActiveTab(initialStorefrontListingId ? "design" : "products");
  }, [initialListingId, initialStorefrontListingId]);

  useEffect(() => {
    if (!showForm || editingId || !storefrontListingId) return;
    setForm((current) => ({ ...current, listingId: storefrontListingId }));
  }, [editingId, showForm, storefrontListingId]);

  useEffect(() => {
    if (!showForm) return;
    const frame = window.requestAnimationFrame(() => {
      productFormRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      productFormRef.current?.querySelector("input:not([type='hidden'])")?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [showForm, editingId]);

  if (storefrontCandidates.length === 0) {
    return null;
  }

  const update = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const handleImageChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setForm((f) => ({ ...f, imageFile: file, imagePreview: URL.createObjectURL(file) }));
  };

  const openAddForm = () => {
    setActiveTab("products");
    setEditingId(null);
    setForm({
      ...emptyForm,
      listingId: storefrontListingId,
    });
    setError(null);
    setShowForm(true);
  };

  const openEditForm = (product) => {
    setActiveTab("products");
    setEditingId(product.id);
    setForm({
      listingId: String(product.listingId),
      name: product.name,
      priceDollars: (Number(product.priceCents || 0) / 100).toFixed(2),
      description: product.description || "",
      imageFile: null,
      imagePreview: product.imageUrl || "",
      fulfillmentMode: product.fulfillmentMode || "shipping",
      shippingFeeDollars: (Number(product.shippingFeeCents || 0) / 100).toFixed(2),
      pickupInstructions: product.pickupInstructions || "",
      sku: product.sku || "",
      category: product.category || "",
      storeAvailability: product.storeAvailability || "both",
      productType: inferProductType(product),
      trackStock: product.trackStock === true,
      stockQuantity: product.stockQuantity ?? "",
      lowStockThreshold: product.lowStockThreshold ?? "3",
      variants: variantsToInventoryRows(product.variants),
    });
    setError(null);
    setShowForm(true);
  };

  const closeForm = () => {
    setShowForm(false);
    setEditingId(null);
    setForm(emptyForm);
    setError(null);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(null);
    const priceCents = Math.round(parseFloat(form.priceDollars || "0") * 100);
    const shippingFeeCents = Math.max(0, Math.round(parseFloat(form.shippingFeeDollars || "0") * 100));
    const variants = form.productType === "variable" ? inventoryRowsToVariants(form.variants) : [];
    const variableStock = variants.reduce((total, variant) => total + variant.stockQuantity, 0);
    const inventory = {
      sku: form.sku.trim(),
      category: form.category.trim(),
      productType: form.productType,
      trackStock: form.productType === "variable" ? true : form.trackStock,
      stockQuantity: form.productType === "variable" ? variableStock : Math.max(0, Number(form.stockQuantity) || 0),
      lowStockThreshold: Math.max(0, Number(form.lowStockThreshold) || 3),
      variants,
    };
    const selectedListing = storefrontCandidates.find((listing) => String(listing.id) === String(form.listingId));
    if (!form.listingId || !form.name.trim() || !priceCents) {
      setError("Pick a listing, add a name, and a price above $0.");
      return;
    }
    const inventoryError = validateInventoryForm(form);
    if (inventoryError) {
      setError(inventoryError);
      return;
    }
    if (selectedListing && !selectedListing.payoutConfigured) {
      setError("Add a bank account or digital payout method to this listing before selling products.");
      return;
    }
    setSubmitting(true);
    try {
      if (editingId) {
        await updateVendorProduct(editingId, {
          name: form.name.trim(),
          priceCents,
          description: form.description.trim(),
          storeAvailability: form.storeAvailability,
          fulfillmentMode: form.fulfillmentMode,
          shippingFeeCents,
          pickupInstructions: form.pickupInstructions.trim(),
          ...inventory,
          ...(form.imageFile ? { imageFile: form.imageFile } : {}),
        });
      } else {
        await createVendorProduct({
          listingId: Number(form.listingId),
          name: form.name.trim(),
          priceCents,
          description: form.description.trim(),
          storeAvailability: form.storeAvailability,
          fulfillmentMode: form.fulfillmentMode,
          shippingFeeCents,
          pickupInstructions: form.pickupInstructions.trim(),
          ...inventory,
          ...(form.imageFile ? { imageFile: form.imageFile } : {}),
        });
      }
      closeForm();
      load();
    } catch {
      setError(editingId ? "Couldn't save those changes — please try again." : "Couldn't add that product — please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const toggleActive = async (product) => {
    setProducts((list) =>
      list.map((p) => (p.id === product.id ? { ...p, active: !p.active } : p))
    );
    try {
      await updateVendorProduct(product.id, { active: !product.active });
    } catch {
      setProducts((list) =>
        list.map((p) => (p.id === product.id ? { ...p, active: product.active } : p))
      );
    }
  };

  const remove = async (product) => {
    const previous = products;
    setProducts((list) => list.filter((p) => p.id !== product.id));
    if (editingId === product.id) closeForm();
    try {
      await deleteVendorProduct(product.id);
    } catch {
      setProducts(previous);
    }
  };

  const updateOrder = async (id, changes) => {
    const previous = orders;
    setOrders((items) => items.map((item) => item.id === id ? { ...item, ...changes } : item));
    try {
      await updateMyVendorOrder(id, changes);
    } catch {
      setOrders(previous);
    }
  };

  return (
    <>
      <SellerCenterSummary
        storefrontListing={storefrontListing}
        products={storefrontProducts}
        orders={orders}
        analytics={analytics}
        loading={loading}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        managementOpen={managementOpen}
        onToggleManagement={() => setManagementOpen((open) => !open)}
        onOpenOrders={() => {
          setActiveTab("orders");
          setManagementOpen(true);
        }}
      />

      <div hidden={!managementOpen}>

      {activeTab === "readiness" && (
        <div className="mt-8">
          <SellerReadiness listings={storefrontListings} products={storefrontProducts} />
        </div>
      )}

      {activeTab === "design" && (
        <div id="store-settings" className="mt-8 scroll-mt-24">
          <StorefrontCustomizer
            listings={storefrontListings}
            products={storefrontProducts}
            initialListingId={storefrontListingId}
            mode="design"
          />
        </div>
      )}

      {activeTab === "products" && <>

      <div id="products-services" className="mb-5 mt-12 flex scroll-mt-24 items-end justify-between gap-4">
        <div>
          <p className={DASHBOARD_EYEBROW}>Catalog</p>
          <h2 className={DASHBOARD_SECTION_HEADING}>Products &amp; services</h2>
        </div>
        <Button variant="outline" size="sm" onClick={openAddForm} icon="ri-add-line">
          List a product
        </Button>
      </div>

      <p className={`${DASHBOARD_SECTION_SUBTITLE} mb-5`}>
        Sell directly from your Connect767 storefront — customers pay by card or PayPal,
        then shipping and pickup details appear in "Sales" below.
      </p>

      <div className="mb-5 rounded-xl border border-primary-200 bg-primary-50/70 px-4 py-3 text-xs leading-relaxed text-foreground-700 font-label">
        <strong className="text-primary-900">Storefront transaction fee:</strong>{" "}
        Connect767 retains 10% of each product price. Shipping charges are passed through to you in full,
        and your payout is recorded automatically after payment.
      </div>

      {showForm && (
        <form
          ref={productFormRef}
          id="product-editor"
          onSubmit={handleSubmit}
          className="mb-6 scroll-mt-24 p-5 rounded-2xl border border-background-200/70 bg-background-100/40 space-y-4"
        >
          <div className="rounded-xl border border-background-200 bg-background-50 px-4 py-3">
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-primary-700">Product details</p>
            <p className="mt-1 text-sm text-foreground-600">This product will appear in your one Connect767 storefront{storefrontListing?.title ? `, ${storefrontListing.title}` : ""}.</p>
          </div>
          {form.listingId && !storefrontListing?.payoutConfigured && (
            <p className="rounded-lg border border-accent-200 bg-accent-50 px-3 py-2 text-xs text-accent-700 font-label">
              Open the Payouts tab and add a bank account or digital payout method before publishing products for sale.
            </p>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormField label="Name" htmlFor="vp-name">
              <Input id="vp-name" value={form.name} onChange={update("name")} placeholder="e.g. Consultation session" />
            </FormField>
            <FormField label="Price (USD)" htmlFor="vp-price">
              <Input
                id="vp-price"
                type="number"
                min="0"
                step="0.01"
                value={form.priceDollars}
                onChange={update("priceDollars")}
                placeholder="25.00"
              />
            </FormField>
          </div>
          <FormField label="Description (optional)" htmlFor="vp-description">
            <Textarea id="vp-description" rows={2} value={form.description} onChange={update("description")} />
          </FormField>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField label="SKU" htmlFor="vp-sku" hint="Your internal product code.">
              <Input id="vp-sku" value={form.sku} onChange={update("sku")} placeholder="C767-001" />
            </FormField>
            <FormField label="Product category" htmlFor="vp-category">
              <Input id="vp-category" value={form.category} onChange={update("category")} placeholder="e.g. Clothing, Food, Art" />
            </FormField>
          </div>
          <FormField
            label="Store availability"
            htmlFor="vp-store-availability"
            hint="Choose where customers can discover and purchase this product."
            required
          >
            <Select id="vp-store-availability" value={form.storeAvailability} onChange={update("storeAvailability")}>
              <option value="both">Both stores</option>
              <option value="dominica">🇩🇲 Dominica only</option>
              <option value="united_states">🇺🇸 United States only</option>
            </Select>
          </FormField>
          <ProductInventoryEditor form={form} setForm={setForm} />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField label="Fulfillment" htmlFor="vp-fulfillment" required>
              <Select id="vp-fulfillment" value={form.fulfillmentMode} onChange={update("fulfillmentMode")}>
                <option value="none">No delivery required / service</option>
                <option value="shipping">Shipping only</option>
                <option value="pickup">Local pickup only</option>
                <option value="both">Shipping or local pickup</option>
              </Select>
            </FormField>
            {form.fulfillmentMode !== "pickup" && form.fulfillmentMode !== "none" && (
              <FormField label="Flat shipping fee (USD)" htmlFor="vp-shipping-fee" hint="Enter 0 for free shipping.">
                <Input
                  id="vp-shipping-fee"
                  type="number"
                  min="0"
                  step="0.01"
                  value={form.shippingFeeDollars}
                  onChange={update("shippingFeeDollars")}
                />
              </FormField>
            )}
          </div>
          {form.fulfillmentMode !== "shipping" && form.fulfillmentMode !== "none" && (
            <FormField
              label="Pickup location & instructions"
              htmlFor="vp-pickup-instructions"
              hint="Share the pickup area, available times, and how the buyer should arrange collection."
            >
              <Textarea
                id="vp-pickup-instructions"
                rows={3}
                value={form.pickupInstructions}
                onChange={update("pickupInstructions")}
                placeholder="Example: Roseau. Pickup Monday–Friday, 9 AM–5 PM. We will email the exact address after payment."
              />
            </FormField>
          )}
          <FormField label="Photo (optional)" htmlFor="vp-image">
            <div className="flex items-center gap-4">
              {form.imagePreview && (
                <div className="w-16 h-16 rounded-lg overflow-hidden border border-background-200/70 flex-shrink-0">
                  <img src={form.imagePreview} alt="" className="w-full h-full object-cover" />
                </div>
              )}
              <label
                htmlFor="vp-image"
                className="inline-flex items-center gap-2 px-4 py-2 rounded-md border border-background-300 text-sm font-semibold text-foreground-700 hover:bg-background-100 cursor-pointer whitespace-nowrap"
              >
                <i className="ri-upload-2-line" />
                {form.imagePreview ? "Replace photo" : "Upload photo"}
              </label>
              <input
                id="vp-image"
                type="file"
                accept="image/*"
                onChange={handleImageChange}
                className="hidden"
              />
            </div>
          </FormField>
          {error && <p className="text-sm text-accent-600 font-label">{error}</p>}
          <div className="flex items-center gap-3">
            <Button type="submit" variant="primary" size="sm" disabled={submitting}>
              {submitting ? "Saving…" : editingId ? "Save changes" : "Add product"}
            </Button>
            <button
              type="button"
              onClick={closeForm}
              className="px-3 py-1.5 text-xs font-semibold text-foreground-600 hover:text-foreground-900 cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {!loading && storefrontProducts.length === 0 && (
        <p className="text-sm text-foreground-500 font-label mb-10">
          No products yet — add one to start selling from your listing page.
        </p>
      )}

      {storefrontProducts.length > 0 && (
        <div id="product-list" className="scroll-mt-24 space-y-3 mb-10">
          {storefrontProducts.map((p) => (
            <div
              key={p.id}
              className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-5 rounded-xl border border-background-200/70 bg-background-50 p-4 sm:p-5"
            >
              {p.imageUrl && (
                <div className="w-14 h-14 rounded-lg overflow-hidden border border-background-200/70 flex-shrink-0">
                  <img src={p.imageUrl} alt="" className="w-full h-full object-cover" />
                </div>
              )}
              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2 mb-1">
                  <h3 className="font-heading text-base font-medium text-foreground-950 truncate">
                    {p.name}
                  </h3>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                      p.active ? "bg-primary-100 text-primary-800" : "bg-background-200 text-foreground-600"
                    }`}
                  >
                    {p.active ? "Active" : "Hidden"}
                  </span>
                </div>
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-sm text-foreground-700 font-label">
                  <span>{formatPrice(p.priceCents)}</span>
                  <span className="text-foreground-500">
                    {p.fulfillmentMode === "none"
                      ? "No delivery required"
                      : p.fulfillmentMode === "pickup"
                      ? "Local pickup"
                      : p.fulfillmentMode === "both"
                        ? `Shipping (${formatPrice(p.shippingFeeCents)}) or pickup`
                        : `Shipping ${p.shippingFeeCents ? formatPrice(p.shippingFeeCents) : "free"}`}
                  </span>
                  {p.sku && <span className="text-foreground-500">SKU {p.sku}</span>}
                  {p.trackStock && (
                    <span className={p.stockStatus === "sold_out" ? "font-semibold text-accent-600" : p.stockStatus === "low_stock" ? "font-semibold text-amber-700" : "text-foreground-500"}>
                      {p.stockQuantity} in stock{p.stockStatus === "low_stock" ? " · Low stock" : ""}
                    </span>
                  )}
                  {p.variants?.length > 0 && <span className="text-foreground-500">{p.variants.length} options</span>}
                </div>
              </div>
              <div className="flex items-center gap-2 flex-shrink-0">
                <button
                  type="button"
                  onClick={() => openEditForm(p)}
                  className="px-3 py-1.5 rounded-md border border-background-300 text-xs font-semibold text-foreground-700 hover:bg-background-100 cursor-pointer whitespace-nowrap"
                >
                  Edit
                </button>
                <button
                  type="button"
                  onClick={() => toggleActive(p)}
                  className="px-3 py-1.5 rounded-md border border-background-300 text-xs font-semibold text-foreground-700 hover:bg-background-100 cursor-pointer whitespace-nowrap"
                >
                  {p.active ? "Hide" : "Show"}
                </button>
                <button
                  type="button"
                  onClick={() => remove(p)}
                  className="px-3 py-1.5 rounded-md border border-background-300 text-xs font-semibold text-accent-600 hover:bg-accent-50 cursor-pointer whitespace-nowrap"
                >
                  Delete
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      </>}

      {activeTab === "payouts" && <>
      <div id="store-payouts" className="mt-8 scroll-mt-24">
        <StorefrontCustomizer
          listings={storefrontListings}
          products={storefrontProducts}
          initialListingId={storefrontListingId}
          mode="payouts"
        />
      </div>
      </>}

      {activeTab === "orders" && <section aria-labelledby="seller-orders" className="mt-6">
        <h3 id="seller-orders" className="mb-3 text-lg font-semibold text-foreground-950">Store orders</h3>
        {loading && <p role="status" className="text-sm text-foreground-600">Loading orders…</p>}

      {!loading && orders.length === 0 && (
        <p className="text-sm text-foreground-500 font-label">
          No sales yet. Paid orders show up here so you can fulfill them and pay yourself out.
        </p>
      )}

      {orders.length > 0 && (
        <div className="space-y-3">
          {orders.map((o) => (
            <div
              key={o.id}
              role="article"
              aria-label={`Order ${o.productName}`}
              className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-5 rounded-xl border border-background-200/70 bg-background-50 p-4 sm:p-5"
            >
              <div className="flex-1 min-w-0">
                <p className="text-xs font-semibold text-foreground-600">Order #{o.id}</p>
                <h4 className="mt-1 text-base font-semibold text-foreground-950">
                  {o.productName || "Product unavailable"}
                </h4>
                <p className="mt-1 text-sm text-foreground-600">
                  Quantity: {o.quantity || 1}{o.variantLabel && ` · ${o.variantLabel}`}
                </p>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-foreground-600 font-label mt-1">
                  <span>{o.buyerName}</span>
                  <span>{o.buyerEmail}</span>
                  <span className="font-semibold text-primary-700">
                    {o.fulfillmentMethod === "pickup"
                      ? "Local pickup"
                      : o.fulfillmentMethod === "shipping"
                        ? "Ship order"
                        : "No delivery required"}
                  </span>
                </div>
                {o.fulfillmentMethod === "shipping" && o.shippingAddress && (
                  <p className="mt-2 text-xs leading-relaxed text-foreground-600 font-label">
                    {[o.shippingAddress.address1, o.shippingAddress.address2, o.shippingAddress.city, o.shippingAddress.region, o.shippingAddress.postcode, o.shippingAddress.country]
                      .filter(Boolean)
                      .join(", ")}
                    {o.shippingAddress.phone ? ` · ${o.shippingAddress.phone}` : ""}
                  </p>
                )}
                {o.fulfillmentMethod === "pickup" && o.pickupInstructions && (
                  <p className="mt-2 text-xs leading-relaxed text-foreground-600 font-label">
                    {o.pickupInstructions}
                  </p>
                )}
              </div>
              <div className="flex-shrink-0 text-right font-label text-xs text-foreground-600">
                <p>Customer total <strong className="text-foreground-950">{formatPrice(o.amountCents)}</strong></p>
                <p>Connect767 fee ({o.platformFeePercent || 10}%) <strong className="text-foreground-950">−{formatPrice(o.platformFeeAmountCents)}</strong></p>
                <p className="mt-1 text-sm text-primary-800">Your payout <strong>{formatPrice(o.ownerPayoutAmountCents)}</strong></p>
                <p className="mt-1 capitalize text-foreground-500">Payout {o.ownerPayoutStatus || "pending"}</p>
                <div className="mt-3 space-y-2 text-left">
                  <Select aria-label={`Fulfillment status for ${o.productName}`} value={o.fulfillmentStatus || "new"} onChange={(event) => updateOrder(o.id, { fulfillmentStatus: event.target.value })} className="py-2 text-xs">
                    <option value="new">New order</option>
                    <option value="processing">Processing</option>
                    <option value="shipped">Shipped</option>
                    <option value="ready_for_pickup">Ready for pickup</option>
                    <option value="completed">Completed</option>
                    <option value="cancelled">Cancelled</option>
                  </Select>
                  {o.fulfillmentMethod === "shipping" && (
                    <div className="grid grid-cols-2 gap-2">
                      <Input aria-label={`Shipping carrier for ${o.productName}`} defaultValue={o.shippingCarrier || ""} placeholder="Carrier" className="py-2 text-xs" onBlur={(event) => updateOrder(o.id, { shippingCarrier: event.target.value })} />
                      <Input aria-label={`Tracking number for ${o.productName}`} defaultValue={o.trackingNumber || ""} placeholder="Tracking #" className="py-2 text-xs" onBlur={(event) => updateOrder(o.id, { trackingNumber: event.target.value })} />
                    </div>
                  )}
                  <button type="button" disabled={o.refundStatus === "requested"} onClick={() => updateOrder(o.id, { requestRefund: true, refundStatus: "requested" })} className="text-[11px] font-semibold text-accent-600 disabled:text-foreground-400">
                    {o.refundStatus === "requested" ? "Refund requested" : "Request refund / cancellation"}
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      </section>}
      </div>
    </>
  );
}

function SellerCenterSummary({ storefrontListing, products, orders, analytics, loading, activeTab, onTabChange, managementOpen, onToggleManagement, onOpenOrders }) {
  const activeProducts = products.filter((product) => product.active).length;
  const openOrders = orders.filter((order) => !["completed", "cancelled"].includes(order.fulfillmentStatus)).length;
  const grossSales = orders.reduce((total, order) => total + Number(order.amountCents || 0), 0);
  const tabs = [
    ["overview", "Storefront Overview"],
    ["orders", "Orders"],
    ["products", "Products"],
    ["design", "Edit Storefront"],
    ["readiness", "Store Readiness"],
    ["payouts", "Payouts"],
  ];
  const overviewMetrics = [
    ["Store visits", analytics?.storeViews ?? 0],
    ["Product views", analytics?.productViews ?? 0],
    ["Paid orders", analytics?.orders ?? 0],
    ["Your payouts", formatPrice(analytics?.payoutsCents ?? 0)],
  ];
  const valueClass = "block break-words text-lg font-semibold tabular-nums text-foreground-950 sm:text-xl";
  const metricClass = "min-w-0 px-3 py-3 sm:px-4";
  const labelClass = "mt-0.5 block text-xs text-foreground-600 sm:text-sm";

  return (
    <section aria-labelledby="storefront-heading">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="storefront-heading" className={DASHBOARD_OVERVIEW_HEADING}>Storefront</h2>
        <button type="button" aria-expanded={managementOpen} onClick={onToggleManagement} className="min-h-11 text-sm font-semibold text-primary-800 underline underline-offset-4">
          {managementOpen ? "Hide storefront tools" : "Manage storefront"}
        </button>
      </div>

      <div className={`grid grid-cols-3 divide-x divide-background-400 ${DASHBOARD_OVERVIEW_SURFACE}`}>
        <div className={metricClass}><strong className={valueClass}>{loading ? "…" : activeProducts}</strong><span className={labelClass}>Active products</span></div>
        <button type="button" onClick={onOpenOrders} className={`${metricClass} text-left hover:bg-primary-50 focus-visible:outline-primary-600`}>
          <strong className={valueClass}>{loading ? "…" : openOrders}</strong><span className={`${labelClass} underline underline-offset-4`}>Open orders</span>
        </button>
        <div className={metricClass}><strong className={valueClass}>{loading ? "…" : formatPrice(grossSales)}</strong><span className={labelClass}>Gross sales</span></div>
      </div>

      {managementOpen && (
        <>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap gap-1" role="tablist" aria-label="Storefront management">
              {tabs.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === id}
                  onClick={() => onTabChange(id)}
                  className={`min-h-11 rounded-lg px-3 text-sm font-semibold ${activeTab === id ? "bg-primary-100 text-primary-900" : "text-foreground-700 hover:bg-background-100"}`}
                >
                  {label}
                </button>
              ))}
            </div>
            {storefrontListing?.slug && <Link to={`/listings/${storefrontListing.slug}/shop`} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center px-3 text-sm font-semibold text-primary-800 underline underline-offset-4">View Storefront</Link>}
          </div>
          {activeTab === "overview" && (
            <dl className="mt-2 grid grid-cols-2 gap-3 rounded-xl border border-background-200 p-4 sm:grid-cols-4">
              {overviewMetrics.map(([label, value]) => (
                <div key={label}>
                  <dt className={labelClass}>{label}</dt>
                  <dd className={valueClass}>{loading ? "…" : value}</dd>
                </div>
              ))}
            </dl>
          )}
        </>
      )}
    </section>
  );
}

function SellerReadiness({ listings, products }) {
  const listing = listings[0];
  const ownProducts = listing ? products.filter((product) => String(product.listingId) === String(listing.id)) : [];
  const steps = [
    ["Payout method connected", Boolean(listing?.payoutConfigured)],
    ["Store design published", Boolean(listing?.storefrontConfigured)],
    ["At least one active product", ownProducts.some((product) => product.active)],
    ["Shipping or pickup configured", ownProducts.some((product) => product.fulfillmentMode && product.fulfillmentMode !== "none")],
    ["Inventory ready", ownProducts.some((product) => !product.trackStock || Number(product.stockQuantity) > 0 || product.variants?.some((variant) => Number(variant.stockQuantity) > 0))],
  ];
  const complete = steps.filter(([, done]) => done).length;
  return (
    <section className={`${DASHBOARD_PANEL} border-secondary-200 bg-gradient-to-r from-background-50 via-secondary-50/50 to-primary-50/60 p-5`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><p className={DASHBOARD_EYEBROW}>Store readiness</p><h3 className="mt-1 text-base font-semibold text-foreground-950">{complete} of {steps.length} steps complete</h3></div>
        <div className="h-2 w-36 overflow-hidden rounded-full bg-secondary-200"><div className="h-full rounded-full bg-gradient-to-r from-primary-500 to-primary-700" style={{ width: `${complete / steps.length * 100}%` }} /></div>
      </div>
      <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
        {steps.map(([label, done]) => <div key={label} className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs ${done ? "border-primary-200 bg-primary-50 text-primary-900" : "border-background-200 bg-background-50/80 text-foreground-500"}`}><i className={done ? "ri-checkbox-circle-fill text-primary-600" : "ri-checkbox-blank-circle-line"} /><span>{label}</span></div>)}
      </div>
    </section>
  );
}
