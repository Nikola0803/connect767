import { isLiveApi } from "./config";
import { trackMarketingEvent } from "./marketingAnalytics";

const SAMPLE_KEY = "c767_performance_sample";
const SAMPLE_RATE = 0.1;
const REPORT_DELAY_MS = 60000;

function isSampledSession() {
  try {
    const existing = sessionStorage.getItem(SAMPLE_KEY);
    if (existing !== null) return existing === "1";
    const sampled = Math.random() < SAMPLE_RATE;
    sessionStorage.setItem(SAMPLE_KEY, sampled ? "1" : "0");
    return sampled;
  } catch {
    return Math.random() < SAMPLE_RATE;
  }
}

function observe(type, callback, options = {}) {
  try {
    const observer = new PerformanceObserver((list) => callback(list.getEntries()));
    observer.observe({ type, buffered: true, ...options });
    return observer;
  } catch {
    return null;
  }
}

export function monitorWebVitals() {
  if (!import.meta.env.PROD || !isLiveApi || typeof PerformanceObserver === "undefined") return;
  if (navigator.doNotTrack === "1" || !isSampledSession()) return;

  const metrics = {};
  const navigation = performance.getEntriesByType("navigation")[0];
  if (navigation?.responseStart >= 0) metrics.ttfb = Math.round(navigation.responseStart);

  const observers = [
    observe("paint", (entries) => {
      const fcp = entries.find((entry) => entry.name === "first-contentful-paint");
      if (fcp) metrics.fcp = Math.round(fcp.startTime);
    }),
    observe("largest-contentful-paint", (entries) => {
      // Some browsers support LCP observation but lack Array.prototype.at.
      const latest = entries[entries.length - 1];
      if (latest) metrics.lcp = Math.round(latest.startTime);
    }),
    observe("layout-shift", (entries) => {
      metrics.cls = Number((entries.reduce(
        (total, entry) => total + (entry.hadRecentInput ? 0 : entry.value),
        metrics.cls || 0
      )).toFixed(4));
    }),
    observe("event", (entries) => {
      for (const entry of entries) {
        if (!entry.interactionId) continue;
        metrics.inp = Math.max(metrics.inp || 0, Math.round(entry.duration));
      }
    }, { durationThreshold: 40 }),
  ].filter(Boolean);

  let sent = false;
  const report = () => {
    if (sent) return;
    sent = true;
    observers.forEach((observer) => observer.disconnect());
    if (!Object.keys(metrics).length) return;
    const connection = navigator.connection?.effectiveType;
    trackMarketingEvent("performance_metric", {
      metadata: {
        ...metrics,
        connection: ["slow-2g", "2g", "3g", "4g"].includes(connection) ? connection : "unknown",
      },
    });
  };

  window.setTimeout(report, REPORT_DELAY_MS);
  window.addEventListener("pagehide", report, { once: true });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") report();
  }, { once: true });
}
