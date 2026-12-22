import { useEffect, useRef, useState } from "react";
import { getShopReviews, submitShopReview } from "../data/repository";
import { useAuth } from "../hooks/useAuth";
import { authRedirectHref } from "../lib/authReturnPath";
import { shopReviewPage } from "../lib/shopReviews";
import Button from "./ui/Button";
import { FormField, Input, Textarea } from "./ui/FormField";

const stars = [1, 2, 3, 4, 5];

function RatingInput() {
  const [value, setValue] = useState(0);
  const [hover, setHover] = useState(0);
  return (
    <fieldset>
      <legend className="text-sm font-semibold">Your rating</legend>
      <div className="flex" onMouseLeave={() => setHover(0)}>
        {stars.map((star) => (
          <label key={star} className="cursor-pointer" onMouseEnter={() => setHover(star)}>
            <input type="radio" name="rating" value={star} required
              className="peer sr-only" aria-label={star + (star === 1 ? " star" : " stars")}
              onChange={() => { setHover(0); setValue(star); }} />
            <span className="grid size-11 place-items-center rounded-lg text-2xl peer-focus-visible:ring-2 peer-focus-visible:ring-primary-600">
              <i aria-hidden="true" className={star <= (hover || value) ? "ri-star-fill text-amber-600" : "ri-star-line text-foreground-500"} />
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function ReviewForm({ id, sending, setState, onClose }) {
  const [error, setError] = useState("");
  async function submit(event) {
    event.preventDefault();
    if (sending) return;
    const { orderId, email, author, rating, text } = Object.fromEntries(new FormData(event.currentTarget));
    if (!author.trim() || !text.trim()) return setError("Enter your public name and review.");
    setState("sending");
    setError("");
    try {
      const result = await submitShopReview(id, {
        orderId: Number(orderId), email: email.trim(), author: author.trim(), rating: Number(rating), text: text.trim(),
      });
      if (result?.status !== "pending") throw new Error("We couldn't confirm your submission. Please contact support.");
      setState("sent");
    } catch (err) {
      setError(err.message || "Couldn’t submit your review. Please try again.");
      setState("open");
    }
  }
  return (
    <form id="shop-review-form" onSubmit={submit} className="mt-5 space-y-5 border-t border-background-200 pt-5">
      <p className="text-sm leading-relaxed text-foreground-700">
        We use your order number and billing email privately to confirm your purchase.
        Only your public name, rating and review will be shown after approval.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Order number" htmlFor="review-order">
          <Input id="review-order" name="orderId" inputMode="numeric" pattern="[0-9]+" maxLength={15} required />
        </FormField>
        <FormField label="Billing email" htmlFor="review-email">
          <Input id="review-email" name="email" type="email" autoComplete="email" required />
        </FormField>
        <FormField label="Public name" htmlFor="review-author">
          <Input id="review-author" name="author" maxLength={60} autoComplete="nickname" required />
        </FormField>
        <RatingInput />
      </div>
      <FormField label="Your review" htmlFor="review-text">
        <Textarea id="review-text" name="text" required rows={4} maxLength={1000}
          placeholder="What did you like? What would you tell another shopper?" />
      </FormField>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={sending}>{sending ? "Submitting…" : "Submit review"}</Button>
        <Button variant="ghost" onClick={onClose} disabled={sending}>Cancel</Button>
      </div>
    </form>
  );
}

function ReviewAction({ product, loginRequired }) {
  const { isAuthenticated, email } = useAuth();
  const [state, setState] = useState("closed");
  const open = state === "open" || state === "sending";
  const toggle = useRef(null);
  const success = useRef(null);
  useEffect(() => { setState("closed"); }, [email]);
  useEffect(() => {
    if (state === "sent") success.current?.focus();
  }, [state]);
  if (state === "sent") {
    return <p ref={success} role="status" tabIndex={-1} className="text-sm font-semibold text-primary-800">
      Thank you! Your review is awaiting approval.
    </p>;
  }
  if (loginRequired && !isAuthenticated) {
    return <Button to={authRedirectHref("login", "/shop/" + product.slug + "#product-reviews", { buyer: true })}>
      Sign in to review
    </Button>;
  }
  return (
    <>
      <Button ref={toggle} variant="outline" icon={open ? "ri-close-line" : "ri-edit-line"} iconPosition="left"
        aria-expanded={open} aria-controls={open ? "shop-review-form" : undefined} disabled={state === "sending"}
        onClick={() => setState(open ? "closed" : "open")}>
        {open ? "Close form" : "Write a review"}
      </Button>
      {open && (
        <div className="w-full">
          <ReviewForm key={email} id={product.id} sending={state === "sending"} setState={setState}
            onClose={() => { setState("closed"); toggle.current?.focus(); }} />
        </div>
      )}
    </>
  );
}

export default function ShopReviews({ product, page }) {
  const [items, setItems] = useState(page.reviews);
  const [current, setCurrent] = useState(1);
  const [pages, setPages] = useState(page.totalPages);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (window.location.hash === "#product-reviews") document.getElementById("product-reviews")?.scrollIntoView();
  }, []);
  async function more() {
    setLoading(true);
    setError("");
    try {
      const next = shopReviewPage(await getShopReviews(product.id, current + 1));
      if (!next) throw new Error();
      setItems((all) => [...all, ...next.reviews.filter((r) => !all.some((existing) => existing.id === r.id))]);
      setPages(next.totalPages);
      setCurrent(current + 1);
    } catch {
      setError("Couldn’t load more reviews. Please try again.");
    } finally {
      setLoading(false);
    }
  }
  return (
    <section id="product-reviews" aria-labelledby="product-reviews-title"
      className="mx-auto mt-10 max-w-6xl scroll-mt-28 rounded-2xl border border-background-200 bg-background-50 p-5 shadow-sm md:p-8">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div>
          <h2 id="product-reviews-title" className="font-heading text-2xl font-semibold text-foreground-950">Customer reviews</h2>
          {page.ratingCount > 0 ? (
            <p className="mt-2 flex items-center gap-2 text-sm text-foreground-700">
              <i className="ri-star-fill text-amber-600" aria-hidden="true" />
              <strong>{page.averageRating} out of 5</strong> · {page.ratingCount} {page.ratingCount === 1 ? "rating" : "ratings"}
            </p>
          ) : !items.length && (
            <p className="mt-1 text-sm text-foreground-600">No reviews yet.{page.reviewsOpen && " Bought this product? Share your experience."}</p>
          )}
        </div>
        {page.reviewsOpen && <ReviewAction product={product} loginRequired={page.loginRequired} />}
      </div>
      {items.map(({ id, author, text, rating, date, verified }) => (
        <article key={id} className="mt-5 border-t border-background-200 pt-5 text-sm [overflow-wrap:anywhere]">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <strong>{author}</strong>
            {verified && <span className="rounded-full bg-primary-50 px-2 py-1 text-xs font-semibold text-primary-800">Verified purchase</span>}
            {date && <time dateTime={date} className="text-xs text-foreground-600">
              {new Date(date).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })}
            </time>}
          </div>
          <div className="mt-2 flex gap-0.5 text-amber-600" role="img" aria-label={rating + " out of 5 stars"}>
            {stars.map((star) => <i key={star} aria-hidden="true" className={star <= rating ? "ri-star-fill" : "ri-star-line"} />)}
          </div>
          <p className="mt-2 whitespace-pre-line leading-relaxed text-foreground-800">{text}</p>
        </article>
      ))}
      {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
      {current < pages && (
        <Button className="mt-5" variant="outline" disabled={loading} onClick={more}>
          {loading ? "Loading…" : "Show more reviews"}
        </Button>
      )}
    </section>
  );
}
