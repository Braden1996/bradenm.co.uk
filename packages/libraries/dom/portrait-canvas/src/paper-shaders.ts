import { MEDIA_TO_STAGE_X } from "@bradenm/portrait-dots/collage";
import type { Story } from "@bradenm/portrait-dots/story";

import { EDGE_FADE, insideCup, placement } from "./crowd-shaders";
import { PHOTO_SHIFT, PHOTO_ZOOM } from "./look";

/** One triangle that covers whatever is being drawn to. */
export const COVER_SHADER = `#version 300 es
layout(location = 0) in vec2 aCorner;
out vec2 vAt;
void main() {
  vAt = aCorner * 0.5 + 0.5;
  gl_Position = vec4(aCorner, 0.0, 1.0);
}
`;

/** Lays the arm down as something passing underneath: where it is, how dark, and which way it is going. */
export const layArmShader = (story: Story | undefined): string => `#version 300 es
precision highp float;
layout(location = 0) in vec2 aPhoto;
uniform vec2 uArmBefore[12];
uniform float uPerSecond;
out vec2 vPhoto;
out vec2 vSpeed;
${placement(story)}
void main() {
  vPhoto = aPhoto;
  vec2 now = bend(aPhoto, uArm);
  vSpeed = (now - bend(aPhoto, uArmBefore)) * uPerSecond;
  gl_Position = vec4(now / vec2(1200.0, 800.0) * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const armShader = (story: Story | undefined): string => {
  const [left, top, width, height] = story?.arm.rect ?? [0, 0, 1, 1];
  return `#version 300 es
precision highp float;
uniform sampler2D uShapes;
uniform sampler2D uArmPictures; // eight, two across and four down
uniform vec3 uPictures; // from, to, how far
in vec2 vPhoto;
in vec2 vSpeed;
out vec4 outColour;
float toneIn(float picture) {
  vec2 at = clamp((vPhoto - vec2(${left}, ${top})) / vec2(${width}, ${height}), 0.004, 0.996);
  return texture(uArmPictures, (vec2(mod(picture, 2.0), floor(picture / 2.0)) + at) / vec2(2.0, 4.0)).r;
}
void main() {
  float cover = smoothstep(0.3, 0.7, texture(uShapes, vPhoto / vec2(1200.0, 800.0)).r);
  if (cover < 0.02) discard;
  float tone = mix(toneIn(uPictures.x), toneIn(uPictures.y), uPictures.z);
  outColour = vec4(cover, tone * cover, clamp(vSpeed / 1200.0 + 128.0 / 255.0, 0.0, 1.0));
}
`;
};

/** Cuts the outline of everything as it stands: arm in red, spoon and scoop in green, all of it in blue. */
export const cutMaskShader = (story: Story | undefined): string => `#version 300 es
precision highp float;
layout(location = 0) in vec2 aPhoto;
uniform int uLayer;
out vec2 vPhoto;
flat out int vLayer;
out vec2 vNow;
${placement(story)}
void main() {
  vPhoto = aPhoto;
  vLayer = uLayer;
  vNow = placeNow(aPhoto, uLayer);
  gl_Position = vec4(vNow / vec2(1200.0, 800.0) * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const maskShader = (story: Story | undefined): string => `#version 300 es
precision highp float;
uniform sampler2D uShapes; // arm, spoon, body, scoop
uniform float uPresence;
in vec2 vPhoto;
flat in int vLayer;
in vec2 vNow;
out vec4 outColour;
${insideCup(story)}
void main() {
  vec4 shapes = texture(uShapes, vPhoto / vec2(1200.0, 800.0));
  float shape = vLayer == 0 ? shapes.b : vLayer == 1 ? shapes.r : vLayer == 2 ? shapes.g : shapes.a;
  float cover = smoothstep(0.3, 0.7, shape) * uPresence;
  if (vLayer > 1) cover *= 1.0 - insideCup(vNow);
  outColour = vec4(vLayer == 1 ? cover : 0.0, vLayer > 1 ? cover : 0.0, cover, 0.0);
}
`;

/**
 * The painted blocks, cut back from the figure so that paper shows all round it, whatever its pose, and
 * darkened a little where the figure would shade them. Any paint the pointer has smeared lies underneath.
 */
export const PAINT_SHADER: string = `#version 300 es
precision highp float;
uniform sampler2D uMask;
uniform sampler2D uGreen;
uniform sampler2D uBlue;
uniform sampler2D uSmear;
uniform vec4 uGreenRect;
uniform vec4 uBlueRect;
uniform float uFade;
uniform bool uFadeEdges;
in vec2 vAt;
out vec4 outColour;
${EDGE_FADE}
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
bool inside(vec2 at) { return at == clamp(at, 0.0, 1.0); }
void main() {
  vec2 at = vec2(vAt.x, 1.0 - vAt.y);
  vec2 stage = at * vec2(1440.0, 800.0);
  vec4 colour = vec4(0.0);
  vec2 green = (stage - uGreenRect.xy) / uGreenRect.zw;
  vec2 blue = (stage - uBlueRect.xy) / uBlueRect.zw;
  if (inside(green) || inside(blue)) {
    float bare = smoothstep(0.1, 0.7, max(within(stage, 11.0), within(stage, 6.0)));
    float shade = (within(stage, 15.0) + within(stage, 19.0) + within(stage, 24.0)) / 3.0 * 0.16;
    vec4 paint = inside(green) ? texture(uGreen, green) : texture(uBlue, blue);
    float alpha = paint.a * (1.0 - bare);
    colour = vec4(paint.rgb * (1.0 - shade) * alpha, alpha);
  }
  vec4 smear = texture(uSmear, at);
  smear.rgb *= smear.a;
  colour += smear * (1.0 - colour.a);
  outColour = colour * uFade * (uFadeEdges ? edgeFade(at) : 1.0);
}
`;
