export type EnhancementTier = "static" | "light" | "full";

interface EnhancementSignals {
  reducedMotion: boolean;
  saveData: boolean;
  coarsePointer: boolean;
  webglAvailable?: boolean | undefined;
  connectionType?: string | undefined;
  memory?: number | undefined;
  cores?: number | undefined;
}

const SLOW_CONNECTIONS = new Set(["slow-2g", "2g", "3g"]);

export function isSlowConnection(connectionType: string | undefined): boolean {
  return SLOW_CONNECTIONS.has(connectionType ?? "");
}

/** Optional capacity hints only lower quality; their absence keeps the full artwork. */
export function enhancementTier(signals: EnhancementSignals): EnhancementTier {
  if (signals.reducedMotion || signals.saveData || signals.webglAvailable === false) return "static";
  if (
    signals.coarsePointer ||
    isSlowConnection(signals.connectionType) ||
    (signals.memory !== undefined && signals.memory <= 4) ||
    (signals.cores !== undefined && signals.cores <= 4)
  ) {
    return "light";
  }
  return "full";
}
