import { MAX_BRUSH_SEGMENTS } from "@bradenm/portrait-dots/brush-path";

/** A sheet of springs over the stage, which the pointer pushes about and the dots follow. */
export const FIELD_WIDTH = 400;
export const FIELD_HEIGHT = 207;
/** Stage pixels from one spring to the next. */
export const FIELD_PITCH = [3.6, 3.87] as const;

/** Places and speeds are kept in ordinary colour textures, two bytes to a number, as every device can draw to those. */
const RANGES = `
const float PLACE_RANGE = 96.0;
const float SPEED_RANGE = 900.0;
float unpack(vec2 bytes, float range) {
  return ((bytes.x * 65280.0 + bytes.y * 255.0) / 65534.0 - 0.5) * 2.0 * range;
}
`;

export const UNPACK: string = `${RANGES}
vec2 unpackPlace(vec4 texel) { return vec2(unpack(texel.rg, PLACE_RANGE), unpack(texel.ba, PLACE_RANGE)); }
`;

export const BRUSH_SHADER: string = `#version 300 es
precision highp float;
uniform sampler2D uPlaces;
uniform sampler2D uSpeeds;
uniform float uStep;
uniform float uFrame;
uniform int uCount;
uniform vec4 uSegments[${MAX_BRUSH_SEGMENTS}];
uniform float uWeights[${MAX_BRUSH_SEGMENTS}];
uniform float uRadius;
layout(location = 0) out vec4 outPlace;
layout(location = 1) out vec4 outSpeed;
${UNPACK}
const float STIFFNESS = 225.0;
const float DAMPING = 25.5;

vec2 pack(float value, float range) {
  float scaled = round(clamp(value / (2.0 * range) + 0.5, 0.0, 1.0) * 65534.0);
  float high = floor(scaled / 256.0);
  return vec2(high, scaled - high * 256.0) / 255.0;
}

float chance(vec2 at) {
  vec3 mixed = fract(vec3(at.xyx) * 0.1031);
  mixed += dot(mixed, mixed.yzx + 33.33);
  return fract((mixed.x + mixed.y) * mixed.z);
}

float touches(vec2 at, vec4 segment, out vec2 outward, out float depth) {
  vec2 travel = segment.zw - segment.xy;
  float squared = dot(travel, travel);
  vec2 along = squared > 0.01 ? travel / sqrt(squared) : normalize(vec2(1.0, 0.35));
  vec2 across = vec2(-along.y, along.x);
  float share = clamp(dot(at - segment.xy, travel) / max(squared, 0.0001), 0.0, 1.0);
  vec2 off = at - (segment.xy + travel * share);
  float distance = length(off);
  outward = distance > 0.001 ? off / distance : across * (chance(at) > 0.5 ? 1.0 : -1.0);
  float edge = mix(0.88, 1.06, chance(floor(at / 9.0)));
  depth = max(0.0, uRadius - length(vec2(dot(off, along) / 0.72, dot(off, across))) / edge);
  return smoothstep(0.0, 1.0, depth / max(uRadius, 0.001));
}

void main() {
  ivec2 cell = ivec2(gl_FragCoord.xy);
  vec4 speedTexel = texelFetch(uSpeeds, cell, 0);
  vec2 moved = unpackPlace(texelFetch(uPlaces, cell, 0));
  vec2 speed = vec2(unpack(speedTexel.rg, SPEED_RANGE), unpack(speedTexel.ba, SPEED_RANGE));
  speed += (-STIFFNESS * moved - DAMPING * speed) * uStep;
  moved += speed * uStep;

  vec2 at = (vec2(cell) + 0.5) * vec2(${FIELD_PITCH.join()}) + moved;
  float contact = 0.0;
  float depth = 0.0;
  vec2 direction = vec2(0.0);
  vec2 sweep = vec2(0.0);
  for (int i = 0; i < ${MAX_BRUSH_SEGMENTS}; i++) {
    if (i >= uCount) break;
    vec2 outward;
    float nextDepth;
    float next = touches(at, uSegments[i], outward, nextDepth);
    if (next > 0.0 && next >= contact) {
      contact = next;
      depth = nextDepth;
      direction = outward;
      sweep = (uSegments[i].zw - uSegments[i].xy) / (max(uFrame, 0.004) * max(uWeights[i], 0.000001));
    }
  }
  if (contact > 0.0) {
    vec2 shove = direction * depth * contact * (1.0 - exp(-75.0 * uStep));
    moved += shove;
    vec2 drag = sweep * min(1.0, 1600.0 / max(length(sweep), 0.001));
    speed += shove * 18.0 + drag * contact * (1.0 - exp(-7.0 * uStep));
  }

  speed *= min(1.0, 600.0 / max(length(speed), 0.001));
  moved = clamp(moved, vec2(-PLACE_RANGE), vec2(PLACE_RANGE));
  if (dot(moved, moved) < 0.0004 && dot(speed, speed) < 0.25) {
    moved = vec2(0.0);
    speed = vec2(0.0);
  }
  outPlace = vec4(pack(moved.x, PLACE_RANGE), pack(moved.y, PLACE_RANGE));
  outSpeed = vec4(pack(speed.x, SPEED_RANGE), pack(speed.y, SPEED_RANGE));
}
`;
