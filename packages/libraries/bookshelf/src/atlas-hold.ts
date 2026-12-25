import type { AtlasBook } from "./atlas-layout";

/** Where a held book faces, in radians, and how far it floats, as a fraction of its height. */
interface AtlasHoldPose {
  yaw: number;
  pitch: number;
  float: number;
}

/** A book at rest is turned a little, so its spine and the light across its cover both show. */
const ATLAS_REST = { yaw: 0.3, pitch: 0.05 };

/** How much of the space it is given a held book fills, leaving room for the nearer edge as it turns. */
const HELD_SIZE = 0.93;

/** World units to pixels, for a book held in a space of this size. */
export function heldScale(profile: AtlasBook["profile"], space: { width: number; height: number }): number {
  return Math.min(space.width / profile.width, space.height / profile.height) * HELD_SIZE;
}

const TURN = Math.PI * 2;
/** How far a book can be tipped towards or away from the reader. */
const TILT = 0.8;
const FASTEST = 16;
const SUBSTEP = 1 / 240;

/** Springs, as a natural frequency and a damping ratio. */
const FOLLOW = { speed: 34, damping: 1 };
const PLACE = { speed: 13, damping: 1 };
const RETURN = { speed: 6.4, damping: 0.68 };

/**
 * How a book moves while it is held. It follows a drag with a little weight, carries on
 * for a moment when let go, then swings back to where it was and drifts gently there.
 */
export class AtlasHold {
  private yaw = ATLAS_REST.yaw;
  private pitch = ATLAS_REST.pitch;
  private yawSpeed = 0;
  private pitchSpeed = 0;
  /** Where the hand has pushed the book to, before the tilt is limited. */
  private aimYaw = ATLAS_REST.yaw;
  private aimPitch = 0;
  private state: "resting" | "held" | "placed" = "resting";
  private drift = 0;
  private clock = 0;
  private float = 0;
  private calm: boolean;

  /** A calm book comes to rest and stays there, for a machine too slow to draw it drifting. */
  constructor(calm = false) {
    this.calm = calm;
  }

  /** Let the drift die away, for good. */
  quieten(): void {
    this.calm = true;
  }

  /** Whether nothing will move until the book is next touched. */
  get still(): boolean {
    if (!this.calm || this.state === "held") return false;
    const resting = this.state === "resting";
    const yaw = resting ? ATLAS_REST.yaw : this.aimYaw;
    const pitch = resting ? ATLAS_REST.pitch : TILT * Math.tanh(this.aimPitch / TILT);
    const left = [this.yaw - yaw, this.pitch - pitch, this.yawSpeed, this.pitchSpeed, this.float];
    return this.drift < 0.005 && left.every((amount) => Math.abs(amount) < 0.001);
  }

  /** Take hold of the book where it is now. */
  grab(): void {
    this.settleDrift();
    this.state = "held";
  }

  /** Turn a held book, in radians. */
  turn(yaw: number, pitch: number): void {
    if (this.state !== "held") return;
    this.aim(yaw, pitch);
  }

  /** Turn the book a step and leave it there, for keys, which have nothing to let go of. */
  place(yaw: number, pitch: number): void {
    if (this.state === "resting") this.settleDrift();
    this.state = "placed";
    this.aim(yaw, pitch);
  }

  /** Let go. The book returns by whichever way round it is already heading. */
  release(): void {
    if (this.state !== "held") return;
    this.home();
  }

  home(): void {
    this.state = "resting";
    // Turns are counted from the pose the book will coast to, so a spin is finished, not undone.
    const turns = Math.round((this.yaw + this.yawSpeed * 0.16 - ATLAS_REST.yaw) / TURN);
    this.yaw -= turns * TURN;
  }

  /** Advance by `milliseconds`. Long frames are the caller's to shorten. */
  step(milliseconds: number): void {
    const seconds = milliseconds / 1000;
    const steps = Math.max(1, Math.ceil(seconds / SUBSTEP));
    const slice = seconds / steps;
    const resting = this.state === "resting";
    const spring = resting ? RETURN : this.state === "held" ? FOLLOW : PLACE;
    const yaw = resting ? ATLAS_REST.yaw : this.aimYaw;
    const pitch = resting ? ATLAS_REST.pitch : TILT * Math.tanh(this.aimPitch / TILT);
    const pull = spring.speed ** 2;
    const drag = 2 * spring.damping * spring.speed;
    for (let index = 0; index < steps; index++) {
      this.yawSpeed += (pull * (yaw - this.yaw) - drag * this.yawSpeed) * slice;
      this.pitchSpeed += (pull * (pitch - this.pitch) - drag * this.pitchSpeed) * slice;
      this.yaw += this.yawSpeed * slice;
      this.pitch += this.pitchSpeed * slice;
    }
    this.yawSpeed = Math.max(-FASTEST, Math.min(FASTEST, this.yawSpeed));
    this.pitchSpeed = Math.max(-FASTEST, Math.min(FASTEST, this.pitchSpeed));
    const rise = resting ? this.drift * 0.008 * Math.sin(this.clock * 1.05) : 0;
    this.float += (rise - this.float) * (1 - Math.exp(-seconds / 0.18));
    if (!resting) return;
    // The drift only gathers once the book is nearly home, so it never fights the swing back.
    const away = Math.hypot(this.yaw - ATLAS_REST.yaw, this.pitch - ATLAS_REST.pitch);
    const wanted = this.calm ? 0 : Math.max(0, 1 - away * 4);
    this.drift += (wanted - this.drift) * (1 - Math.exp(-seconds / (this.calm ? 0.15 : 0.9)));
    this.clock += seconds;
  }

  pose(): AtlasHoldPose {
    const { yaw, pitch } = this.sway();
    return { yaw: this.yaw + yaw, pitch: this.pitch + pitch, float: this.float };
  }

  private aim(yaw: number, pitch: number) {
    this.aimYaw += yaw;
    // Past the limit the hand keeps moving but the aim does not run away from it.
    this.aimPitch = Math.max(-TILT * 2, Math.min(TILT * 2, this.aimPitch + pitch));
  }

  private sway() {
    const { clock, drift } = this;
    return {
      yaw: drift * (0.15 * Math.sin(clock * 0.8) + 0.025 * Math.sin(clock * 1.9)),
      pitch: drift * 0.05 * Math.sin(clock * 0.62),
    };
  }

  /** Make the drifting pose the real one, so taking hold of the book does not nudge it. */
  private settleDrift() {
    const pose = this.sway();
    this.yaw += pose.yaw;
    this.pitch += pose.pitch;
    this.aimYaw = this.yaw;
    this.aimPitch = TILT * Math.atanh(Math.max(-0.96, Math.min(0.96, this.pitch / TILT)));
    this.drift = 0;
    this.clock = 0;
  }
}
