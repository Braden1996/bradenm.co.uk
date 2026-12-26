import type { EnhancementTier } from "@bradenm/browser-kit/enhancement-tier";

// The canvas stage is wider than the portrait media and crops responsively.
export const STAGE_WIDTH = 1440;
export const STAGE_HEIGHT = 800;

/** Preserve device-pixel backing while sharing one print resolution across tiers. */
export function portraitBackingSize(width: number, height: number, ratio: number, _tier: EnhancementTier) {
  const scale = Math.min(width / STAGE_WIDTH, height / STAGE_HEIGHT);
  const backingWidth = Math.max(1, Math.round(STAGE_WIDTH * scale * ratio));
  const backingHeight = Math.max(1, Math.round(STAGE_HEIGHT * scale * ratio));
  const carrierScale = 1.5;
  return {
    width: backingWidth,
    height: backingHeight,
    carrierWidth: STAGE_WIDTH * carrierScale,
    carrierHeight: STAGE_HEIGHT * carrierScale,
  };
}
