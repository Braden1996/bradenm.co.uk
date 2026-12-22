import {
  BasicShadowMap,
  type BufferGeometry,
  CanvasTexture,
  Color,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  NeutralToneMapping,
  OrthographicCamera,
  PCFShadowMap,
  PlaneGeometry,
  PMREMGenerator,
  RepeatWrapping,
  Scene,
  ShadowMaterial,
  SRGBColorSpace,
  Texture,
  Vector2,
  Vector4,
  WebGLRenderer,
  type WebGLRenderTarget,
} from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

import { ATLAS, type AtlasBook } from "@bradenm/bookshelf/atlas-layout";

import { bindBook } from "./atlas-binding";
import { AtlasContact, finishAtlasMaterial, type AtlasArtwork, type AtlasRegion } from "./atlas-lighting";

export interface AtlasTexture {
  texture: Texture;
  edge: Color;
  image: HTMLImageElement;
  region?: AtlasRegion;
}

const EDGE_COLUMNS = 4;
const EDGE_ROWS = 8;
let sampler: CanvasRenderingContext2D | null | undefined;

/**
 * The colour for a book's boards: the artwork beside the spine, halfway up. The
 * canvas stays on the CPU, because reading a pixel back from a GPU canvas waits
 * for every queued frame to finish. A CPU canvas shrinks by picking single
 * pixels, so the band is read whole and averaged here instead.
 */
export function sampleAtlasEdge(
  image: HTMLImageElement,
  region: { x: number; y: number; width: number; height: number },
): Color {
  if (sampler === undefined) {
    const canvas = document.createElement("canvas");
    canvas.width = EDGE_COLUMNS;
    canvas.height = EDGE_ROWS;
    sampler = canvas.getContext("2d", { willReadFrequently: true });
  }
  if (!sampler) return new Color(0x655b4c);
  const strip = Math.max(1, region.width * 0.04);
  const middle = region.y + region.height / 2;
  const rows = Math.min(EDGE_ROWS, region.height);
  sampler.drawImage(image, region.x, middle - rows / 2, strip, rows, 0, 0, EDGE_COLUMNS, EDGE_ROWS);
  const pixels = sampler.getImageData(0, 0, EDGE_COLUMNS, EDGE_ROWS).data;
  const sum = [0, 0, 0];
  for (let index = 0; index < pixels.length; index += 4) {
    for (let channel = 0; channel < 3; channel += 1) {
      sum[channel] = (sum[channel] ?? 0) + (pixels[index + channel] ?? 0);
    }
  }
  const scale = 1 / (EDGE_COLUMNS * EDGE_ROWS * 255);
  const [red = 0, green = 0, blue = 0] = sum;
  return new Color().setRGB(red * scale, green * scale, blue * scale, SRGBColorSpace);
}

export async function loadAtlasTexture(src: string): Promise<AtlasTexture> {
  const image = new Image();
  image.decoding = "async";
  image.src = src;
  await image.decode();
  const texture = new Texture(image);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  const edge = sampleAtlasEdge(image, { x: 0, y: 0, width: image.width, height: image.height });
  return { texture, edge, image };
}

function fibreTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const context = canvas.getContext("2d");
  if (context) {
    const data = context.createImageData(128, 128);
    let seed = 71;
    for (let i = 0; i < data.data.length; i += 4) {
      seed = Math.imul(seed, 1_664_525) + 1_013_904_223;
      const noise = ((seed >>> 24) / 255 - 0.5) * 22;
      data.data.set([128 + noise, 128 - noise * 0.6, 253, 255], i);
    }
    context.putImageData(data, 0, 0);
  }
  const texture = new CanvasTexture(canvas);
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.repeat.set(5, 7);
  return texture;
}

function pageTexture() {
  const width = 256;
  const height = 256;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (context) {
    context.fillStyle = "#fffdf6";
    context.fillRect(0, 0, width, height);
    let seed = 1_709;
    const random = () => {
      seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
      return seed / 4_294_967_296;
    };
    for (let y = 0; y < height; y++) {
      // Each leaf takes the light a little differently, and every gathering leaves a seam.
      const seam = y % 23 < 1 ? 0.3 : 0;
      context.fillStyle = `rgba(74, 56, 34, ${0.04 + random() ** 2 * 0.42 + seam})`;
      context.fillRect(0, y, width, 1);
      // A few leaves stand proud of the block for part of its length.
      if (random() > 0.7) {
        context.fillStyle = `rgba(74, 56, 34, ${random() * 0.16})`;
        context.fillRect(random() * width, y, random() * width, 1);
      }
    }
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}

/** The title and author along the spine, on the binding's own colour. */
function spineTexture(book: AtlasBook, edge: Color): CanvasTexture {
  const { height, depth } = book.profile;
  const canvas = document.createElement("canvas");
  canvas.height = 1024;
  canvas.width = Math.max(64, Math.round((1024 * depth * 1.15) / height));
  const context = canvas.getContext("2d");
  if (context) {
    const hue = edge.getHSL({ h: 0, s: 0, l: 0 }, SRGBColorSpace);
    context.fillStyle = `#${edge.getHexString()}`;
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.translate(canvas.width / 2, 0);
    context.rotate(Math.PI / 2);
    context.fillStyle = hue.l > 0.55 ? "#2b241c" : "#f4ead6";
    context.textBaseline = "middle";
    const write = (text: string, weight: number, size: number, start: number, room: number, align: CanvasTextAlign) => {
      let fitted = Math.min(size, canvas.width * 0.5);
      const face = () => {
        context.font = `${weight} ${fitted}px Recoleta, Georgia, serif`;
      };
      face();
      const measured = context.measureText(text).width;
      if (measured > room) {
        fitted = Math.max(fitted * 0.55, (fitted * room) / measured);
        face();
      }
      context.textAlign = align;
      context.fillText(text, start, 0, room);
    };
    const [title = book.title] = book.title.split(":");
    write(title, 600, 74, 62, 600, "left");
    context.globalAlpha = 0.82;
    write(book.author, 500, 44, 962, 260, "right");
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

const WHOLE: AtlasRegion = { u: 0, v: 0, du: 1, dv: 1 };
/** How long a sharper print takes to come through the one already on the cover. */
const PRINT_FADE = 220;
const PAPERS = [0xfaf5e9, 0xf3ead6, 0xefe3c8, 0xf7f3ea];

export class AtlasVolume {
  readonly book: AtlasBook;
  readonly group: Group = new Group();
  readonly face: Mesh<BufferGeometry, MeshPhysicalMaterial>;
  readonly compact: boolean;
  private readonly parts: Mesh<BufferGeometry, MeshStandardMaterial>[] = [];
  private readonly binding: MeshStandardMaterial;
  private readonly pages: MeshStandardMaterial;
  private readonly spine: MeshStandardMaterial | null;
  private readonly artwork: AtlasArtwork;
  private incoming: { print: AtlasTexture; started: number | null } | null = null;
  private readonly printed: boolean;

  constructor(
    book: AtlasBook,
    texture: AtlasTexture | null,
    fibres: Texture,
    paper: Texture,
    soft: boolean,
    compact = false,
  ) {
    this.book = book;
    this.compact = compact;
    this.printed = !!texture;
    const { hardback, coated, rotation, seed } = book.profile;
    this.binding = new MeshStandardMaterial({
      color: texture?.edge ?? 0x60584b,
      roughness: coated ? 0.45 : 0.78,
      normalMap: fibres,
      normalScale: new Vector2(0.09, 0.09),
      vertexColors: true,
    });
    this.pages = new MeshStandardMaterial({
      map: paper,
      bumpMap: paper,
      bumpScale: 0.4,
      roughness: 0.95,
      color: PAPERS[seed % PAPERS.length] ?? 0xfaf5e9,
      // Light travels through a block of paper, so its shaded edges stay warm.
      emissive: 0x5a4628,
      emissiveIntensity: 0.34,
      vertexColors: true,
    });
    const square = book.cover.width > 0 && book.cover.height / book.cover.width < 1.15;
    const shapes = bindBook(book.profile, square);
    const add = (geometry: BufferGeometry, material: MeshStandardMaterial) => {
      const mesh = new Mesh(geometry, material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.parts.push(mesh);
      this.group.add(mesh);
    };
    // Only a book in the hand turns far enough to show its spine's lettering.
    this.spine =
      compact || !texture
        ? null
        : new MeshStandardMaterial({
            map: spineTexture(book, texture.edge),
            roughness: this.binding.roughness,
            normalMap: fibres,
            normalScale: this.binding.normalScale,
            vertexColors: true,
          });
    if (this.spine) {
      add(shapes.boards, this.binding);
      add(shapes.spine, this.spine);
    } else {
      const merged = mergeGeometries([shapes.boards, shapes.spine]);
      shapes.boards.dispose();
      shapes.spine.dispose();
      add(merged, this.binding);
    }
    add(shapes.pages, this.pages);
    this.face = new Mesh(
      shapes.face,
      new MeshPhysicalMaterial({
        map: texture?.texture ?? null,
        color: texture ? 0xffffff : 0xd8cbb6,
        roughness: coated ? 0.42 : hardback ? 0.62 : 0.55,
        clearcoat: coated ? 0.3 : 0.06,
        clearcoatRoughness: coated ? 0.32 : 0.6,
        normalMap: fibres,
        normalScale: new Vector2(0.025, 0.025),
        metalness: 0,
        vertexColors: true,
      }),
    );
    this.face.castShadow = true;
    this.face.receiveShadow = true;
    this.group.add(this.face);
    this.group.rotation.y = rotation;
    const region = texture?.region ?? WHOLE;
    this.artwork = {
      region: { value: new Vector4(region.u, region.v, region.du, region.dv) },
      next: { value: texture?.texture ?? null },
      nextRegion: { value: new Vector4(region.u, region.v, region.du, region.dv) },
      fade: { value: 0 },
    };
    for (const material of [this.binding, this.pages, this.spine]) if (material) finishAtlasMaterial(material, soft);
    finishAtlasMaterial(this.face.material, soft, texture ? this.artwork : undefined);
  }

  /** The print this cover shows, or is on its way to showing. */
  get print(): Texture | null {
    return this.incoming?.print.texture ?? this.face.material.map;
  }

  /** Every print still being drawn, which must not be released yet. */
  get prints(): (Texture | null)[] {
    return [this.face.material.map, this.incoming?.print.texture ?? null];
  }

  /** Let a sharper print come through. The binding keeps the colour it already has. */
  setTexture(print: AtlasTexture): void {
    if (this.print === print.texture || !this.printed) return;
    if (this.face.material.map === print.texture) {
      this.incoming = null;
      this.artwork.fade.value = 0;
      return;
    }
    const region = print.region ?? WHOLE;
    this.artwork.next.value = print.texture;
    this.artwork.nextRegion.value.set(region.u, region.v, region.du, region.dv);
    this.artwork.fade.value = 0;
    this.incoming = { print, started: null };
  }

  /** Move a fading print on; true while there is more of it to come. */
  advance(time: number): boolean {
    if (!this.incoming) return false;
    this.incoming.started ??= time;
    const progress = Math.min(1, (time - this.incoming.started) / PRINT_FADE);
    this.artwork.fade.value = progress;
    if (progress < 1) return true;
    this.face.material.map = this.incoming.print.texture;
    this.artwork.region.value.copy(this.artwork.nextRegion.value);
    this.artwork.fade.value = 0;
    this.incoming = null;
    return false;
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const part of this.parts) part.geometry.dispose();
    this.binding.dispose();
    this.pages.dispose();
    this.spine?.map?.dispose();
    this.spine?.dispose();
    this.face.geometry.dispose();
    this.face.material.dispose();
  }
}

export class AtlasScene {
  readonly lightTier: boolean;
  readonly renderer: WebGLRenderer;
  readonly scene: Scene = new Scene();
  readonly camera: OrthographicCamera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 150);
  private readonly light = new DirectionalLight(0xfff8ee, 3.2);
  private readonly floor: Mesh<PlaneGeometry, ShadowMaterial>;
  private readonly environment: WebGLRenderTarget;
  private readonly fibres = fibreTexture();
  private readonly paper = pageTexture();
  private readonly contact: AtlasContact;
  private width = 1;
  private height = 1;
  private unit = 1;
  private left = 0;
  private top = 0;
  private centered = false;

  constructor(canvas: HTMLCanvasElement, lightTier: boolean) {
    this.lightTier = lightTier;
    this.renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = NeutralToneMapping;
    this.renderer.toneMappingExposure = 1;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = lightTier ? PCFShadowMap : BasicShadowMap;
    const room = new RoomEnvironment();
    const generator = new PMREMGenerator(this.renderer);
    this.environment = generator.fromScene(room, 0.06);
    this.scene.environment = this.environment.texture;
    this.scene.environmentIntensity = 0.4;
    room.dispose();
    generator.dispose();
    this.scene.add(new HemisphereLight(0xfffbf4, 0xb8aea0, 0.6));
    this.light.castShadow = true;
    this.light.shadow.mapSize.setScalar(lightTier ? 1024 : 2048);
    this.light.shadow.bias = -0.00012;
    this.light.shadow.normalBias = 0.015;
    this.light.shadow.radius = 3;
    this.scene.add(this.light, this.light.target);
    const floorMaterial = new ShadowMaterial({ color: 0x51483e, opacity: 0.32 });
    finishAtlasMaterial(floorMaterial, !lightTier);
    this.floor = new Mesh(new PlaneGeometry(1, 1), floorMaterial);
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.receiveShadow = true;
    this.scene.add(this.floor);
    this.contact = new AtlasContact(lightTier ? 512 : 1024);
    this.scene.add(this.contact.plane);
  }

  createVolume(book: AtlasBook, texture: AtlasTexture | null = null, compact = false): AtlasVolume {
    const volume = new AtlasVolume(book, texture, this.fibres, this.paper, !this.lightTier, compact);
    this.scene.add(volume.group);
    return volume;
  }

  resize(width: number, height: number, unit: number, dpr: number, centered = false): void {
    const sizeChanged = width !== this.width || height !== this.height || dpr !== this.renderer.getPixelRatio();
    this.width = width;
    this.height = height;
    this.unit = unit;
    this.centered = centered;
    if (sizeChanged) {
      this.renderer.setPixelRatio(dpr);
      this.renderer.setSize(width, height, false);
    }
    this.camera.left = -width / unit / 2;
    this.camera.right = width / unit / 2;
    this.camera.top = height / unit / 2;
    this.camera.bottom = -height / unit / 2;
    this.camera.updateProjectionMatrix();
    this.scroll(this.left, this.top);
  }

  scroll(left: number, top = 0): void {
    this.left = left;
    this.top = top;
    const x = this.centered ? 0 : (left + this.width / 2) / this.unit;
    const z = this.centered ? 0 : ((this.top + this.height / 2) / this.unit - ATLAS.insetY) / Math.sin(ATLAS.pitch);
    this.camera.position.set(x, Math.sin(ATLAS.pitch) * 60, z + Math.cos(ATLAS.pitch) * 60);
    this.camera.lookAt(x, 0, z);
    this.light.position.set(x - 9, 13, z - 12);
    this.light.target.position.set(x, 0, z);
    const width = this.width / this.unit + 8;
    const length = this.height / this.unit / Math.sin(ATLAS.pitch) + 6;
    this.floor.position.set(x, 0, z);
    this.floor.scale.set(width, length, 1);
    const shadow = this.light.shadow.camera;
    const extent = Math.max(width, length) / 2;
    shadow.left = -extent;
    shadow.right = extent;
    shadow.top = extent;
    shadow.bottom = -extent;
    shadow.near = 1;
    shadow.far = 50;
    shadow.updateProjectionMatrix();
    // Keep the penumbra in world units as the shadow camera follows the viewport.
    this.light.shadow.radius = this.lightTier ? 2 : ((shadow.far - shadow.near) * 0.2 * 2048) / (extent * 2);
  }

  render(contacts = true): void {
    if (contacts) {
      this.floor.visible = false;
      const x = this.centered ? 0 : (this.left + this.width / 2) / this.unit;
      const z = this.centered ? 0 : ((this.top + this.height / 2) / this.unit - ATLAS.insetY) / Math.sin(ATLAS.pitch);
      this.contact.update(
        this.renderer,
        this.scene,
        x,
        z,
        this.width / this.unit + 6,
        this.height / this.unit / Math.sin(ATLAS.pitch) + 6,
      );
      this.floor.visible = true;
    }
    this.renderer.render(this.scene, this.camera);
  }

  showGround(visible: boolean): void {
    this.floor.visible = visible;
    this.contact.plane.visible = visible;
  }

  dispose(): void {
    this.contact.dispose();
    this.floor.geometry.dispose();
    this.floor.material.dispose();
    this.environment.dispose();
    this.light.shadow.dispose();
    this.fibres.dispose();
    this.paper.dispose();
    this.renderer.dispose();
  }
}
