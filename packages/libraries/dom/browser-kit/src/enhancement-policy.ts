import { enhancementTier, isSlowConnection, type EnhancementTier } from "./enhancement-tier";

type EnhancementConnection = EventTarget & { saveData?: boolean; effectiveType?: string };
type EnhancementNavigator = Navigator & {
  connection?: EnhancementConnection;
  deviceMemory?: number;
};

const POLICY_CHANGE_EVENT = "site:enhancement-change";
let webglFailed = false;

function connection() {
  // SAFETY: these optional browser hints are absent from lib.dom and remain optional here.
  return (navigator as EnhancementNavigator).connection;
}

export function readEnhancementTier(): EnhancementTier {
  // SAFETY: deviceMemory is an optional browser hint; unsupported engines use undefined.
  const memory = (navigator as EnhancementNavigator).deviceMemory;
  return enhancementTier({
    reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    saveData: connection()?.saveData === true,
    coarsePointer: window.matchMedia("(pointer: coarse)").matches,
    connectionType: connection()?.effectiveType,
    webglAvailable: webglFailed ? false : undefined,
    memory,
    cores: navigator.hardwareConcurrency,
  });
}

/**
 * Whether a visitor's first sign of presence may fetch enhancements ahead of
 * their intent. A reported slow link keeps every download behind intent.
 */
export function readAllowsWarmup(): boolean {
  return readEnhancementTier() !== "static" && !isSlowConnection(connection()?.effectiveType);
}

/** Share a failure discovered by an intended effect; never probe during first paint. */
export function reportWebGLFailure(): void {
  if (webglFailed) return;
  webglFailed = true;
  window.dispatchEvent(new Event(POLICY_CHANGE_EVENT));
}

export function watchEnhancementPolicy(changed: () => void, signal: AbortSignal): void {
  for (const query of ["(prefers-reduced-motion: reduce)", "(pointer: coarse)"]) {
    window.matchMedia(query).addEventListener("change", changed, { signal });
  }
  connection()?.addEventListener("change", changed, { signal });
  window.addEventListener(POLICY_CHANGE_EVENT, changed, { signal });
}
