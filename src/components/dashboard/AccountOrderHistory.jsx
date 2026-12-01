import { useState } from "react";
import { getMyAccountOrders } from "../../data/repository";
import { useAsync } from "../../hooks/useAsync";
import { decodeEntities } from "../../lib/mappers";
import { DASHBOARD_OVERVIEW_HEADING, DASHBOARD_OVERVIEW_SURFACE } from "./dashboardStyles";

const previewOrders = [
  {
    id: 1001, number: "1001", kind: "shop", status: "completed", statusLabel: "Completed",
    date: "2026-11-24T14:30:00Z", total: "48.00", currency: "USD", shippingMethod: "Standard shipping",
    items: [{ id: 1, name: "Classic Connect767 T-Shirt", quantity: 2 }],
  },
  {
    id: 1002, number: "1002", kind: "uniform", status: "processing", statusLabel: "Processing",
    date: "2026-11-27T14:30:00Z", total: "540.00", currency: "USD", shippingMethod: "Team uniform shipping",
    items: [{ id: 2, name: "Custom football kit", quantity: 12 }],
  },
];

const sections = [
  { id: "shop-orders", kind: "shop", title: "Shop orders", empty: "No shop orders linked to your account." },
  { id: "uniform-orders", kind: "uniform", title: "Custom uniform orders", empty: "No custom uniform orders linked to your account." },
];

function OrderRow({ order, preview }) {
  const date = order.date && new Date(order.date);
  const dateLabel = date && Number.isFinite(date.getTime()) ? date.toLocaleDateString(undefined, { dateStyle: "medium" }) : "";
  const total = new Intl.NumberFormat(undefined, { style: "currency", currency: order.currency || "USD", currencyDisplay: "code" }).format(Number(order.total));
  const badge = order.status === "completed" ? "bg-primary-100 text-primary-900" : "bg-background-100 text-foreground-800";

  return (
    <details open={preview || undefined} className="group">
      <summary className="flex min-h-12 cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-sm hover:bg-background-100 [&::-webkit-details-marker]:hidden">
        <span className="font-bold text-foreground-950">Order #{order.number}</span>
        {dateLabel && <time className="text-foreground-600" dateTime={order.date}>{dateLabel}</time>}
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${badge}`}>{decodeEntities(order.statusLabel)}</span>
        <span className="ml-auto font-semibold tabular-nums text-foreground-950">{total}</span>
        <i className="ri-arrow-down-s-line text-lg leading-none group-open:rotate-180" aria-hidden="true" />
      </summary>
      <div className="border-t border-background-300 px-4 py-3 text-sm text-foreground-700">
        <ul className="space-y-1.5">
          {order.items.map((item) => (
            <li key={item.id} className="flex items-start justify-between gap-3">
              <span>{decodeEntities(item.name)}</span>
              <span className="shrink-0">Qty {item.quantity}</span>
            </li>
          ))}
        </ul>
        {order.shippingMethod && <p className="mt-2 text-foreground-600">Delivery: {decodeEntities(order.shippingMethod)}</p>}
      </div>
    </details>
  );
}

export default function AccountOrderHistory({ preview = false }) {
  const { data, loading, error, reload } = useAsync(
    () => preview ? Promise.resolve({ orders: previewOrders, hasMore: false }) : getMyAccountOrders(),
    [preview],
  );
  const [earlier, setEarlier] = useState(null);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [earlierError, setEarlierError] = useState(false);
  const hasMore = earlier?.hasMore ?? data?.hasMore;
  const orders = [...(data?.orders || []), ...(earlier?.orders || [])];

  async function loadEarlier() {
    setLoadingEarlier(true);
    setEarlierError(false);
    const page = (earlier?.page || 1) + 1;
    try {
      const result = await getMyAccountOrders(page);
      const seen = new Set(orders.map((order) => order.id));
      setEarlier({
        page,
        hasMore: result.hasMore,
        orders: [...(earlier?.orders || []), ...result.orders.filter((order) => !seen.has(order.id))],
      });
    } catch {
      setEarlierError(true);
    } finally {
      setLoadingEarlier(false);
    }
  }

  return (
    <div className="space-y-8">
      {sections.map(({ id, kind, title, empty }) => {
        const matches = orders.filter((order) => order.kind === kind);
        return (
          <section key={id} id={id} className="scroll-mt-24" aria-labelledby={`${id}-title`}>
            <h2 id={`${id}-title`} className={`mb-3 ${DASHBOARD_OVERVIEW_HEADING}`}>{title}</h2>
            {matches.length > 0 ? (
              <div className={`divide-y divide-background-300 ${DASHBOARD_OVERVIEW_SURFACE}`}>
                {matches.map((order) => <OrderRow key={order.id} order={order} preview={preview} />)}
              </div>
            ) : (
              <div className={`px-4 py-3 text-sm text-foreground-700 ${DASHBOARD_OVERVIEW_SURFACE}`}>
                {loading ? <p role="status">Loading orders…</p> : error ? (
                  <p>Order history is unavailable. <button type="button" className="font-semibold text-primary-800 underline" onClick={reload}>Try again</button></p>
                ) : <p>{hasMore ? "No orders of this type in the results shown." : empty}</p>}
              </div>
            )}
          </section>
        );
      })}
      {hasMore && (
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" disabled={loadingEarlier} onClick={loadEarlier} className="min-h-11 rounded-md border border-background-400 px-4 text-sm font-semibold text-primary-800 hover:bg-background-100 disabled:opacity-60">
            {loadingEarlier ? "Loading orders…" : "Load earlier orders"}
          </button>
          {earlierError && <p role="alert" className="text-sm text-foreground-700">Couldn't load earlier orders. Try again.</p>}
        </div>
      )}
    </div>
  );
}
