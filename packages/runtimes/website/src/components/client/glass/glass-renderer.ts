import { type Box, createSlots, type PlacedCover } from "./glass-scene";
import { coverFragment, coverVertex, lensFragment, lensVertex } from "./glass-shaders";

/** What has poured out of the lower edge of a pane, on the canvas (site-menu.astro). */
export interface Drop {
  left: number;
  right: number;
  depth: number;
  shoulder: number;
  heel: number;
  toe: number;
}

/** How far past the glass the scene is laid out: as far as the shoulder can bend, and a little over. */
export const SCENE_REACH = 32;
const SCENE_SIZE = 512;
const SLOT_WIDTH = 96;
const SLOT_HEIGHT = 144;
const SHEET_COLUMNS = 8;
const SHEET_ROWS = 6;

interface LensView {
  /** The canvas in the window, and the glass on the canvas. */
  canvas: Box;
  pane: Box;
  drop: Drop;
  radius: number;
  covers: readonly PlacedCover<HTMLImageElement>[];
  scrollY: number;
  veil: number;
  light: number;
  tint: number;
  ground: number;
  press: { x: number; y: number; strength: number };
}

export interface GlassRenderer {
  draw(target: CanvasRenderingContext2D, view: LensView): void;
  destroy(): void;
}

function buildProgram(gl: WebGL2RenderingContext, vertex: string, fragment: string) {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) return undefined;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  return gl.getProgramParameter(program, gl.LINK_STATUS) ? program : undefined;
}

function createTexture(gl: WebGL2RenderingContext, width: number, height: number) {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  for (const [name, value] of [
    [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
    [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
    [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
    [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
  ] as const) {
    gl.texParameteri(gl.TEXTURE_2D, name, value);
  }
  return texture;
}

/**
 * One small context draws every lens on the page and hands each its picture, because a phone
 * allows few contexts and each keeps memory of its own.
 */
export function createGlassRenderer(events: { ready: () => void; lost: () => void }): GlassRenderer | undefined {
  const surface = document.createElement("canvas");
  surface.width = 1;
  surface.height = 1;
  const context = surface.getContext("webgl2", { alpha: true, antialias: false, depth: false, stencil: false });
  if (!context) return undefined;
  const gl = context;
  const coverProgram = buildProgram(gl, coverVertex, coverFragment);
  const lensProgram = buildProgram(gl, lensVertex, lensFragment);
  if (!coverProgram || !lensProgram) {
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return undefined;
  }

  const locations = (program: WebGLProgram) => {
    const found = new Map<string, WebGLUniformLocation | null>();
    return (name: string) => {
      let location = found.get(name);
      if (location === undefined) {
        location = gl.getUniformLocation(program, name);
        found.set(name, location);
      }
      return location;
    };
  };
  const onCover = locations(coverProgram);
  const onLens = locations(lensProgram);

  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const sheet = createTexture(gl, SHEET_COLUMNS * SLOT_WIDTH, SHEET_ROWS * SLOT_HEIGHT);
  const scene = createTexture(gl, SCENE_SIZE, SCENE_SIZE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  const frame = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, scene, 0);

  const slots = createSlots<HTMLImageElement>(SHEET_COLUMNS * SHEET_ROWS);
  const fetching = new WeakSet<HTMLImageElement>();
  let alive = true;

  // Decoded away from the main thread and shrunk there, so meeting a new cover costs a frame nothing.
  async function take(image: HTMLImageElement) {
    if (fetching.has(image)) return;
    fetching.add(image);
    const bitmap = await createImageBitmap(image, {
      resizeHeight: SLOT_HEIGHT,
      resizeQuality: "medium",
      resizeWidth: SLOT_WIDTH,
    });
    if (alive) {
      const slot = slots.claim(image);
      gl.bindTexture(gl.TEXTURE_2D, sheet);
      gl.texSubImage2D(
        gl.TEXTURE_2D,
        0,
        (slot % SHEET_COLUMNS) * SLOT_WIDTH,
        Math.floor(slot / SHEET_COLUMNS) * SLOT_HEIGHT,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        bitmap,
      );
      events.ready();
    }
    bitmap.close();
    fetching.delete(image);
  }

  const fetchCover = (image: HTMLImageElement) => {
    // A cover that cannot be read stays out of the lens, and is not asked for again.
    take(image).catch(() => undefined);
  };

  function layScene({ canvas, covers, scrollY }: LensView, width: number, height: number) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
    gl.viewport(0, 0, SCENE_SIZE, SCENE_SIZE);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(coverProgram ?? null);
    // Books stand clear of the page around them, and their pictures arrive premultiplied.
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindTexture(gl.TEXTURE_2D, sheet);
    for (const cover of covers) {
      const slot = slots.find(cover.source);
      if (slot === undefined) {
        fetchCover(cover.source);
        continue;
      }
      gl.uniform4f(
        onCover("place"),
        (cover.x - canvas.x + SCENE_REACH) / width,
        (cover.y - scrollY - canvas.y + SCENE_REACH) / height,
        cover.width / width,
        cover.height / height,
      );
      // Half a texel in from each side, so a neighbour on the sheet never bleeds through.
      gl.uniform4f(
        onCover("region"),
        ((slot % SHEET_COLUMNS) + 0.5 / SLOT_WIDTH) / SHEET_COLUMNS,
        (Math.floor(slot / SHEET_COLUMNS) + 0.5 / SLOT_HEIGHT) / SHEET_ROWS,
        (1 - 1 / SLOT_WIDTH) / SHEET_COLUMNS,
        (1 - 1 / SLOT_HEIGHT) / SHEET_ROWS,
      );
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, scene);
    gl.generateMipmap(gl.TEXTURE_2D);
  }

  surface.addEventListener("webglcontextlost", () => {
    if (alive) events.lost();
  });

  return {
    draw(target, view) {
      const { width, height } = target.canvas;
      if (!alive || width === 0 || height === 0) return;
      const sceneWidth = view.canvas.width + 2 * SCENE_REACH;
      const sceneHeight = view.canvas.height + 2 * SCENE_REACH;
      layScene(view, sceneWidth, sceneHeight);
      // It only ever grows: giving a canvas a new size throws its memory away.
      if (surface.width < width) surface.width = width;
      if (surface.height < height) surface.height = height;
      gl.viewport(0, surface.height - height, width, height);
      gl.useProgram(lensProgram);
      gl.bindTexture(gl.TEXTURE_2D, scene);
      gl.uniform2f(onLens("canvas"), view.canvas.width, view.canvas.height);
      gl.uniform4f(onLens("pane"), view.pane.x, view.pane.y, view.pane.width, view.pane.height);
      const { left, right, depth, shoulder, heel, toe } = view.drop;
      gl.uniform4f(onLens("drop"), left, right, depth, shoulder);
      gl.uniform2f(onLens("dropCorners"), heel, toe);
      gl.uniform1f(onLens("radius"), view.radius);
      gl.uniform2f(onLens("sceneSize"), sceneWidth, sceneHeight);
      gl.uniform1f(onLens("sceneInset"), SCENE_REACH);
      gl.uniform1f(onLens("stage"), view.canvas.y);
      gl.uniform1f(onLens("veil"), view.veil);
      gl.uniform1f(onLens("light"), view.light);
      gl.uniform1f(onLens("tint"), view.tint);
      gl.uniform1f(onLens("ground"), view.ground);
      gl.uniform3f(onLens("press"), view.press.x, view.press.y, view.press.strength);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      target.globalCompositeOperation = "copy";
      target.drawImage(surface, 0, 0, width, height, 0, 0, width, height);
    },
    destroy() {
      alive = false;
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}
