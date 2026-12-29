import { afterEach, expect, it, vi } from "vitest";
import { trackMarketingEvent } from "./marketingAnalytics";
import { monitorWebVitals } from "./webVitals";

vi.mock("./config", () => ({ isLiveApi: true }));
vi.mock("./marketingAnalytics", () => ({ trackMarketingEvent: vi.fn() }));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  sessionStorage.removeItem("c767_performance_sample");
});

it("reports the latest LCP once when the browser lacks Array.prototype.at", () => {
  vi.useFakeTimers();
  vi.stubEnv("PROD", true);
  vi.stubGlobal("performance", { getEntriesByType: () => [] });
  sessionStorage.setItem("c767_performance_sample", "1");
  const observers = new Map();
  vi.stubGlobal("PerformanceObserver", class {
    constructor(callback) { this.callback = callback; }
    observe({ type }) { observers.set(type, this.callback); }
    disconnect() {}
  });
  const windowEvents = vi.spyOn(window, "addEventListener").mockImplementation(() => {});
  vi.spyOn(document, "addEventListener").mockImplementation(() => {});
  monitorWebVitals();

  const onPaint = observers.get("largest-contentful-paint");
  const reportPaints = (...entries) => onPaint({
    getEntries: () => Object.defineProperty(entries, "at", { value: undefined }),
  });
  reportPaints({ startTime: 50 });
  reportPaints({ startTime: 120 }, { startTime: 242.6 });
  reportPaints();
  const [, onHide] = windowEvents.mock.calls.find(([type]) => type === "pagehide");
  onHide();
  vi.advanceTimersByTime(60000);
  expect(trackMarketingEvent).toHaveBeenCalledTimes(1);
  expect(trackMarketingEvent).toHaveBeenCalledWith("performance_metric", {
    metadata: expect.objectContaining({ lcp: 243 }),
  });
});
