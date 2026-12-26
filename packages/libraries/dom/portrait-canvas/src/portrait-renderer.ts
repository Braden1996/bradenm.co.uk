import { MAX_BRUSH_SEGMENTS, type BrushSegment } from "@bradenm/portrait-dots/brush-path";
import { MEDIA_TO_STAGE_X } from "@bradenm/portrait-dots/collage";
import { HALF_HEIGHT, HALF_WIDTH, HEIGHT, WIDTH, type Rect } from "@bradenm/portrait-dots/frame";
import { DOT_BYTES, type GrownDots } from "@bradenm/portrait-dots/grow-dots";
import { poseAt, type CarriedPose, type StoryPose } from "@bradenm/portrait-dots/story-pose";

import { BRUSH_SHADER, FIELD_HEIGHT, FIELD_WIDTH } from "./brush-shader";
import {
  CROSS_SHADER,
  CROSSING_DOT_SHADER,
  DOT,
  DOT_SHADER,
  drawDotsShader,
  moveDotsShader,
  NOTHING_SHADER,
  PAINT_CELL,
  PAINT_DOTS_SHADER,
} from "./crowd-shaders";
import { STAGE_HEIGHT, STAGE_WIDTH } from "./look";
import {
  armShader,
  COVER_SHADER,
  cutMaskShader,
  FOOT_SHADER,
  layArmShader,
  maskShader,
  PAINT_SHADER,
} from "./paper-shaders";
import type { Figure } from "./read-figure";
import { compilePrograms } from "./shader-programs";

/** Everything the drawing is made from. */
export interface PortraitArtwork extends Figure {
  readonly paint: {
    readonly green: PaintedBlock;
    readonly blue: PaintedBlock;
    /** The stroke in front. The page shows it as an image, and only a crossing draws it here. */
    readonly foot?: PaintedBlock;
  };
}

export interface PaintedBlock {
  readonly image: TexImageSource;
  /** In stage pixels. */
  readonly rect: Rect;
}

/** What to draw. */
export interface Scene {
  /** Seconds into the story, which repeats. */
  readonly time: number;
  /** Servings gone from the cup, and how far the spoon has gone with them. */
  readonly eaten: number;
  readonly spoonGone: number;
  readonly sad: number;
  /** How restless the dots are, and how far a passing arm carries them. */
  readonly life: number;
  readonly carry: number;
  /** A ring that runs out from a click: where it began, its age in seconds and how hard it pushes. */
  readonly ring: { readonly x: number; readonly y: number; readonly age: number; readonly push: number };
}

/** Where things are in the window, in CSS pixels, while the crowd crosses it. */
export interface CrossingLayout {
  readonly stage: { readonly left: number; readonly top: number; readonly scale: number };
  readonly shelf: Rect;
  readonly window: { readonly width: number; readonly height: number };
  readonly pixelRatio: number;
  readonly landedSize: number;
}

export interface Crossing {
  /** From 0 at the portrait to 1 at the books. */
  readonly progress: number;
  readonly seconds: number;
  readonly fade: number;
  /** The share of the dots still drawn exactly as `draw` left them, arm and spoon and all. */
  readonly drawnAtHome: number;
}

export interface PortraitRenderer {
  /** Pushes the sheet of springs along the pointer's path, or lets it settle when there is none. */
  brush: (delta: number, segments: readonly BrushSegment[], radius: number) => void;
  brushSettled: () => boolean;
  /** Paint the pointer has dragged off the blocks, or nothing to clean it away. */
  smear: (image: TexImageSource | undefined) => void;
  /** Puts every dot straight back in its place. */
  settle: () => void;
  draw: (scene: Scene, delta: number) => void;
  /** How many dots will cross, the paint's included, and how far across the drawing each starts, from 0 to 1. */
  readonly crossers: number;
  startOf: (dot: number) => number;
  /** Tells every dot what it lands on: a picture of the shelf, and a place in it for each. */
  land: (shelf: TexImageSource, places: Uint16Array<ArrayBuffer>) => void;
  cross: (crossing: Crossing, layout: CrossingLayout) => void;
  destroy: () => void;
}

/** Texture units. Each picture keeps its own for good. */
const UNIT = {
  mask: 0,
  shapes: 1,
  green: 2,
  blue: 3,
  smear: 4,
  brushPlaces: 5,
  brushSpeeds: 6,
  picture: 7,
  armPictures: 8,
  armMap: 9,
  cup: 10,
  ending: 11,
  shelf: 12,
  foot: 13,
} as const;

const LAYER = { body: 0, sleeve: 1, spoon: 2, scoop: 3 } as const;
const LAYER_SCALE = [1, 1, 0.8, 0.9] as const;

/** By this much of the way across, no paint is left where it was. */
const PAINT_ALL_GONE = 0.35;

const MASK_WIDTH = 900;
const MASK_HEIGHT = 600;
/** Squares of the mesh that the arm is bent on, in photo pixels. */
const MESH = 20;
const MOTION_NUMBERS = 6;
const MOTION_BYTES = MOTION_NUMBERS * 4;
/** Where a pair of bytes says zero. */
const FIELD_REST = [127 / 255, 1, 127 / 255, 1] as const;
/** The springs are stepped at least this often, whatever the screen does. */
const STEPS_PER_SECOND = 120;
/** Every push has died away by now. */
const SETTLE_SECONDS = 2;
const BLANK = new Uint8Array(4);
const AT_REST: StoryPose = {
  arm: new Float32Array(24),
  spoon: { x: 0, y: 0, turn: 0, size: 1 },
  scoop: { x: 0, y: 0, turn: 0, size: 1 },
  head: [0, 0, 0],
  mouthOpen: 0,
  spoonLoaded: 0,
  armPictures: [0, 0, 0],
};

export function getPortraitContext(canvas: HTMLCanvasElement): WebGL2RenderingContext | null {
  return canvas.getContext("webgl2", {
    alpha: true,
    antialias: false,
    depth: false,
    powerPreference: "low-power",
    premultipliedAlpha: true,
    stencil: false,
  });
}

/** A program, with its uniforms looked up once. */
function wrapProgram(gl: WebGL2RenderingContext, handle: WebGLProgram) {
  const found = new Map<string, WebGLUniformLocation | null>();
  const uniform = (name: string) => {
    const known = found.get(name);
    if (known !== undefined) return known;
    const location = gl.getUniformLocation(handle, name);
    found.set(name, location);
    return location;
  };
  return { handle, uniform };
}
type Program = ReturnType<typeof wrapProgram>;

/** Textures and the surfaces drawn to, all made the same way. */
function textureTools(gl: WebGL2RenderingContext) {
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  const texture = (unit: number, filter: number = gl.LINEAR) => {
    const made = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, made);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return made;
  };
  const fill = (width: number, height: number, pixels: Uint8Array | null) => {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  };
  const upload = (image: TexImageSource) => {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
  };
  const surface = (textures: readonly WebGLTexture[]) => {
    const made = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, made);
    for (const [index, target] of textures.entries()) {
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + index, gl.TEXTURE_2D, target, 0);
    }
    gl.drawBuffers(textures.map((_, index) => gl.COLOR_ATTACHMENT0 + index));
    return made;
  };
  return { texture, fill, upload, surface };
}
type TextureTools = ReturnType<typeof textureTools>;

/** Geometry that never changes: one triangle over everything, and the mesh that shapes are bent on. */
function geometry(gl: WebGL2RenderingContext) {
  const shape = (points: readonly number[]) => {
    const array = gl.createVertexArray();
    gl.bindVertexArray(array);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(points), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    return () => {
      gl.bindVertexArray(array);
      gl.drawArrays(gl.TRIANGLES, 0, points.length / 2);
    };
  };
  const mesh: number[] = [];
  for (let y = 0; y < HEIGHT; y += MESH) {
    for (let x = 0; x < WIDTH; x += MESH) {
      mesh.push(x, y, x + MESH, y, x, y + MESH, x, y + MESH, x + MESH, y, x + MESH, y + MESH);
    }
  }
  return { cover: shape([-1, -1, 3, -1, -1, 3]), photo: shape(mesh) };
}

/** The dots on the graphics card: what each is, which never changes, and what it is doing, which the card works out. */
function dotBuffers(gl: WebGL2RenderingContext, { counts, dots }: GrownDots, paintDots: number) {
  const wanderers = counts[LAYER.body] + counts[LAYER.sleeve];
  const buffer = (data: ArrayBufferView<ArrayBuffer>, usage: number) => {
    const made = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, made);
    gl.bufferData(gl.ARRAY_BUFFER, data, usage);
    return made;
  };
  const records = buffer(dots, gl.STATIC_DRAW);
  const landings = buffer(new Uint16Array((wanderers + paintDots) * 2), gl.STATIC_DRAW);
  const still = new Float32Array(wanderers * MOTION_NUMBERS);
  // A tone below nothing tells a dot to take the right one at once instead of growing into it.
  for (let dot = 0; dot < wanderers; dot += 1) still[dot * MOTION_NUMBERS + 4] = -1;
  const motions = [buffer(still, gl.DYNAMIC_COPY), buffer(still, gl.DYNAMIC_COPY)] as const;
  const attribute = (location: number, size: number, type: number, normal: boolean, stride: number, at: number) => {
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, size, type, normal, stride, at);
  };
  const arrayFor = (first: number, motion: WebGLBuffer | undefined) => {
    const array = gl.createVertexArray();
    gl.bindVertexArray(array);
    gl.bindBuffer(gl.ARRAY_BUFFER, records);
    attribute(DOT.place, 2, gl.UNSIGNED_SHORT, false, DOT_BYTES, first * DOT_BYTES);
    attribute(DOT.turn, 1, gl.UNSIGNED_BYTE, false, DOT_BYTES, first * DOT_BYTES + 4);
    attribute(DOT.tones, 2, gl.UNSIGNED_BYTE, true, DOT_BYTES, first * DOT_BYTES + 5);
    if (motion) {
      gl.bindBuffer(gl.ARRAY_BUFFER, motion);
      attribute(DOT.motion, 4, gl.FLOAT, false, MOTION_BYTES, first * MOTION_BYTES);
      attribute(DOT.state, 2, gl.FLOAT, false, MOTION_BYTES, first * MOTION_BYTES + 16);
      gl.bindBuffer(gl.ARRAY_BUFFER, landings);
      attribute(DOT.landing, 2, gl.UNSIGNED_SHORT, true, 4, first * 4);
    }
    return array;
  };
  // A dot of paint is told apart by its number alone, so all it reads is where it lands.
  const paintArray = gl.createVertexArray();
  gl.bindVertexArray(paintArray);
  gl.bindBuffer(gl.ARRAY_BUFFER, landings);
  attribute(DOT.landing, 2, gl.UNSIGNED_SHORT, true, 4, wanderers * 4);
  let first = 0;
  const layers = counts.map((count, layer) => {
    const from = first;
    first += count;
    const wanders = layer <= LAYER.sleeve;
    const arrays = [
      arrayFor(from, wanders ? motions[0] : undefined),
      arrayFor(from, wanders ? motions[1] : undefined),
    ] as const;
    return { layer, count, first: from, wanders, arrays };
  });
  return { wanderers, landings, paintArray, motions, still, layers: layers.filter(({ count }) => count > 0) };
}

/** Where each spring is, and how fast it is going. */
function brushSurface({ fill, surface, texture }: TextureTools, filter: number) {
  const make = (unit: number) => {
    const made = texture(unit, filter);
    fill(FIELD_WIDTH, FIELD_HEIGHT, null);
    return made;
  };
  const places = make(UNIT.brushPlaces);
  const speeds = make(UNIT.brushSpeeds);
  return { places, speeds, surface: surface([places, speeds]) };
}

/** The sheet of springs. Two copies take turns: one is read while the other is written. */
function brushField(gl: WebGL2RenderingContext, tools: TextureTools, program: Program, cover: () => void) {
  let current = brushSurface(tools, gl.NEAREST);
  let spare = brushSurface(tools, gl.NEAREST);
  let remaining = 0;
  const lines = new Float32Array(MAX_BRUSH_SEGMENTS * 4);
  const weights = new Float32Array(MAX_BRUSH_SEGMENTS);
  const show = () => {
    gl.activeTexture(gl.TEXTURE0 + UNIT.brushPlaces);
    gl.bindTexture(gl.TEXTURE_2D, current.places);
    gl.activeTexture(gl.TEXTURE0 + UNIT.brushSpeeds);
    gl.bindTexture(gl.TEXTURE_2D, current.speeds);
  };
  const flatten = () => {
    for (const field of [current, spare]) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, field.surface);
      gl.clearBufferfv(gl.COLOR, 0, FIELD_REST);
      gl.clearBufferfv(gl.COLOR, 1, FIELD_REST);
    }
    remaining = 0;
    show();
  };
  flatten();
  const push = (delta: number, segments: readonly BrushSegment[], radius: number) => {
    const count = Math.min(segments.length, MAX_BRUSH_SEGMENTS);
    if (count === 0 && remaining <= 0) return;
    for (const [index, { segment, weight }] of segments.slice(0, count).entries()) {
      lines.set(segment, index * 4);
      weights[index] = weight;
    }
    const steps = Math.ceil(delta * STEPS_PER_SECOND);
    gl.disable(gl.BLEND);
    gl.useProgram(program.handle);
    gl.uniform1i(program.uniform("uPlaces"), UNIT.brushPlaces);
    gl.uniform1i(program.uniform("uSpeeds"), UNIT.brushSpeeds);
    gl.uniform1f(program.uniform("uFrame"), delta);
    gl.uniform1f(program.uniform("uStep"), delta / steps);
    gl.uniform1i(program.uniform("uCount"), count);
    gl.uniform1f(program.uniform("uRadius"), radius);
    gl.uniform4fv(program.uniform("uSegments[0]"), lines);
    gl.uniform1fv(program.uniform("uWeights[0]"), weights);
    gl.viewport(0, 0, FIELD_WIDTH, FIELD_HEIGHT);
    for (let step = 0; step < steps; step += 1) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, spare.surface);
      cover();
      [current, spare] = [spare, current];
      show();
    }
    remaining = count > 0 ? SETTLE_SECONDS : remaining - delta;
    if (remaining <= 0) flatten();
  };
  return { push, flatten, settled: () => remaining <= 0 };
}

/** The squares that each block of paint comes away in, numbered through all the blocks. */
function squaresOf(paint: PortraitArtwork["paint"]) {
  let first = 0;
  const numbered = (rect: Rect, unit: number, behind: boolean) => {
    const columns = Math.ceil(rect[2] / PAINT_CELL);
    // Nothing behind the figure shows past the foot of the drawing.
    const height = behind ? Math.min(rect[3], STAGE_HEIGHT - rect[1]) : rect[3];
    const squares = { rect, unit, behind, columns, first, count: columns * Math.ceil(height / PAINT_CELL) };
    first += squares.count;
    return squares;
  };
  return [
    numbered(paint.green.rect, UNIT.green, true),
    numbered(paint.blue.rect, UNIT.blue, true),
    ...(paint.foot ? [numbered(paint.foot.rect, UNIT.foot, false)] : []),
  ];
}

export async function createPortraitRenderer(
  canvas: HTMLCanvasElement,
  { dots, paint, story }: PortraitArtwork,
  signal?: AbortSignal,
): Promise<PortraitRenderer | undefined> {
  const context = getPortraitContext(canvas);
  if (!context) return undefined;
  const gl = context;
  const plan = story?.plan;
  const compiled = await compilePrograms(
    gl,
    [
      { vertex: moveDotsShader(plan), fragment: NOTHING_SHADER, returns: ["vMotion", "vState"] },
      { vertex: drawDotsShader(plan), fragment: DOT_SHADER },
      { vertex: layArmShader(plan), fragment: armShader(plan) },
      { vertex: cutMaskShader(plan), fragment: maskShader(plan) },
      { vertex: COVER_SHADER, fragment: PAINT_SHADER },
      { vertex: COVER_SHADER, fragment: BRUSH_SHADER },
      { vertex: CROSS_SHADER, fragment: CROSSING_DOT_SHADER },
      { vertex: PAINT_DOTS_SHADER, fragment: CROSSING_DOT_SHADER },
      { vertex: COVER_SHADER, fragment: FOOT_SHADER },
    ],
    signal,
  );
  const [move, drawDots, layArm, cutMask, paintBlocks, brush, cross, paintDots, footStroke] =
    compiled?.map((handle) => wrapProgram(gl, handle)) ?? [];
  if (!move || !drawDots || !layArm || !cutMask || !paintBlocks || !brush) return undefined;
  if (!cross || !paintDots || !footStroke) return undefined;

  const tools = textureTools(gl);
  const { texture, fill, upload, surface } = tools;
  const { cover, photo } = geometry(gl);
  const paintSquares = squaresOf(paint);
  const crowd = dotBuffers(
    gl,
    dots,
    paintSquares.reduce((sum, { count }) => sum + count, 0),
  );
  const feedback = gl.createTransformFeedback();

  const maskSurface = surfaceOf(UNIT.mask, MASK_WIDTH, MASK_HEIGHT);
  const armSurface = surfaceOf(UNIT.armMap, WIDTH, HEIGHT);
  function surfaceOf(unit: number, width: number, height: number) {
    const made = texture(unit);
    fill(width, height, null);
    return surface([made]);
  }
  texture(UNIT.shapes);
  fill(HALF_WIDTH, HALF_HEIGHT, dots.shapes);
  texture(UNIT.picture);
  fill(WIDTH, HEIGHT, dots.picture);
  const pictures = [
    [UNIT.green, paint.green.image],
    [UNIT.blue, paint.blue.image],
    [UNIT.armPictures, story?.arm],
    [UNIT.cup, story?.cup],
    [UNIT.ending, story?.ending],
    [UNIT.smear, undefined],
    [UNIT.shelf, undefined],
    [UNIT.foot, paint.foot?.image],
  ] as const;
  for (const [unit, image] of pictures) {
    texture(unit);
    if (image) upload(image);
    else fill(1, 1, BLANK);
  }
  const field = brushField(gl, tools, brush, cover);

  let turn: 0 | 1 = 0;
  let clock = 0;
  let pose = AT_REST;
  let started = false;
  let lastScene: Scene | undefined;

  const use = (program: Program, textures: Record<string, number>) => {
    gl.useProgram(program.handle);
    for (const [name, unit] of Object.entries(textures)) gl.uniform1i(program.uniform(name), unit);
  };
  const carried = (location: WebGLUniformLocation | null, { x, y, turn: angle, size }: CarriedPose) => {
    gl.uniform4f(location, x, y, angle, size);
  };
  const placeThings = ({ uniform }: Program) => {
    gl.uniform2fv(uniform("uArm[0]"), pose.arm);
    carried(uniform("uSpoon"), pose.spoon);
    carried(uniform("uScoop"), pose.scoop);
    gl.uniform3fv(uniform("uHead"), pose.head);
  };
  const clearTo = (target: WebGLFramebuffer | null, width: number, height: number) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.viewport(0, 0, width, height);
    gl.clear(gl.COLOR_BUFFER_BIT);
  };

  function mapArm(before: StoryPose, delta: number) {
    gl.disable(gl.BLEND);
    // Standing still is half-way, because a speed can be either way.
    gl.clearColor(0, 0, 128 / 255, 128 / 255);
    clearTo(armSurface, WIDTH, HEIGHT);
    gl.clearColor(0, 0, 0, 0);
    if (!story || !layArm) return;
    use(layArm, { uShapes: UNIT.shapes, uArmPictures: UNIT.armPictures });
    placeThings(layArm);
    gl.uniform2fv(layArm.uniform("uArmBefore[0]"), before.arm);
    gl.uniform1f(layArm.uniform("uPerSecond"), 1 / delta);
    gl.uniform3fv(layArm.uniform("uPictures"), pose.armPictures);
    photo();
  }

  function moveDots(scene: Scene, before: StoryPose, delta: number) {
    if (!move) return;
    const { uniform } = move;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    use(move, { uArmMap: UNIT.armMap, uPicture: UNIT.picture, uCup: UNIT.cup, uEnding: UNIT.ending });
    gl.uniform3fv(uniform("uHead"), pose.head);
    gl.uniform3fv(uniform("uHeadBefore"), before.head);
    gl.uniform1f(uniform("uDelta"), delta);
    gl.uniform1f(uniform("uTime"), clock);
    gl.uniform1f(uniform("uLife"), scene.life);
    gl.uniform1f(uniform("uCarry"), scene.carry);
    gl.uniform1f(uniform("uMouth"), pose.mouthOpen);
    gl.uniform1f(uniform("uEaten"), scene.eaten);
    gl.uniform1f(uniform("uSad"), scene.sad);
    gl.enable(gl.RASTERIZER_DISCARD);
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, feedback);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    const next = turn === 0 ? 1 : 0;
    for (const { arrays, count, first, layer, wanders } of crowd.layers) {
      if (!wanders) continue;
      gl.uniform1i(uniform("uLayer"), layer);
      gl.bindVertexArray(arrays[turn]);
      gl.bindBufferRange(
        gl.TRANSFORM_FEEDBACK_BUFFER,
        0,
        crowd.motions[next],
        first * MOTION_BYTES,
        count * MOTION_BYTES,
      );
      gl.beginTransformFeedback(gl.POINTS);
      gl.drawArrays(gl.POINTS, 0, count);
      gl.endTransformFeedback();
    }
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
    gl.disable(gl.RASTERIZER_DISCARD);
    turn = next;
  }

  /** The scoop is on the spoon from the cup to the mouth, while there is any left. */
  const scoopSize = ({ eaten, spoonGone }: Scene) =>
    eaten > (plan?.servings ?? 0) || spoonGone > 0 ? 0 : pose.spoonLoaded;

  function drawMask(scene: Scene) {
    if (!cutMask) return;
    clearTo(maskSurface, MASK_WIDTH, MASK_HEIGHT);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.MAX);
    gl.blendFunc(gl.ONE, gl.ONE);
    use(cutMask, { uShapes: UNIT.shapes });
    placeThings(cutMask);
    const presence = [1, 1, 1 - Math.min(1, scene.spoonGone * 2), scoopSize(scene)];
    for (const [layer, share] of presence.slice(0, story ? undefined : 1).entries()) {
      gl.uniform1i(cutMask.uniform("uLayer"), layer);
      gl.uniform1f(cutMask.uniform("uPresence"), share);
      photo();
    }
    gl.blendEquation(gl.FUNC_ADD);
  }

  function placeCrossing({ uniform }: Program, { progress, seconds }: Crossing, layout: CrossingLayout) {
    const { shelf, stage, window: view } = layout;
    gl.uniform4fv(uniform("uShelfRect"), shelf);
    gl.uniform3f(uniform("uStage"), stage.left, stage.top, stage.scale);
    gl.uniform2f(uniform("uWindow"), view.width, view.height);
    gl.uniform1f(uniform("uProgress"), progress);
    gl.uniform1f(uniform("uTime"), seconds);
  }

  /** The green and the blue on the page, or during a crossing what the dots have left of them. */
  function drawPaint(crossing?: { readonly now: Crossing; readonly layout: CrossingLayout }) {
    if (!paintBlocks) return;
    const { uniform } = paintBlocks;
    use(paintBlocks, { uMask: UNIT.mask, uGreen: UNIT.green, uBlue: UNIT.blue, uSmear: UNIT.smear });
    gl.uniform4fv(uniform("uGreenRect"), paint.green.rect);
    gl.uniform4fv(uniform("uBlueRect"), paint.blue.rect);
    if (crossing) placeCrossing(paintBlocks, crossing.now, crossing.layout);
    else gl.uniform1f(uniform("uProgress"), 0);
    gl.uniform1i(uniform("uFadeEdges"), crossing ? 1 : 0);
    gl.disable(gl.BLEND);
    cover();
  }

  function drawPaintDots(now: Crossing, layout: CrossingLayout, behind: boolean) {
    if (!paintDots) return;
    const { uniform } = paintDots;
    use(paintDots, { uShelf: UNIT.shelf, uMask: UNIT.mask });
    placeCrossing(paintDots, now, layout);
    gl.uniform1f(uniform("uPixelRatio"), layout.pixelRatio);
    gl.uniform1f(uniform("uLandedSize"), layout.landedSize);
    gl.uniform1f(uniform("uFade"), now.fade);
    gl.uniform1i(uniform("uBehind"), behind ? 1 : 0);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(crowd.paintArray);
    for (const squares of paintSquares) {
      if (squares.behind !== behind) continue;
      gl.uniform1i(uniform("uPaint"), squares.unit);
      gl.uniform4fv(uniform("uRect"), squares.rect);
      gl.uniform1i(uniform("uColumns"), squares.columns);
      gl.uniform1i(uniform("uFirst"), squares.first);
      gl.drawArrays(gl.POINTS, squares.first, squares.count);
    }
  }

  function drawFoot(now: Crossing, layout: CrossingLayout) {
    if (!footStroke || !paint.foot) return;
    const { pixelRatio, stage, window: view } = layout;
    const [left, top, width, height] = paint.foot.rect;
    const scale = stage.scale * pixelRatio;
    gl.viewport(
      stage.left * pixelRatio + left * scale,
      (view.height - stage.top) * pixelRatio - (top + height) * scale,
      width * scale,
      height * scale,
    );
    use(footStroke, { uPaint: UNIT.foot });
    placeCrossing(footStroke, now, layout);
    gl.uniform4fv(footStroke.uniform("uRect"), paint.foot.rect);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    cover();
    gl.viewport(0, 0, canvas.width, canvas.height);
  }

  function drawCrowd(scene: Scene, width: number, drawnAtHome: number, fadeEdges: boolean) {
    if (!drawDots) return;
    const { uniform } = drawDots;
    use(drawDots, { uMask: UNIT.mask, uBrushPlaces: UNIT.brushPlaces });
    placeThings(drawDots);
    gl.uniform4f(uniform("uRing"), scene.ring.x, scene.ring.y, scene.ring.age, scene.ring.push);
    gl.uniform2f(uniform("uCanvas"), width, (width * STAGE_HEIGHT) / STAGE_WIDTH);
    gl.uniform1f(uniform("uDrawnAtHome"), drawnAtHome);
    gl.uniform1i(uniform("uFadeEdges"), fadeEdges ? 1 : 0);
    gl.uniform1f(uniform("uTime"), clock);
    gl.uniform1f(uniform("uLife"), scene.life);
    gl.uniform1f(uniform("uSpoonGone"), scene.spoonGone);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    for (const { arrays, count, layer } of crowd.layers) {
      const size = layer === LAYER.scoop ? scoopSize(scene) : 1;
      gl.uniform1i(uniform("uLayer"), layer);
      gl.uniform1f(uniform("uLayerScale"), (LAYER_SCALE[layer] ?? 1) * size);
      gl.bindVertexArray(arrays[turn]);
      gl.drawArrays(gl.POINTS, 0, count);
    }
  }

  return {
    brush(delta, segments, radius) {
      field.push(Math.min(Math.max(delta, 0.001), 0.05), segments, radius);
    },
    brushSettled: () => field.settled(),
    smear(image) {
      gl.activeTexture(gl.TEXTURE0 + UNIT.smear);
      if (image) upload(image);
      else fill(1, 1, BLANK);
    },
    settle() {
      for (const motion of crowd.motions) {
        gl.bindBuffer(gl.ARRAY_BUFFER, motion);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, crowd.still);
      }
      field.flatten();
      started = false;
    },
    draw(scene, seconds) {
      const delta = Math.min(0.05, Math.max(0.002, seconds));
      // Long enough that nobody sees it start again, short enough that the card keeps its precision.
      clock = (clock + delta) % 3600;
      const last = pose;
      if (story) pose = poseAt(story.plan, story.motion, scene.time, scene.eaten);
      const before = started ? last : pose;
      started = true;
      mapArm(before, delta);
      moveDots(scene, before, delta);
      drawMask(scene);
      clearTo(null, canvas.width, canvas.height);
      drawPaint();
      drawCrowd(scene, canvas.width, 1, false);
      lastScene = scene;
    },
    crossers: crowd.wanderers + paintSquares.reduce((sum, { count }) => sum + count, 0),
    startOf(dot) {
      if (dot < crowd.wanderers) {
        return ((dots.dots[dot * DOT_BYTES] ?? 0) + (dots.dots[dot * DOT_BYTES + 1] ?? 0) * 256) / (WIDTH * 4);
      }
      const square = dot - crowd.wanderers;
      const block = paintSquares.find(({ count, first }) => square < first + count);
      if (!block) return 0;
      const across = block.rect[0] + ((square - block.first) % block.columns) * PAINT_CELL - MEDIA_TO_STAGE_X;
      return Math.min(1, Math.max(0, across / WIDTH));
    },
    land(shelf, places) {
      gl.activeTexture(gl.TEXTURE0 + UNIT.shelf);
      upload(shelf);
      gl.bindBuffer(gl.ARRAY_BUFFER, crowd.landings);
      gl.bufferData(gl.ARRAY_BUFFER, places, gl.STATIC_DRAW);
    },
    cross(now, layout) {
      const { drawnAtHome, fade, progress } = now;
      const { landedSize, pixelRatio, stage, window: view } = layout;
      clearTo(null, canvas.width, canvas.height);
      // Every last piece of paint has come away well before half-way.
      if (progress < PAINT_ALL_GONE) {
        const width = STAGE_WIDTH * stage.scale * pixelRatio;
        const height = STAGE_HEIGHT * stage.scale;
        gl.viewport(
          stage.left * pixelRatio,
          (view.height - stage.top - height) * pixelRatio,
          width,
          height * pixelRatio,
        );
        drawPaint({ now, layout });
        if (lastScene && drawnAtHome > 0) drawCrowd(lastScene, width, drawnAtHome, true);
        gl.viewport(0, 0, canvas.width, canvas.height);
      }
      drawPaintDots(now, layout, true);
      const { uniform } = cross;
      use(cross, { uShelf: UNIT.shelf });
      placeCrossing(cross, now, layout);
      gl.uniform1f(uniform("uPixelRatio"), pixelRatio);
      gl.uniform1f(uniform("uLandedSize"), landedSize);
      gl.uniform1f(uniform("uFade"), fade);
      gl.uniform1f(uniform("uDrawnAtHome"), lastScene ? drawnAtHome : 0);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      for (const { arrays, count, wanders } of crowd.layers) {
        if (!wanders) continue;
        gl.bindVertexArray(arrays[turn]);
        gl.drawArrays(gl.POINTS, 0, count);
      }
      if (progress < PAINT_ALL_GONE) drawFoot(now, layout);
      drawPaintDots(now, layout, false);
    },
    destroy() {
      // Everything on the card goes with its context, which a canvas that stays on the page would otherwise keep.
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}
