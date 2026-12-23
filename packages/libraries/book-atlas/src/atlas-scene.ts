import { ATLAS, type AtlasBook } from "@bradenm/bookshelf/atlas-layout";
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
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

import { bindBook } from "./atlas-binding";
import { AtlasHand } from "./atlas-hand";
import {
  backTexture,
  sampleBinding,
  samplePalette,
  spineTexture,
  type AtlasBlurb,
  type AtlasPalette,
} from "./atlas-lettering";
import { AtlasContact, finishAtlasMaterial, type AtlasArtwork, type AtlasRegion } from "./atlas-lighting";
import { createStudio } from "./atlas-studio";

export interface AtlasTexture {
  texture: Texture;
  edge: Color;
  image: HTMLImageElement;
  region?: AtlasRegion;
  /** The part of the image this cover occupies, in pixels. Absent when it is the whole image. */
  crop?: { x: number; y: number; width: number; height: number };
}

export async function loadAtlasTexture(src: string): Promise<AtlasTexture> {
  const image = new Image();
  image.decoding = "async";
  image.src = src;
  await image.decode();
  const texture = new Texture(image);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 16;
  texture.needsUpdate = true;
  const edge = sampleBinding(image, { x: 0, y: 0, width: image.width, height: image.height });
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

/** Leaves seen edge on. One repeat covers a fixed thickness of paper, whatever the book. */
function pageTexture() {
  const width = 512;
  const height = 512;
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
    let y = 0;
    let leaf = 0;
    while (y < height) {
      // Each leaf takes the light a little differently, and every gathering leaves a seam.
      const thick = 2 + Math.floor(random() * 3);
      context.fillStyle = `rgba(92, 70, 42, ${random() ** 2 * 0.2})`;
      context.fillRect(0, y, width, thick);
      context.fillStyle = `rgba(62, 45, 26, ${leaf % 16 === 0 ? 0.55 : 0.16 + random() * 0.24})`;
      context.fillRect(0, y, width, 1);
      // A few leaves stand proud of the block, or fall short of it, for part of its length.
      for (let mark = 0; mark < 3; mark++) {
        if (random() < 0.5) continue;
        const from = random() * width;
        const length = random() * width * 0.6;
        context.fillStyle = random() > 0.5 ? `rgba(62, 45, 26, ${random() * 0.22})` : `rgba(255, 253, 246, 0.4)`;
        context.fillRect(from, y, length, thick);
        // Marks that run off one end carry on from the other, so the repeat has no join.
        context.fillRect(from - width, y, length, thick);
      }
      y += thick;
      leaf += 1;
    }
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.anisotropy = 16;
  return texture;
}

/** The slow ripple of a laminated cover, which is what makes a highlight look like it lies on a real sheet. */
function rippleTexture() {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (context) {
    const waves = [
      [1, 2, 0.4, 1],
      [2, -1, 2.1, 0.8],
      [3, 1, 4.4, 0.42],
      [-2, 4, 1.3, 0.32],
      [5, 3, 5.2, 0.16],
      [-4, 6, 0.9, 0.12],
    ] as const;
    const data = context.createImageData(size, size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let slopeX = 0;
        let slopeY = 0;
        for (const [across, down, phase, height] of waves) {
          const slope = Math.cos(((across * x + down * y) / size) * Math.PI * 2 + phase) * height;
          slopeX += slope * across;
          slopeY += slope * down;
        }
        data.data.set([128 + slopeX * 16, 128 + slopeY * 16, 255, 255], (y * size + x) * 4);
      }
    }
    context.putImageData(data, 0, 0);
  }
  const texture = new CanvasTexture(canvas);
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.repeat.set(0.8, 1.2);
  return texture;
}

/** Colour a part that carries no print, so it can be drawn in one go with the boards. */
function tint(geometry: BufferGeometry, colour: Color) {
  const shades = geometry.getAttribute("color");
  for (let index = 0; index < shades.count; index++) {
    const shade = shades.getX(index);
    shades.setXYZ(index, colour.r * shade, colour.g * shade, colour.b * shade);
  }
}

const WHOLE: AtlasRegion = { u: 0, v: 0, du: 1, dv: 1 };
/** How long a sharper print takes to come through the one already on the cover. */
const PRINT_FADE = 220;
const PAPERS = [0xfaf5e9, 0xf3ead6, 0xefe3c8, 0xf7f3ea];

export interface AtlasFinishes {
  fibres: Texture;
  paper: Texture;
  ripple: Texture;
}

export class AtlasVolume {
  readonly book: AtlasBook;
  readonly group: Group = new Group();
  readonly face: Mesh<BufferGeometry, MeshPhysicalMaterial>;
  readonly compact: boolean;
  private readonly parts: Mesh<BufferGeometry, MeshStandardMaterial>[] = [];
  private readonly boards: MeshStandardMaterial;
  private readonly pages: MeshStandardMaterial;
  /** The spine and back, which only a book in the hand turns far enough to show. */
  private readonly lettered: { spine: MeshPhysicalMaterial; back: MeshPhysicalMaterial; palette: AtlasPalette } | null;
  private readonly artwork: AtlasArtwork;
  private incoming: { print: AtlasTexture; started: number | null } | null = null;
  private readonly printed: boolean;

  constructor(book: AtlasBook, texture: AtlasTexture | null, finishes: AtlasFinishes, soft: boolean, compact = false) {
    this.book = book;
    this.compact = compact;
    this.printed = !!texture;
    const { fibres, paper, ripple } = finishes;
    const { hardback, coated, rotation, seed, width, height } = book.profile;
    const binding = texture?.edge ?? new Color(0x60584b);
    // Laminated covers are glossy or matt; an uncoated one only catches light along its edges.
    const cover = () => {
      const material = new MeshPhysicalMaterial({
        roughness: coated ? 0.4 : hardback ? 0.55 : 0.5,
        clearcoat: compact ? (coated ? 0.3 : 0.06) : coated ? 0.75 : 0.3,
        clearcoatRoughness: compact ? (coated ? 0.32 : 0.6) : coated ? 0.16 : 0.38,
        normalMap: fibres,
        normalScale: new Vector2(0.025, 0.025),
        metalness: 0,
        vertexColors: true,
      });
      if (!compact) {
        material.clearcoatNormalMap = ripple;
        material.clearcoatNormalScale = new Vector2(0.035, 0.035);
      }
      return material;
    };
    this.boards = new MeshStandardMaterial({
      roughness: coated ? 0.45 : 0.78,
      normalMap: fibres,
      normalScale: new Vector2(0.09, 0.09),
      vertexColors: true,
    });
    this.pages = new MeshStandardMaterial({
      map: paper,
      bumpMap: paper,
      bumpScale: compact ? 0.4 : 1.2,
      roughness: 0.95,
      color: PAPERS[seed % PAPERS.length] ?? 0xfaf5e9,
      // Light travels through a block of paper, so its shaded edges stay warm.
      emissive: 0x5a4628,
      emissiveIntensity: 0.3,
      vertexColors: true,
    });
    const square = book.cover.width > 0 && book.cover.height / book.cover.width < 1.15;
    const shapes = bindBook(book.profile, square, binding, !compact);
    const add = (geometry: BufferGeometry, material: MeshStandardMaterial) => {
      const mesh = new Mesh(geometry, material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.parts.push(mesh);
      this.group.add(mesh);
    };
    if (compact || !texture) {
      this.lettered = null;
      for (const plain of [shapes.spine, shapes.back]) tint(plain, binding);
      const merged = mergeGeometries([shapes.boards, shapes.spine, shapes.back]);
      shapes.boards.dispose();
      shapes.spine.dispose();
      shapes.back.dispose();
      add(merged, this.boards);
    } else {
      const { image } = texture;
      const crop = texture.crop ?? { x: 0, y: 0, width: image.width, height: image.height };
      const palette = samplePalette(image, crop, binding);
      this.lettered = { spine: cover(), back: cover(), palette };
      this.lettered.spine.map = spineTexture(book, palette);
      this.lettered.back.map = backTexture(book, palette, null);
      add(shapes.boards, this.boards);
      add(shapes.spine, this.lettered.spine);
      add(shapes.back, this.lettered.back);
    }
    add(shapes.pages, this.pages);
    const face = cover();
    face.map = texture?.texture ?? null;
    face.color.set(texture ? 0xffffff : 0xd8cbb6);
    this.face = new Mesh(shapes.face, face);
    this.face.castShadow = true;
    this.face.receiveShadow = true;
    this.group.add(this.face);
    this.group.rotation.y = rotation;
    const region = texture?.region ?? WHOLE;
    const worn = ((seed >>> 11) & 255) / 255;
    this.artwork = {
      region: { value: new Vector4(region.u, region.v, region.du, region.dv) },
      next: { value: texture?.texture ?? null },
      nextRegion: { value: new Vector4(region.u, region.v, region.du, region.dv) },
      fade: { value: 0 },
      size: { value: new Vector2(width, height) },
      wear: { value: compact || square ? 0 : 0.005 + worn * 0.011 },
    };
    for (const material of [this.boards, this.pages, this.lettered?.spine, this.lettered?.back])
      if (material) finishAtlasMaterial(material, soft);
    finishAtlasMaterial(face, soft, texture ? this.artwork : undefined);
  }

  /** Print what is known about the book on its back. */
  setBlurb(blurb: AtlasBlurb): void {
    if (!this.lettered) return;
    const { back, palette } = this.lettered;
    back.map?.dispose();
    back.map = backTexture(this.book, palette, blurb);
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
    this.boards.dispose();
    this.pages.dispose();
    for (const material of [this.lettered?.spine, this.lettered?.back]) {
      material?.map?.dispose();
      material?.dispose();
    }
    this.face.geometry.dispose();
    this.face.material.dispose();
  }
}

const TABLE_LIGHT = { key: 3.2, fill: 0.6, room: 0.4 };
const HAND_LIGHT = { key: 2.25, fill: 0.3, room: 0.85 };

export class AtlasScene {
  readonly lightTier: boolean;
  readonly renderer: WebGLRenderer;
  readonly scene: Scene = new Scene();
  readonly camera: OrthographicCamera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 150);
  private readonly light = new DirectionalLight(0xfff8ee, 3.2);
  private readonly fill = new HemisphereLight(0xfffbf4, 0xb8aea0, 0.6);
  private readonly floor: Mesh<PlaneGeometry, ShadowMaterial>;
  private readonly environment: WebGLRenderTarget;
  private readonly finishes: AtlasFinishes = {
    fibres: fibreTexture(),
    paper: pageTexture(),
    ripple: rippleTexture(),
  };
  private readonly hand = new AtlasHand();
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
    const studio = createStudio();
    const generator = new PMREMGenerator(this.renderer);
    this.environment = generator.fromScene(studio.scene, 0.015);
    this.scene.environment = this.environment.texture;
    studio.dispose();
    generator.dispose();
    this.scene.add(this.fill, this.hand.shadow);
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
    this.showGround(true);
  }

  createVolume(book: AtlasBook, texture: AtlasTexture | null = null, compact = false): AtlasVolume {
    const volume = new AtlasVolume(book, texture, this.finishes, !this.lightTier, compact);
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

  private lightTable() {
    this.light.intensity = TABLE_LIGHT.key;
    this.fill.intensity = TABLE_LIGHT.fill;
    this.scene.environmentIntensity = TABLE_LIGHT.room;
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

  /**
   * Draw one book in the hand. `closeness` runs from 0, as it lies on the table, to 1, held up:
   * the view gains perspective and the key light comes round to the front as it rises.
   */
  renderHeld(volume: AtlasVolume, closeness: number, focus: { x: number; y: number }): void {
    const { profile } = volume.book;
    const { width, height, unit, camera, light } = this;
    this.hand.frame(camera, volume.group, profile, closeness, {
      x: (focus.x - width / 2) / unit,
      y: (height / 2 - focus.y) / unit,
      width: width / unit,
      height: height / unit,
    });
    const reach = Math.hypot(profile.width, profile.height, profile.depth) * 0.5 * volume.group.scale.x;
    this.hand.light(camera, light, volume.group.position, reach, closeness);
    // A shadow map drawn round one book is fine enough to show a board's shadow on its pages.
    light.shadow.radius = this.lightTier ? 2 : (40 * 0.12 * 2048) / (reach * 2);
    light.intensity = TABLE_LIGHT.key + (HAND_LIGHT.key - TABLE_LIGHT.key) * closeness;
    this.fill.intensity = TABLE_LIGHT.fill + (HAND_LIGHT.fill - TABLE_LIGHT.fill) * closeness;
    this.scene.environmentIntensity = TABLE_LIGHT.room + (HAND_LIGHT.room - TABLE_LIGHT.room) * closeness;
    this.renderer.render(this.scene, this.hand.camera);
  }

  showGround(visible: boolean): void {
    this.hand.shadow.visible = !visible;
    if (visible) this.lightTable();
    this.floor.visible = visible;
    this.contact.plane.visible = visible;
  }

  dispose(): void {
    this.contact.dispose();
    this.floor.geometry.dispose();
    this.floor.material.dispose();
    this.environment.dispose();
    this.light.shadow.dispose();
    this.hand.dispose();
    for (const texture of [this.finishes.fibres, this.finishes.paper, this.finishes.ripple]) texture.dispose();
    this.renderer.dispose();
  }
}
