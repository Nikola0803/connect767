import { useEffect, useId, useRef, useState } from "react";
import { submitReview } from "../data/repository";

function StarPicker({ value, onChange }) {
  const [hover, setHover] = useState(0);
  return (
    <div role="group" aria-label="Your rating" className="grid grid-cols-5 gap-1">
      {[1, 2, 3, 4, 5].map((star) => (
        <button
          key={star}
          type="button"
          aria-label={`${star} ${star === 1 ? "star" : "stars"}`}
          aria-pressed={value === star}
          onClick={() => onChange(star)}
          onPointerEnter={(event) => {
            if (event.pointerType === "mouse") setHover(star);
          }}
          onPointerLeave={() => setHover(0)}
          className="min-h-11 rounded-lg text-2xl cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-primary-600"
        >
          <i
            aria-hidden="true"
            className={`${
              star <= (hover || value) ? "ri-star-fill text-accent-500" : "ri-star-line text-background-400"
            }`}
          />
        </button>
      ))}
    </div>
  );
}

export function WriteReviewButton({ listingSlug, listingTitle }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef(null);
  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className="inline-flex min-h-11 items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-accent-300 text-accent-700 hover:bg-accent-50 transition-colors cursor-pointer"
      >
        <i className="ri-edit-line" />
        Write a Review
      </button>
      {open && (
        <WriteReviewModal
          listingSlug={listingSlug}
          listingTitle={listingTitle}
          onClose={() => {
            setOpen(false);
            trigger.current?.focus({ preventScroll: true });
          }}
        />
      )}
    </>
  );
}

export default function WriteReviewModal({ listingSlug, listingTitle, onClose }) {
  const titleId = useId();
  const closeButton = useRef(null);
  const [rating, setRating] = useState(0);
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeButton.current?.focus({ preventScroll: true });
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  useEffect(() => {
    if (done) closeButton.current?.focus({ preventScroll: true });
  }, [done]);

  const handleDialogKeys = (event) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose();
    }
    if (event.key !== "Tab") return;
    const controls = event.currentTarget.querySelectorAll("button:not([disabled]), input, textarea");
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!rating) { setError("Please select a star rating."); return; }
    if (!name.trim()) { setError("Please enter your name."); return; }
    if (!text.trim()) { setError("Please write your review."); return; }
    setError("");
    setSubmitting(true);
    try {
      await submitReview(listingSlug, { rating, name, text });
      setDone(true);
    } catch {
      setError("Couldn't submit your review. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center p-4 pb-[max(1rem,env(safe-area-inset-bottom))] bg-foreground-950/50 backdrop-blur-sm"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={handleDialogKeys}
        className="bg-background-50 rounded-2xl shadow-xl w-full max-w-md max-h-[calc(100vh-2rem)] supports-[height:100dvh]:max-h-[calc(100dvh-1rem-max(1rem,env(safe-area-inset-bottom)))] overflow-y-auto overscroll-contain p-4 sm:p-6"
      >
        <div className="flex items-center justify-between mb-5">
          <h2 id={titleId} className="font-heading text-xl font-medium text-foreground-950 [overflow-wrap:anywhere]">
            Review <span className="text-primary-700">{listingTitle}</span>
          </h2>
          <button
            ref={closeButton}
            type="button"
            aria-label="Close review"
            onClick={onClose}
            className="size-11 shrink-0 flex items-center justify-center rounded-lg text-foreground-500 hover:bg-background-100 cursor-pointer"
          >
            <i className="ri-close-line text-lg" />
          </button>
        </div>

        {done ? (
          <div className="text-center py-8" role="status">
            <div className="w-14 h-14 mx-auto flex items-center justify-center rounded-full bg-primary-100 text-primary-600 mb-4">
              <i className="ri-check-line text-2xl" />
            </div>
            <p className="font-semibold text-foreground-950 mb-1">Review submitted!</p>
            <p className="text-sm text-foreground-500 font-label">
              Thank you — it will appear after a brief review.
            </p>
            <button
              type="button"
              onClick={onClose}
              className="mt-5 px-5 py-2.5 rounded-lg bg-primary-500 text-background-50 text-sm font-semibold hover:bg-primary-600 cursor-pointer"
            >
              Close
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <p className="block text-sm font-semibold text-foreground-800 mb-2">
                Your rating <span className="text-accent-500">*</span>
              </p>
              <StarPicker value={rating} onChange={setRating} />
            </div>
            <div>
              <label htmlFor="review-name" className="block text-sm font-semibold text-foreground-800 mb-1.5">
                Your name <span className="text-accent-500">*</span>
              </label>
              <input
                id="review-name"
                name="name"
                autoComplete="name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Jane D."
                className="w-full px-3 py-2.5 text-sm rounded-lg border border-background-300 bg-background-50 text-foreground-950 placeholder-foreground-400 focus:outline-none focus:border-primary-400 font-label"
              />
            </div>
            <div>
              <label htmlFor="review-text" className="block text-sm font-semibold text-foreground-800 mb-1.5">
                Your review <span className="text-accent-500">*</span>
              </label>
              <textarea
                id="review-text"
                rows={4}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Share your experience..."
                className="w-full px-3 py-2.5 text-sm rounded-lg border border-background-300 bg-background-50 text-foreground-950 placeholder-foreground-400 focus:outline-none focus:border-primary-400 font-label resize-y"
              />
            </div>
            {error && (
              <p role="alert" className="text-xs text-accent-700 font-label">{error}</p>
            )}
            <div className="flex flex-wrap gap-3 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="min-h-11 flex-1 px-4 py-2.5 rounded-lg border border-background-300 text-sm font-semibold text-foreground-700 hover:bg-background-100 cursor-pointer transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-11 flex-1 px-4 py-2.5 rounded-lg bg-primary-500 text-background-50 text-sm font-semibold hover:bg-primary-600 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-colors"
              >
                {submitting ? "Submitting…" : "Submit Review"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
