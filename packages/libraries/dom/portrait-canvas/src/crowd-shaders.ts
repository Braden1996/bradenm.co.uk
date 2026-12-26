import { MEDIA_TO_STAGE_X } from "@bradenm/portrait-dots/collage";
import type { Point } from "@bradenm/portrait-dots/frame";
import type { Story } from "@bradenm/portrait-dots/story";

import { FIELD_HEIGHT, FIELD_PITCH, FIELD_WIDTH, UNPACK } from "./brush-shader";
import { LOOK, PHOTO_SHIFT, PHOTO_ZOOM } from "./look";

/** Where each number about a dot is found. The first three come from its record, the others from what it is doing. */
export const DOT = { place: 1, turn: 2, tones: 3, motion: 4, state: 5, landing: 6 } as const;

/** Somewhere no dot will ever be, for what a picture without a story leaves out. */
const NOWHERE: Point = [-9999, -9999];

const vec2 = (point: readonly number[]) => `vec2(${point.map((value) => value.toFixed(4)).join()})`;
const vec4 = (values: readonly number[]) => `vec4(${values.map((value) => value.toFixed(4)).join()})`;
const rgb = (colour: readonly number[]) => `vec3(${colour.map((value) => (value / 255).toFixed(4)).join()})`;

export const CHANCE = `
// A number of its own for each dot, which stays the same for as long as the dot lives.
float chance(float seed) { return fract(sin(seed * 12.9898 + 4.1) * 43758.5453); }
`;

const HEADER = `#version 300 es
precision highp float;
precision highp int;
const vec2 PHOTO = vec2(1200.0, 800.0);
const float TURN = 6.2832;
${CHANCE}float dotId() { return float(gl_VertexID & 8191); }
vec2 toStage(vec2 photo) {
  return ((photo / PHOTO + vec2(${PHOTO_SHIFT}, 0.0) - 0.5) * ${PHOTO_ZOOM} + 0.5) * PHOTO + vec2(${MEDIA_TO_STAGE_X}.0, 0.0);
}
`;

const DOT_INPUTS = `
layout(location = ${DOT.place}) in vec2 aPlace;
layout(location = ${DOT.turn}) in float aTurn; // 0 when round, or 1 to 8 for the way it lies
layout(location = ${DOT.tones}) in vec2 aTones; // at rest, and with the mouth open
layout(location = ${DOT.motion}) in vec4 aMotion; // how far it is from home, and its speed
layout(location = ${DOT.state}) in vec2 aState; // the tone it has now, and how stirred it is
`;

/** How big a dot of a given tone is drawn. */
const SIZE = `
float dotSize(float homeTone) {
  return ${LOOK.scale} * (0.6 + pow(mix(${LOOK.sizes[0]}, ${LOOK.sizes[1]}, pow(homeTone, ${LOOK.rise})), 1.3));
}
// A dot that has taken on another tone covers as much paper as that tone needs.
float swell(float tone, float homeTone) {
  if (tone < 0.012) return 0.0;
  return sqrt(log(1.0 - 0.96 * min(tone, 0.99)) / log(1.0 - 0.96 * min(homeTone, 0.99)));
}
`;

const headOf = (story: Story | undefined) => `
vec2 nodBy(vec2 photo, vec3 head) {
  float distance = length((photo - ${vec2(story?.head.centre ?? NOWHERE)}) / ${vec2(story?.head.size ?? [1, 1])});
  vec2 arm = photo - ${vec2(story?.head.pivot ?? NOWHERE)};
  return (1.0 - smoothstep(0.9, 1.5, distance)) * (head.xy + head.z * vec2(-arm.y, arm.x));
}
`;

/** The cup's near wall, which hides whatever is inside it. */
export function insideCup(story: Story | undefined): string {
  const wall = story?.cup.wall;
  if (!wall) return "float insideCup(vec2 photo) { return 0.0; }";
  const [x, y] = wall.along;
  return `
float insideCup(vec2 photo) {
  vec2 off = photo - ${vec2(wall.centre)};
  vec2 at = vec2(dot(off, ${vec2([x, y])}), dot(off, ${vec2([-y, x])}));
  vec2 rim = at / ${vec2(wall.size)};
  return abs(at.x) < ${(wall.size[0] + 1).toFixed(1)} && at.y > 0.0 && dot(rim, rim) > 1.0 ? 1.0 : 0.0;
}
`;
}

/** Where something in the photo is at this moment. */
export function placement(story: Story | undefined): string {
  const { along = [1, 0], elbow = NOWHERE, joints = [0, 1, 2, 3] } = story?.arm ?? {};
  return `
uniform vec2 uArm[12];
uniform vec4 uSpoon; // place, turn, size
uniform vec4 uScoop;
uniform vec3 uHead;
const vec4 JOINTS = ${vec4(joints)};
vec2 bend(vec2 photo, vec2 joint[12]) {
  float at = clamp(dot(photo - ${vec2(elbow)}, ${vec2(along)}), 0.0, JOINTS.w);
  vec4 near =
    at < JOINTS.y ? vec4(1.0 - at / JOINTS.y, at / JOINTS.y, 0.0, 0.0) :
    at < JOINTS.z ? vec4(0.0, JOINTS.z - at, at - JOINTS.y, 0.0) / (JOINTS.z - JOINTS.y) :
    vec4(0.0, 0.0, JOINTS.w - at, at - JOINTS.z) / (JOINTS.w - JOINTS.z);
  vec2 bent = photo;
  for (int i = 0; i < 4; i++) {
    vec2 off = (photo - ${vec2(elbow)} - ${vec2(along)} * JOINTS[i]) / 100.0;
    bent += near[i] * (joint[i * 3] + joint[i * 3 + 1] * off.x + joint[i * 3 + 2] * off.y);
  }
  return bent;
}
vec2 carry(vec2 photo, vec2 grip, vec4 pose) {
  vec2 off = (photo - grip) * pose.w;
  return pose.xy + vec2(cos(pose.z) * off.x - sin(pose.z) * off.y, sin(pose.z) * off.x + cos(pose.z) * off.y);
}
${headOf(story)}
${insideCup(story)}
vec2 placeNow(vec2 photo, int layer) {
  if (layer == 1) return bend(photo, uArm);
  if (layer == 2) return carry(photo, ${vec2(story?.spoon.grip ?? NOWHERE)}, uSpoon);
  if (layer == 3) return carry(photo, ${vec2(story?.spoon.scoopAt ?? NOWHERE)}, uScoop);
  return photo + nodBy(photo, uHead);
}
`;
}

/**
 * Moves the dots of the body and the sleeve. Each hangs on a spring from its own place and is restless. A passing
 * arm darkens whichever dots it covers, carries them along for a moment, and they hop back.
 */
export const moveDotsShader = (story: Story | undefined): string => {
  const [cupLeft, cupTop, cupWidth, cupHeight] = story?.cup.rect ?? [...NOWHERE, 1, 1];
  const [endLeft, endTop, endWidth, endHeight] = story?.ending.rect ?? [...NOWHERE, 1, 1];
  return `${HEADER}${DOT_INPUTS}
uniform sampler2D uArmMap; // cover, tone, speed across, speed down
uniform sampler2D uPicture;
uniform sampler2D uCup;
uniform sampler2D uEnding;
uniform vec3 uHead;
uniform vec3 uHeadBefore;
uniform float uDelta;
uniform float uTime;
uniform float uLife;
uniform float uCarry;
uniform float uMouth;
uniform float uEaten;
uniform float uSad;
uniform int uLayer;
out vec4 vMotion;
out vec2 vState;
${headOf(story)}
vec4 armAt(vec2 photo) { return texture(uArmMap, photo / PHOTO); }
vec2 armSpeed(vec4 arm) { return (arm.ba - 128.0 / 255.0) * 1200.0; }
vec2 swirl(vec2 at, float time) {
  return vec2(
    sin(at.y * 0.061 + time * 2.3) + sin(at.y * 0.027 - at.x * 0.043 + time * 1.7),
    sin(at.x * 0.057 - time * 2.1) + sin(at.x * 0.031 + at.y * 0.047 - time * 1.3)
  );
}
// The six stages of the cup lie in the first six squares of a four by two sheet, and where they apply in the seventh.
float cupStage(float stage, vec2 at) {
  return texture(uCup, (vec2(mod(stage, 4.0), floor(stage / 4.0)) + at) / vec2(4.0, 2.0)).r;
}
void main() {
  float id = dotId();
  vec2 home = aPlace / 4.0;
  vec2 off = aMotion.xy;
  vec2 speed = aMotion.zw;
  vec2 at = home + off;
  float mood = chance(id + 0.33);
  vec4 arm = armAt(at);
  float covered = smoothstep(0.3, 0.7, arm.r);
  vec2 armGoes = armSpeed(arm);
  vec2 headGoes = uLayer == 0 ? (nodBy(at, uHead) - nodBy(at, uHeadBefore)) / max(uDelta, 0.001) : vec2(0.0);

  // It looks around for something about to arrive.
  vec2 towards = vec2(0.0);
  vec2 arriving = vec2(0.0);
  float near = 0.0;
  for (int i = 0; i < 6; i++) {
    float angle = float(i) * TURN / 6.0 + mood;
    vec2 look = vec2(cos(angle), sin(angle));
    vec4 seen = armAt(at + look * (10.0 + 14.0 * chance(id + 0.19)));
    towards += look * seen.r;
    arriving += seen.r * armSpeed(seen);
    near += seen.r;
  }
  arriving /= max(near, 0.5);
  near /= 6.0;
  float coming = max(0.0, -dot(normalize(towards + 1e-4), arriving)) * step(0.05, near) * (1.0 - covered);
  float around = length(mix(arriving, armGoes, covered)) + length(headGoes) * 0.6;
  float stirred = max(aState.y * exp(-uDelta * (1.6 + 2.0 * mood)), min(1.4, around / 260.0) * max(covered, near * 1.2));
  if (uLayer == 0) stirred = max(stirred, min(0.28, length(headGoes) / 160.0));

  // It rides along for a while, loses its hold, and hops back.
  float hold = smoothstep(-0.35, 0.25, sin(uTime * (2.2 + 3.0 * chance(id + 0.53)) + TURN * chance(id + 0.07)));
  hold *= 0.55 + 0.9 * mood;
  float spring = mix(38.0, 120.0, chance(id + 0.91)) * mix(5.0, 1.0, covered);
  float drag = 2.0 * mix(0.42, 0.7, mood) * sqrt(spring);
  float lies = aTurn > 0.5 ? (aTurn - 0.5) / 8.0 * TURN * 0.5 : chance(id + 0.13) * TURN;
  vec2 resting = uLife * (
    vec2(cos(lies), sin(lies)) * sin(uTime * (0.7 + 1.1 * chance(id + 0.67)) + TURN * chance(id + 0.03)) * 0.8 +
    swirl(home * 0.45, uTime * 0.42) * 0.28
  );
  float beat = floor(uTime * 7.0);
  vec2 fidget = swirl(home, uTime * 1.6) +
    1.4 * vec2(chance(id + beat * 0.013) - 0.5, chance(id + 0.5 + beat * 0.017) - 0.5);
  vec2 force = -spring * (off - resting) - drag * speed + uCarry * (
    covered * hold * 15.0 * (armGoes - speed) +
    (1.0 - covered) * hold * 7.0 * headGoes +
    normalize(-towards + 1e-4) * coming * 5.5 * (0.4 + mood) +
    min(stirred, 1.0) * fidget * 620.0 * uLife
  );
  speed += force * uDelta;
  speed *= min(1.0, 520.0 / max(length(speed), 1.0));
  off += speed * uDelta;
  at = home + off;

  // It takes the tone of whatever it is over now.
  float tone = 0.0;
  if (uLayer == 0) {
    vec2 nod = nodBy(at, uHead);
    vec4 under = texture(uPicture, (at - nod) / PHOTO);
    float own = mix(aTones.x, aTones.y, uMouth);
    float seen = mix(under.r, under.g, uMouth) * smoothstep(0.2, 0.6, under.b);
    tone = mix(own, seen, clamp((length(nod) + length(off - resting)) * 0.45 - 0.15, 0.0, 1.0));

    vec2 face = (at - ${vec2([endLeft, endTop])}) / ${vec2([endWidth, endHeight])};
    if (uSad > 0.0 && face == clamp(face, 0.0, 1.0)) {
      // The left half is the sad face and the right half says where it applies.
      vec2 left = vec2(clamp(face.x * 0.5, 0.001, 0.499), face.y);
      tone = mix(tone, texture(uEnding, left).r, uSad * texture(uEnding, left + vec2(0.5, 0.0)).r);
    }
    vec2 cup = (at - ${vec2([cupLeft, cupTop])}) / ${vec2([cupWidth, cupHeight])};
    if (cup == clamp(cup, 0.0, 1.0)) {
      cup = clamp(cup, 0.004, 0.996);
      float applies = smoothstep(0.3, 0.7, cupStage(6.0, cup));
      if (applies > 0.0) {
        float eaten = clamp(uEaten, 0.0, 5.0);
        float stage = min(4.0, floor(eaten));
        float turned = clamp((eaten - stage) * 1.6 - 0.6 * chance(id + 0.27), 0.0, 1.0);
        float before = cupStage(stage, cup);
        float after = cupStage(stage + 1.0, cup);
        tone = mix(tone, mix(before, after, turned), applies);
        stirred = max(stirred, applies * 0.7 * sin(TURN * 0.5 * turned) * abs(before - after) * 2.0);
      }
    }
  }
  arm = armAt(at);
  tone = mix(tone, arm.g / max(arm.r, 0.3), smoothstep(0.35, 0.65, arm.r));
  // Each takes its own time to swell or shrink.
  float quick = 1.0 - exp(-uDelta * mix(38.0, 130.0, chance(id + 0.45)));
  vState = vec2(aState.x < -0.5 ? tone : mix(aState.x, tone, quick), stirred);
  vMotion = vec4(off, speed);
  gl_Position = vec4(0.0);
}
`;
};

/** Moving the dots draws nothing. */
export const NOTHING_SHADER = `#version 300 es
precision highp float;
out vec4 outColour;
void main() { outColour = vec4(0.0); }
`;

/** The page fades the drawing out at its edges. Away from its place on the page, the drawing does that itself. */
export const EDGE_FADE = `
float edgeFade(vec2 at) {
  float side = min(at.x, 1.0 - at.x);
  float top = min(smoothstep(0.0, 0.04, at.y), 1.0 - smoothstep(0.82, 1.0, at.y));
  return top * smoothstep(0.0, 0.045, side);
}
`;

/** As the crossing begins or ends, each dot goes over from one way of drawing to the other in its own time. */
const TAKES_OVER = `
float takenOver(float id, float drawnAtHome) { return step(drawnAtHome, chance(id + 0.93)); }
`;

/** Draws every dot, parted by the pointer or by a ring from a click. */
export const drawDotsShader = (story: Story | undefined): string => `${HEADER}${DOT_INPUTS}
uniform sampler2D uMask; // arm, spoon, body
uniform sampler2D uBrushPlaces;
uniform vec4 uRing; // centre, age, strength
uniform vec2 uCanvas;
uniform float uTime;
uniform float uLife;
uniform float uSpoonGone;
uniform float uDrawnAtHome;
uniform bool uFadeEdges;
uniform float uLayerScale;
uniform int uLayer;
flat out vec2 vRadii;
flat out vec2 vLies;
flat out float vAcross;
flat out vec4 vInk;
${placement(story)}${SIZE}${UNPACK}${EDGE_FADE}${TAKES_OVER}
vec2 parted(ivec2 cell) {
  return unpackPlace(texelFetch(uBrushPlaces, clamp(cell, ivec2(0), ivec2(${FIELD_WIDTH - 1}, ${FIELD_HEIGHT - 1})), 0));
}
void main() {
  float id = dotId();
  bool wanders = uLayer < 2;
  float homeTone = max(aTones.x, 0.04);
  float tone = wanders ? aState.x : homeTone;
  float stirred = wanders ? min(aState.y, 1.0) : 0.0;
  vec2 at = wanders ? aPlace / 4.0 + aMotion.xy : placeNow(aPlace / 4.0, uLayer);
  vec4 mask = texture(uMask, at / PHOTO);
  float hidden =
    wanders ? mask.g * (1.0 - mask.r) :
    uLayer == 2 ? max(mask.r, insideCup(at)) :
    insideCup(at);

  float spread = sqrt(-2.0 * log(1.0 - chance(id) * 0.999)) * cos(TURN * chance(id + 0.37));
  float inkiness = mix(${LOOK.sizes[0]}, ${LOOK.sizes[1]}, pow(homeTone, ${LOOK.rise}));
  float radius = uLayerScale * dotSize(homeTone) * swell(tone, homeTone);
  radius *= 1.0 + (0.10 + 0.45 * smoothstep(0.45, 0.85, tone)) * stirred;
  radius *= min(1.75, exp((0.25 - 0.19 * mix(inkiness, tone, 0.5)) * spread - 0.03));
  radius *= 1.0 - smoothstep(0.25, 0.7, hidden);
  radius *= 1.0 - takenOver(id, uDrawnAtHome);
  float beat = sin(uTime * (1.1 + 1.7 * chance(id + 0.41)) + TURN * chance(id + 0.77));
  radius *= 1.0 + uLife * (0.07 * beat + 0.25 * stirred * sin(uTime * (9.0 + 7.0 * chance(id + 0.61)) + id));

  bool isLong = aTurn > 0.5;
  float stretch = isLong ? 1.5 + 0.75 * chance(id + 0.71) : 1.0 + 0.3 * chance(id + 0.71);
  float lies = isLong
    ? (aTurn - 0.5 + (chance(id + 0.13) - 0.5) * 1.4) / 8.0 * TURN * 0.5
    : chance(id + 0.13) * TURN;
  float speed = wanders ? length(aMotion.zw) : 0.0;
  if (speed > 25.0) {
    // In a hurry, it stretches out the way it is going.
    float turn = mod(atan(aMotion.w, aMotion.z) - lies + TURN * 0.25, TURN * 0.5) - TURN * 0.25;
    float hurry = smoothstep(25.0, 160.0, speed);
    lies += turn * hurry;
    stretch = mix(stretch, 1.35 + 0.5 * chance(id + 0.71), hurry);
  }
  if (!wanders && uSpoonGone > 0.0) {
    float gone = clamp(uSpoonGone * 1.7 - 0.7 * chance(id + 0.31), 0.0, 1.0);
    float angle = chance(id + 0.17) * TURN;
    at += gone * gone * (30.0 + 150.0 * chance(id + 0.83)) * vec2(cos(angle), sin(angle) * 0.7 - 0.55);
    at.y += gone * gone * gone * 60.0;
    radius *= 1.0 - gone;
  }

  vec2 stage = toStage(at);
  // Each answers to a spring near it, not exactly the one under it, so neighbours part unevenly.
  vec2 cell = stage / ${vec2(FIELD_PITCH)} + (vec2(chance(id + 0.21), chance(id + 0.83)) - 0.5) * 1.6;
  vec2 moved = parted(ivec2(cell)) * (0.72 + 0.56 * chance(id + 0.57));
  vec2 fromRing = stage - uRing.xy;
  float ringDistance = length(fromRing) + 0.01;
  float front = (ringDistance - uRing.z * 620.0) / 42.0;
  moved += fromRing / ringDistance * uRing.w * exp(-front * front) * (0.55 + 0.9 * chance(id + 0.29));
  stage += moved;
  float away = length(moved);
  lies += min(1.2, away * 0.05) * (chance(id + 0.91) - 0.5) * 2.0;
  radius *= 1.0 + 0.10 * smoothstep(4.0, 30.0, away);

  float pixels = radius * uCanvas.x / 1440.0 * ${PHOTO_ZOOM};
  float longest = max(pixels * sqrt(stretch), 0.5);
  float shortest = pixels / sqrt(stretch);
  vec3 ink = mix(${rgb(LOOK.light)}, ${rgb(LOOK.dark)}, pow(clamp(tone, 0.0, 1.0), 1.6));
  ink += vec3(7.0, 3.0, 0.0) / 255.0 * (chance(id + 0.47) - 0.5);
  // One too small to fill a pixel is drawn fainter, not dropped.
  vInk = vec4(ink, ${LOOK.opacity} * min(1.0, shortest * 2.0));
  if (uFadeEdges) vInk.a *= edgeFade(stage / vec2(1440.0, 800.0));
  vRadii = vec2(longest, max(shortest, 0.5));
  vLies = vec2(cos(lies), sin(lies));
  vAcross = 2.0 * longest + 2.0;
  gl_PointSize = vAcross;
  vec2 clip = stage / vec2(1440.0, 800.0) * 2.0 - 1.0;
  gl_Position = radius < 0.05 ? vec4(9.0) : vec4(clip.x, -clip.y, 0.0, 1.0);
}
`;

export const DOT_SHADER = `#version 300 es
precision highp float;
flat in vec2 vRadii;
flat in vec2 vLies;
flat in float vAcross;
flat in vec4 vInk;
out vec4 outColour;
void main() {
  vec2 off = (gl_PointCoord - 0.5) * vAcross;
  vec2 along = vec2(dot(vLies, off), vLies.x * off.y - vLies.y * off.x);
  float inside = (1.0 - length(along / vRadii)) * min(vRadii.x, vRadii.y);
  float alpha = clamp(inside + 0.5, 0.0, 1.0) * vInk.a;
  outColour = vec4(vInk.rgb * alpha, alpha);
}
`;

/** The paint comes away in little squares this wide, in stage pixels, and each becomes one dot. */
export const PAINT_CELL = 3;

/** They lift off in a wave, each in its own time. */
const LIFTS_AT = `
uniform vec3 uStage; // left, top, scale
uniform vec2 uWindow;
uniform float uProgress;
float liftsAt(float id, vec2 from) {
  return 0.62 * (0.30 * chance(id + 0.2) + 0.22 * clamp(1.0 - from.y / uWindow.y, 0.0, 1.0));
}
`;

/** How much of the figure is at a place on the stage, or within reach of it. */
export const FIGURE: string = `
uniform sampler2D uMask;
float figure(vec2 stage) {
  vec2 at = ((stage - vec2(${MEDIA_TO_STAGE_X}.0, 0.0)) / vec2(1200.0, 800.0) - 0.5) / ${PHOTO_ZOOM} + 0.5;
  at.x -= ${PHOTO_SHIFT};
  if (at.x < 0.0 || at.x > 1.0) return 0.0;
  return texture(uMask, clamp(at, 0.001, 0.999)).b;
}
float within(vec2 stage, float reach) {
  float most = figure(stage);
  for (int i = 0; i < 12; i++) {
    float angle = 6.28318 * float(i) / 12.0;
    most = max(most, figure(stage + reach * vec2(cos(angle), sin(angle))));
  }
  return most;
}
`;

/** Which square of a block a place on the stage is in, and whether its paint is still there. */
export const PAINT_STAYS: string = `${LIFTS_AT}
float squareId(vec2 square) { return mod(square.x * 61.0 + square.y * 1277.0, 8191.0); }
float stays(vec2 off, vec2 origin) {
  vec2 square = floor(off / ${PAINT_CELL}.0);
  vec2 middle = origin + (square + 0.5) * ${PAINT_CELL}.0;
  return uProgress <= 0.0 ? 1.0 : step(uProgress, liftsAt(squareId(square), uStage.xy + middle * uStage.z));
}
`;

/** The way across: each dot curls round and flutters. */
const FLIGHT = `
uniform vec4 uShelfRect;
uniform float uTime;
vec2 fly(float id, vec2 from, vec2 to, float gone) {
  float air = sin(TURN * 0.5 * gone);
  vec2 way = to - from;
  float far = length(way);
  vec2 side = vec2(-way.y, way.x) / max(far, 1.0);
  float angle = chance(id + 0.7) * TURN + uTime * 2.0;
  vec2 at = mix(from, to, gone);
  at += side * air * far * (0.20 * sin(from.x * 0.006 + from.y * 0.004) + 0.16 * (chance(id + 0.4) - 0.5));
  at += air * 26.0 * vec2(cos(angle), sin(angle));
  at += air * 34.0 * vec2(sin(from.y * 0.013 + uTime * 2.4 + chance(id) * 1.2), cos(from.x * 0.011 + uTime * 2.1));
  return at;
}
float goneBy(float liftsAt) {
  float gone = clamp((uProgress - liftsAt) / 0.67, 0.0, 1.0);
  return gone * gone * gone * (gone * (gone * 6.0 - 15.0) + 10.0);
}
vec4 inWindow(vec2 at, float radius) {
  vec2 clip = at / uWindow * 2.0 - 1.0;
  return radius < 0.04 || at.y > uWindow.y + 20.0 ? vec4(9.0) : vec4(clip.x, -clip.y, 0.0, 1.0);
}
`;

/** Draws the crowd part of the way from the portrait to the books, over the whole window. */
export const CROSS_SHADER: string = `${HEADER}${DOT_INPUTS}
layout(location = ${DOT.landing}) in vec2 aLanding;
uniform sampler2D uShelf;
uniform float uPixelRatio;
uniform float uLandedSize;
uniform float uFade;
uniform float uDrawnAtHome;
flat out vec4 vInk;
flat out float vAcross;
${SIZE}${EDGE_FADE}${TAKES_OVER}${LIFTS_AT}${FLIGHT}
void main() {
  float id = dotId();
  vec2 stage = toStage(aPlace / 4.0 + aMotion.xy);
  vec2 from = uStage.xy + stage * uStage.z;
  vec2 to = uShelfRect.xy + aLanding * uShelfRect.zw;
  float gone = goneBy(liftsAt(id, from));
  float air = sin(TURN * 0.5 * gone);

  float tone = clamp(aState.x, 0.0, 1.0);
  float homeTone = max(aTones.x, 0.04);
  float bodySize = dotSize(homeTone) * swell(tone, homeTone) * uStage.z * ${PHOTO_ZOOM};
  float landedSize = uLandedSize * (0.85 + 0.4 * chance(id + 0.6));
  float radius = mix(bodySize, landedSize, smoothstep(0.15, 0.85, gone)) * (1.0 + 0.25 * air) * uPixelRatio;
  radius *= takenOver(id, uDrawnAtHome);
  vec3 ink = mix(${rgb(LOOK.light)}, ${rgb(LOOK.dark)}, pow(tone, 1.25));
  float opacity = mix(${LOOK.opacity} * edgeFade(stage / vec2(1440.0, 800.0)), 1.0, gone) * min(1.0, radius * 2.0);
  vInk = vec4(mix(ink, texture(uShelf, aLanding).rgb, smoothstep(0.3, 0.8, gone)), opacity * uFade);
  vAcross = 2.0 * max(radius, 0.5) + 1.0;
  gl_PointSize = vAcross;
  gl_Position = inWindow(fly(id, from, to, gone), radius);
}
`;

/**
 * Draws one block of paint as dots, one for each square that has come away. Paint that lay hidden behind the
 * figure shows itself on the way, so that every dot has a book to colour.
 */
export const PAINT_DOTS_SHADER: string = `${HEADER}
layout(location = ${DOT.landing}) in vec2 aLanding;
uniform sampler2D uShelf;
uniform sampler2D uPaint;
uniform vec4 uRect;
uniform int uColumns;
uniform int uFirst;
uniform bool uBehind;
uniform float uPixelRatio;
uniform float uLandedSize;
uniform float uFade;
flat out vec4 vInk;
flat out float vAcross;
${PAINT_STAYS}${FIGURE}${EDGE_FADE}${FLIGHT}
void main() {
  int index = gl_VertexID - uFirst;
  vec2 square = vec2(index % uColumns, index / uColumns);
  vec2 off = (square + 0.5) * ${PAINT_CELL}.0;
  vec2 stage = uRect.xy + off;
  float id = squareId(square);
  vec2 from = uStage.xy + stage * uStage.z;
  float lifts = liftsAt(id, from);
  float gone = goneBy(lifts);
  vec2 spot = off / uRect.zw;
  vec4 paint = textureLod(uPaint, spot, 0.0);
  // Where the paint runs out it has no colour to give, so a dot from there takes the nearest that does.
  vec3 body = textureLod(uPaint, vec2(clamp(spot.x, 0.15, 0.8), 0.5), 0.0).rgb;
  paint.rgb = mix(body, paint.rgb, smoothstep(0.05, 0.3, paint.a));
  if (uBehind) paint.a *= (1.0 - smoothstep(0.1, 0.7, within(stage, 11.0))) * edgeFade(stage / vec2(1440.0, 800.0));
  float atHome = 0.7 * ${PAINT_CELL}.0 * uStage.z;
  float landed = uLandedSize * (0.85 + 0.4 * chance(id + 0.6));
  float radius = mix(atHome, landed, smoothstep(0.15, 0.85, gone)) * (1.0 + 0.25 * sin(TURN * 0.5 * gone)) * uPixelRatio;
  if (uProgress <= lifts) radius = 0.0;
  float opacity = mix(paint.a, 1.0, smoothstep(0.0, 0.4, gone)) * min(1.0, radius * 2.0);
  vInk = vec4(mix(paint.rgb, texture(uShelf, aLanding).rgb, smoothstep(0.45, 0.9, gone)), opacity * uFade);
  vAcross = 2.0 * max(radius, 0.5) + 1.0;
  gl_PointSize = vAcross;
  gl_Position = inWindow(fly(id, from, uShelfRect.xy + aLanding * uShelfRect.zw, gone), radius);
}
`;

export const CROSSING_DOT_SHADER = `#version 300 es
precision highp float;
flat in vec4 vInk;
flat in float vAcross;
out vec4 outColour;
void main() {
  float alpha = clamp((0.5 - length(gl_PointCoord - 0.5)) * vAcross + 0.2, 0.0, 1.0) * vInk.a;
  outColour = vec4(vInk.rgb * alpha, alpha);
}
`;
