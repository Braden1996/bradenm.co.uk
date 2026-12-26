/** Fields read once from the page's navigation entry, when the measurement is collected. */
type NavigationFields =
  | "responseStart"
  | "domContentLoaded"
  | "load"
  | "fontsStatus"
  | "observedUntil"
  | "userAgent"
  | "resources";

export interface RenderMeasurement {
  fcp: number | null;
  lcp: number | null;
  lcpElement: { tag: string | null; id: string | null; url: string; size: number } | null;
  fontsReady: number | null;
  fontLoadingEvents: number;
  cls: number;
  shifts: { startTime: number; value: number }[];
  responseStart: number;
  domContentLoaded: number;
  load: number;
  fontsStatus: FontFaceSetLoadStatus;
  observedUntil: number;
  userAgent: string;
  resources: {
    url: string;
    initiatorType: string;
    startTime: number;
    responseEnd: number;
    transferSize: number;
  }[];
}

// Runs before page scripts. Observers do not request resources, cause layout, or create input.
export function observeRender(): void {
  const measurement: Omit<RenderMeasurement, NavigationFields> = {
    fcp: null,
    lcp: null,
    lcpElement: null,
    fontsReady: null,
    fontLoadingEvents: 0,
    cls: 0,
    shifts: [],
  };
  let windowStart: number | null = null;
  let previousShift = 0;
  let windowScore = 0;
  const observers: { observer: PerformanceObserver; consume: (entries: PerformanceEntryList) => void }[] = [];
  const observe = (type: string, consume: (entries: PerformanceEntryList) => void) => {
    const observer = new PerformanceObserver((list) => {
      consume(list.getEntries());
    });
    observer.observe({ type, buffered: true });
    observers.push({ observer, consume });
  };
  observe("paint", (entries) => {
    for (const entry of entries) {
      if (entry.name === "first-contentful-paint") measurement.fcp = entry.startTime;
    }
  });
  observe("largest-contentful-paint", (entries) => {
    for (const entry of entries) {
      if (!(entry instanceof LargestContentfulPaint)) continue;
      measurement.lcp = entry.startTime;
      measurement.lcpElement = {
        tag: entry.element?.tagName ?? null,
        id: entry.element?.id ?? null,
        url: entry.url,
        size: entry.size,
      };
    }
  });
  observe("layout-shift", (entries) => {
    for (const entry of entries) {
      if (!(entry instanceof LayoutShift) || entry.hadRecentInput) continue;
      if (windowStart === null || entry.startTime - previousShift >= 1000 || entry.startTime - windowStart >= 5000) {
        windowStart = entry.startTime;
        windowScore = 0;
      }
      windowScore += entry.value;
      previousShift = entry.startTime;
      measurement.cls = Math.max(measurement.cls, windowScore);
      measurement.shifts.push({ startTime: entry.startTime, value: entry.value });
    }
  });
  document.fonts.addEventListener("loading", () => {
    measurement.fontLoadingEvents += 1;
    measurement.fontsReady = null;
  });
  document.fonts.addEventListener("loadingdone", () => {
    measurement.fontsReady = performance.now();
  });
  window.addEventListener(
    "load",
    () => {
      if (measurement.fontsReady === null && document.fonts.status === "loaded") {
        measurement.fontsReady = performance.now();
      }
    },
    { once: true },
  );
  window.readRenderMeasurement = () => {
    for (const { observer, consume } of observers) consume(observer.takeRecords());
    const [navigation] = performance.getEntriesByType("navigation");
    if (!(navigation instanceof PerformanceNavigationTiming)) throw new Error("The page reports no navigation");
    return {
      ...measurement,
      responseStart: navigation.responseStart,
      domContentLoaded: navigation.domContentLoadedEventEnd,
      load: navigation.loadEventEnd,
      fontsStatus: document.fonts.status,
      observedUntil: performance.now(),
      userAgent: navigator.userAgent,
      resources: performance.getEntriesByType("resource").flatMap((entry) => {
        if (!(entry instanceof PerformanceResourceTiming)) return [];
        const { name: url, initiatorType, startTime, responseEnd, transferSize } = entry;
        return { url, initiatorType, startTime, responseEnd, transferSize };
      }),
    };
  };
}
