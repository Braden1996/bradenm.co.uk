import {
  CustomBlending,
  Mesh,
  MeshBasicMaterial,
  OrthographicCamera,
  PlaneGeometry,
  Quaternion,
  Euler,
  SrcAlphaFactor,
  Vector3,
  ZeroFactor,
  type Object3D,
} from "three";

import type { AtlasView } from "@bradenm/bookshelf/atlas-camera";
import { AtlasHold, heldScale } from "@bradenm/bookshelf/atlas-hold";
import { ATLAS, atlasCoverSource, type AtlasBook } from "@bradenm/bookshelf/atlas-layout";
import { AtlasRaise } from "@bradenm/bookshelf/atlas-raise";
import { atlasCoverRegion } from "@bradenm/bookshelf/atlas-sheet";
import { detach } from "@bradenm/browser-kit/detach";

import { facing, holdBook } from "./atlas-hand";
import { sampleBinding, type AtlasBlurb } from "./atlas-lettering";
import { AtlasScene, loadAtlasTexture, type AtlasTexture, type AtlasVolume } from "./atlas-scene";

export interface AtlasElements {
  atlas: HTMLElement;
  stage: HTMLElement;
  scroll: HTMLElement;
  canvas: HTMLCanvasElement;
  frozen: HTMLCanvasElement;
  dialog: HTMLDialogElement;
  inspectorCanvas: HTMLElement;
  anchor: HTMLElement;
  sheet: string;
  sheetCount: number;
}
interface TextureEntry {
  pending: Promise<AtlasTexture | null>;
  value: AtlasTexture | null;
  touched: number;
}
interface Pose {
  x: number;
  y: number;
  scale: number;
  centered: number;
  rotation: Quaternion;
}
interface Inspection {
  volume: AtlasVolume;
  browsingTexture: AtlasTexture;
  from: Pose;
  current: Pose;
  table: Pose;
  phase: "opening" | "open" | "closing" | "landed";
  /** How far through the move the book is, in milliseconds. */
  elapsed: number;
  /** When it was last drawn. Null until the first frame, so setting up costs none of the move. */
  drawn: number | null;
  hold: AtlasHold;
  resolve: (() => void) | null;
}

interface Leaving {
  started: number | null;
  x: number;
  y: number;
  size: number;
}
/** How long a book takes to be put away, in milliseconds. */
const LEAVING = 170;
/** The most a pickup may advance in one frame, in milliseconds. */
const MAX_STEP = 34;
/**
 * The most a book may rise in one frame, in milliseconds. It is a small movement, so on a slow
 * machine larger steps beat dragging on. Being put down keeps to the clock, so the table is soon still.
 */
const RAISE_STEP = 80;
/** How far a drag as wide as the cover turns the book, in radians. */
const DRAG_TURN = 2.7;
/** The most pixels a held book is drawn with, so a very large window does not cost more than it shows. */
const HELD_PIXELS = 9_000_000;
/** Pixels to a world unit on a phone, where there is no table to set it. */
const STANDING_UNIT = 60;
/** The most pixels to a point a phone draws a held book with. */
const STANDING_DENSITY = 3;
/** Room above and below a held book for it to turn in and cast its shadow, as a fraction of its space. */
const STANDING_ROOM = 0.16;
/** A frame is slow past this many milliseconds. After this long of nothing else, a held book stops drifting. */
const SLOW_FRAME = 45;
const SLOW_SPELL = 1200;

/** Drawn over a picture, thins everything already in it. */
class Thinner {
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly sheet = new Mesh(
    new PlaneGeometry(2, 2),
    new MeshBasicMaterial({
      blending: CustomBlending,
      blendSrc: ZeroFactor,
      blendDst: SrcAlphaFactor,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    }),
  );

  draw({ renderer }: AtlasScene, solid: number) {
    this.sheet.material.opacity = solid;
    renderer.render(this.sheet, this.camera);
  }
  dispose() {
    this.sheet.geometry.dispose();
    this.sheet.material.dispose();
  }
}

export class AtlasRenderer {
  private readonly scene: AtlasScene;
  private readonly volumes = new Map<string, AtlasVolume>();
  private rehearsal: AtlasVolume | null = null;
  /** Books a search has just put away, held where they lay on the screen while they shrink. */
  private readonly leaving = new Map<string, Leaving>();
  /** The book under the pointer, and any it has just taken over from. */
  private readonly raised = new AtlasRaise();
  /** The book to raise, kept in case it was asked for before it could be drawn. */
  private pointed: string | null = null;
  private raisedAt: number | null = null;
  /** Raised books are drawn alone, over a still picture of the rest, until the table moves. */
  private layered = false;
  private stillStale = true;
  private readonly thinner = new Thinner();
  private readonly textures = new Map<string, TextureEntry>();
  private readonly baseTextures = new Map<string, AtlasTexture>();
  private readonly sheetPromise: Promise<void>;
  private preparing: Promise<Object3D> | null = null;
  private sheet: AtlasTexture | null = null;
  private frame = 0;
  private unit = 1;
  private disposed = false;
  private active = true;
  private inspection: Inspection | null = null;
  private inspectionGeneration = 0;
  private blurb: { id: string; words: AtlasBlurb } | null = null;
  private rangeKey = "";
  private requests = 0;
  private ready = false;
  private frames = 0;
  /** How long every frame of a held book has been slow, in milliseconds. */
  private slowFor = 0;
  private readonly cards = new Map<string, HTMLElement>();
  private readonly liveCovers = new Set<string>();
  private categoryMatches: Set<string> | null = null;
  private readonly elements: AtlasElements;
  private books: AtlasBook[];
  private view: AtlasView;
  private readonly lightTier: boolean;
  private readonly failed: () => void;
  /**
   * On a phone the shelf is printed and stays so. Only an open book is ever drawn live, in the
   * space it is held in, with no table behind it to load.
   */
  private readonly standing: boolean;
  /** The last book held from a printed shelf. A shader with no user is thrown away, so it is kept. */
  private kept: AtlasVolume | null = null;
  /** The part of the window a held book is drawn in. */
  private window = { x: 0, y: 0, width: innerWidth, height: innerHeight };

  constructor(
    elements: AtlasElements,
    books: AtlasBook[],
    view: AtlasView,
    lightTier: boolean,
    failed: () => void,
    standing = false,
  ) {
    this.elements = elements;
    this.books = books;
    this.view = view;
    this.lightTier = lightTier;
    this.failed = failed;
    this.standing = standing;
    for (const card of elements.atlas.querySelectorAll<HTMLElement>("[data-book-card]"))
      this.cards.set(card.dataset["bookId"] ?? "", card);
    this.scene = new AtlasScene(elements.canvas, lightTier);
    this.sheetPromise = standing ? Promise.resolve() : this.loadSheet();
    this.resize();
  }

  private async loadSheet() {
    const sheet = await loadAtlasTexture(this.elements.sheet);
    if (this.disposed) sheet.texture.dispose();
    else this.sheet = sheet;
  }
  private baseTexture(book: AtlasBook): AtlasTexture | null {
    const existing = this.baseTextures.get(book.id);
    if (existing) return existing;
    if (!this.sheet) return null;
    const region = atlasCoverRegion(book, this.elements.sheetCount);
    const texture = { ...this.sheet, edge: sampleBinding(this.sheet.image, region), region, crop: region };
    this.baseTextures.set(book.id, texture);
    return texture;
  }
  private texture(src: string) {
    const existing = this.textures.get(src);
    if (existing) {
      existing.touched = performance.now();
      return existing.pending;
    }
    const entry: TextureEntry = {
      pending: Promise.resolve(null),
      value: null,
      touched: performance.now(),
    };
    entry.pending = loadAtlasTexture(src)
      .then((value) => {
        if (this.disposed || this.textures.get(src) !== entry) {
          value.texture.dispose();
          return null;
        }
        entry.value = value;
        return value;
      })
      .catch(() => null);
    this.textures.set(src, entry);
    this.evict();
    return entry.pending;
  }
  private source(book: AtlasBook) {
    const pixels = book.profile.width * this.unit * Math.min(window.devicePixelRatio, this.lightTier ? 1.5 : 2);
    return atlasCoverSource(book.cover, pixels <= 256 ? 256 : pixels <= 512 ? 512 : 768);
  }
  private visibleIndexes() {
    const { camera, width, height, layout } = this.view;
    return layout.positions.flatMap((position, index) => {
      const x = position.x * this.unit + camera.x;
      const y = (ATLAS.insetY + position.z * Math.sin(ATLAS.pitch)) * this.unit + camera.y;
      const padding = Math.max(position.width, position.length) * this.unit;
      return x + padding >= 0 && x - padding <= width && y + padding >= 0 && y - padding <= height ? [index] : [];
    });
  }
  private place(volume: AtlasVolume) {
    if (this.leaving.has(volume.book.id)) return;
    const index = this.books.findIndex((book) => book.id === volume.book.id);
    const position = this.view.layout.positions[index];
    if (position) volume.group.position.set(position.x, position.lift ?? 0, position.z);
    volume.group.rotation.set(0, position?.rotation ?? volume.book.profile.rotation, 0);
    volume.group.scale.setScalar(position?.scale ?? 1);
    if (position) this.poseRaised(volume);
    volume.group.visible = !!position && (!this.categoryMatches || this.categoryMatches.has(volume.book.id));
  }
  private poseRaised({ book, group }: AtlasVolume) {
    const pose = this.raised.pose(book.id, group.rotation.y, this.unit);
    if (!pose) return;
    group.position.y += pose.lift;
    group.scale.multiplyScalar(pose.scale);
    group.rotation.y = pose.rotation;
  }
  private upgradeIndexes(indexes: number[]) {
    if (this.view.camera.zoom <= 1.4 && this.books.length >= this.elements.sheetCount) return [];
    return indexes
      .toSorted((a, b) => {
        const distance = (index: number) => {
          const position = this.view.layout.positions[index];
          const x = position ? position.x * this.unit + this.view.camera.x : Infinity;
          const y = position
            ? (ATLAS.insetY + position.z * Math.sin(ATLAS.pitch)) * this.unit + this.view.camera.y
            : Infinity;
          return Math.hypot(x - this.view.width / 2, y - this.view.height / 2);
        };
        return distance(a) - distance(b);
      })
      .slice(0, this.lightTier ? 18 : 40);
  }
  private async updateVisible() {
    // Three's async compiler continues polling the original materials. Keep them
    // alive until it finishes, including when search or pickup changes the scene.
    if (this.preparing) await this.preparing;
    if (this.standing || this.inspection || this.disposed || !this.active) return;
    const indexes = this.visibleIndexes();
    const upgrades = this.upgradeIndexes(indexes);
    const sources = upgrades.map((index) => {
      const book = this.books[index];
      return book ? `${index}:${this.source(book)}` : "";
    });
    const key = `${indexes.join(",")}:${Math.round(this.unit)}:${sources.join(",")}`;
    if (key === this.rangeKey) return;
    this.rangeKey = key;
    const request = ++this.requests;
    await this.sheetPromise;
    if (this.disposed || this.inspection || request !== this.requests) return;
    const ids = new Set(indexes.map((index) => this.books[index]?.id));
    for (const [id, volume] of this.volumes) {
      if (!ids.has(id) && !this.leaving.has(id)) {
        volume.dispose();
        this.volumes.delete(id);
        this.showLiveCover(id, false);
      }
    }
    const upgradeIndexes = new Set(upgrades);
    for (const index of indexes) {
      const book = this.books[index];
      if (!book) continue;
      const base = this.baseTexture(book);
      if (!base) continue;
      let volume = this.volumes.get(book.id);
      if (!volume) {
        volume = this.scene.createVolume(book, base, true);
        this.volumes.set(book.id, volume);
      }
      this.place(volume);
      if (upgradeIndexes.has(index) && book.profile.width * this.unit * window.devicePixelRatio > 135) {
        const current = volume;
        detach(
          this.texture(this.source(book)).then((texture) => {
            // Loading may finish after pickup, filtering, disposal or a different zoom level.
            if (
              !texture ||
              this.disposed ||
              this.inspection ||
              this.volumes.get(book.id) !== current ||
              request !== this.requests
            )
              return;
            if (current.print === texture.texture) return;
            current.setTexture(texture);
            this.invalidate();
            return;
          }),
        );
      } else volume.setTexture(base);
    }
    if (!this.ready) {
      this.rehearse(indexes);
      this.preparing = this.scene.renderer.compileAsync(this.scene.scene, this.scene.camera);
      await this.preparing;
      this.preparing = null;
      if (this.disposed || !this.active || this.inspection || request !== this.requests) return;
      this.ready = true;
      this.scene.render();
      this.publishFrame();
      this.elements.atlas.dataset["atlasReady"] = "true";
      this.elements.atlas.dataset["atlasReadyAt"] = performance.now().toFixed(1);
      performance.mark("bookshelf:atlas-ready");
      this.raise(this.pointed);
    }
    this.invalidate();
    this.evict();
  }
  /**
   * Keep one unseen book bound as it would be in the hand. Its lettered spine is drawn
   * differently from any book on the table, and preparing that at the first pickup would hold it up.
   */
  private rehearse(indexes: number[]) {
    const book = this.books[indexes[0] ?? -1];
    const base = book ? this.baseTexture(book) : null;
    if (this.rehearsal || !book || !base) return;
    this.rehearsal = this.scene.createVolume(book, base);
    this.rehearsal.group.visible = false;
  }
  private evict() {
    const used = new Set([...this.volumes.values()].flatMap((volume) => volume.prints));
    if (this.inspection) used.add(this.inspection.browsingTexture.texture);
    for (const [src, entry] of [...this.textures].toSorted((a, b) => a[1].touched - b[1].touched)) {
      if (this.textures.size <= (this.lightTier ? 36 : 72)) break;
      if (entry.value && used.has(entry.value.texture)) continue;
      entry.value?.texture.dispose();
      this.textures.delete(src);
    }
    this.elements.atlas.dataset["atlasTextures"] = String(this.textures.size + 1);
    this.elements.atlas.dataset["atlasModels"] = String(this.volumes.size);
  }
  setBooks(books: AtlasBook[], animate = false): void {
    this.flatten();
    const staying = new Set(books.map((book) => book.id));
    for (const id of this.leaving.keys()) if (staying.has(id)) this.leaving.delete(id);
    if (animate && this.ready && !this.inspection) {
      for (const [id, volume] of this.volumes) {
        if (staying.has(id) || this.leaving.has(id) || !volume.group.visible) continue;
        const { position, scale } = volume.group;
        this.leaving.set(id, {
          started: null,
          x: position.x * this.unit + this.view.camera.x,
          y: position.z * this.unit + this.view.camera.y / Math.sin(ATLAS.pitch),
          size: scale.x * this.unit,
        });
      }
    }
    this.books = books;
    this.rangeKey = "";
    this.requests++;
  }
  setCategoryMatches(matches: Set<string> | null): void {
    this.flatten();
    this.categoryMatches = matches;
    // Muted books use the same printed geometry under the canvas, where CSS
    // can wash out the cover without altering shared artwork textures.
    if (!this.inspection) {
      for (const volume of this.volumes.values()) this.place(volume);
      this.invalidate();
    }
  }
  setView(view: AtlasView): void {
    this.flatten();
    const movedLayout = view.layout !== this.view.layout;
    this.view = view;
    if (movedLayout) {
      this.rangeKey = "";
      if (!this.inspection) for (const volume of this.volumes.values()) this.place(volume);
    }
    this.resize();
  }
  resize(origin?: DOMRect): void {
    if (this.disposed) return;
    if (this.standing) {
      this.resizeStanding();
      return;
    }
    const oldUnit = this.unit;
    this.unit = this.view.unit * this.view.camera.zoom;
    if (!Number.isFinite(this.unit) || this.unit <= 0 || this.view.width <= 0) return;
    const dpr = Math.min(window.devicePixelRatio, this.lightTier ? 1.5 : 2);
    if (this.inspection) {
      if (oldUnit !== this.unit) {
        this.inspection.from.scale *= oldUnit / this.unit;
        this.inspection.current.scale *= oldUnit / this.unit;
      }
      if (origin) {
        this.inspection.table.x = origin.x + origin.width / 2;
        this.inspection.table.y = origin.y + origin.height / 2;
      }
      // One book is cheap to draw, so it is drawn at twice the size on an ordinary screen too.
      this.window = { x: 0, y: 0, width: innerWidth, height: innerHeight };
      const { width, height } = this.window;
      const fine = this.lightTier ? dpr : Math.min(2, Math.max(dpr, Math.sqrt(HELD_PIXELS / (width * height))));
      this.scene.resize(width, height, this.unit, fine, true);
      this.invalidate();
      return;
    }
    this.scene.resize(this.view.width, this.view.height, this.unit, dpr);
    this.scene.scroll(-this.view.camera.x, -this.view.camera.y);
    void this.updateVisible().catch(() => {
      if (!this.disposed) this.failed();
    });
    this.invalidate();
  }
  /** Fit the canvas round the space the book is held in, so a phone draws no more than it shows. */
  private resizeStanding() {
    if (!this.inspection) return;
    const { anchor, inspectorCanvas } = this.elements;
    const bounds = anchor.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) return;
    const room = Math.ceil(bounds.height * STANDING_ROOM);
    const top = Math.floor(bounds.y) - room;
    const height = Math.ceil(bounds.height) + room * 2;
    this.window = { x: 0, y: top, width: innerWidth, height };
    inspectorCanvas.style.inset = `${top}px 0 auto`;
    inspectorCanvas.style.height = `${height}px`;
    this.unit = STANDING_UNIT;
    this.scene.resize(innerWidth, height, this.unit, Math.min(devicePixelRatio, STANDING_DENSITY), true);
    this.invalidate();
  }
  /**
   * Draw a waiting change in the frame that made it. Queued behind the camera's own
   * animation frame it would land one frame late, and then only every other frame.
   */
  flush(time: number): void {
    if (!this.frame) return;
    cancelAnimationFrame(this.frame);
    this.draw(time);
  }
  private invalidate() {
    this.stillStale = true;
    this.request();
  }
  private request() {
    if (this.standing && this.inspection?.phase !== "open") return;
    if ((!this.ready && !this.inspection) || this.frame || this.disposed || !this.active) return;
    this.frame = requestAnimationFrame((time) => this.draw(time));
  }
  private publishFrame() {
    const root = this.elements.atlas;
    root.dataset["atlasGpuTextures"] = String(this.scene.renderer.info.memory.textures);
    root.dataset["atlasGpuGeometries"] = String(this.scene.renderer.info.memory.geometries);
    root.dataset["atlasFrames"] = String(++this.frames);
    if (!this.inspection) for (const [id, volume] of this.volumes) this.showLiveCover(id, volume.group.visible);
  }
  /** Touch the page only when a cover changes hands, not on every frame of a drag. */
  private showLiveCover(id: string, live: boolean) {
    if (this.liveCovers.has(id) === live) return;
    if (live) this.liveCovers.add(id);
    else this.liveCovers.delete(id);
    this.cards.get(id)?.toggleAttribute("data-live-cover", live);
  }
  /** Shrink the books a search has put away. True while any are still going. */
  private advanceLeaving(time: number) {
    if (this.leaving.size === 0) return false;
    for (const [id, book] of this.leaving) {
      const volume = this.volumes.get(id);
      book.started ??= time;
      const progress = Math.min(1, (time - book.started) / LEAVING);
      if (!volume || progress >= 1 || this.inspection) {
        this.leaving.delete(id);
        if (volume) volume.group.visible = false;
        this.rangeKey = "";
        continue;
      }
      const { camera } = this.view;
      volume.group.position.set(
        (book.x - camera.x) / this.unit,
        0,
        (book.y - camera.y / Math.sin(ATLAS.pitch)) / this.unit,
      );
      volume.group.scale.setScalar((book.size / this.unit) * (1 - progress ** 2));
    }
    if (this.leaving.size > 0) return true;
    if (this.pointed) this.raise(this.pointed);
    // Their models can go now that nothing shows them.
    void this.updateVisible().catch(() => {
      if (!this.disposed) this.failed();
    });
    return false;
  }
  private draw(time: number) {
    this.frame = 0;
    if (!this.active || this.disposed) return;
    let moving = this.inspection ? this.drawInspection(time) : false;
    if (this.advanceLeaving(time)) moving = true;
    for (const volume of this.volumes.values()) if (volume.advance(time)) moving = true;
    if (moving) this.stillStale = true;
    if (this.advanceRaised(time)) moving = true;
    if (this.inspection) this.renderHeld(this.inspection);
    else if (this.layered) this.renderRaised();
    else this.scene.render();
    this.publishFrame();
    if (moving) this.request();
  }

  /** Pick a book up a little and straighten it, or put down whichever is raised. */
  raise(id: string | null): void {
    this.pointed = id;
    if (!this.ready || this.disposed || !this.active || this.inspection) return;
    const shown = id !== null && this.leaving.size === 0 && !!this.volumes.get(id)?.group.visible;
    if (!shown && this.raised.empty) return;
    const front = this.raised.frontId;
    this.raised.choose(shown ? id : null);
    if (this.raised.frontId !== front) this.stillStale = true;
    if (shown) this.layered = true;
    this.request();
  }
  /** Draw raised books among the others again. They carry on settling as the table moves. */
  private flatten() {
    if (!this.layered) return;
    this.layered = false;
    this.showLayers(null);
    this.invalidate();
  }
  /** Put the canvas above the faded shelf for as long as it holds only raised books. */
  private showLayers(front: string | null) {
    const { atlas, frozen } = this.elements;
    atlas.toggleAttribute("data-atlas-raised", front !== null);
    // Until the table is live, the printed one stands in for the still picture.
    if (!this.inspection) frozen.hidden = front === null || !atlas.dataset["atlasEngaged"];
    for (const [id, card] of this.cards) card.toggleAttribute("data-raised", id === front);
  }
  private advanceRaised(time: number) {
    if (this.raised.empty) return false;
    const limit = this.pointed ? RAISE_STEP : 1000;
    const passed = Math.min(limit, Math.max(0, time - (this.raisedAt ?? time)));
    const before = this.raised.books;
    const started = this.raisedAt !== null;
    const moving = this.raised.step(passed);
    this.raisedAt = moving ? time : null;
    for (const { id } of before) {
      const volume = this.volumes.get(id);
      if (volume) this.place(volume);
    }
    if (this.raised.empty) {
      this.raisedAt = null;
      this.flatten();
      return false;
    }
    // The first frame only starts the clock.
    return moving || !started;
  }
  private renderRaised() {
    const { renderer } = this.scene;
    const { canvas, frozen, atlas } = this.elements;
    const front = this.raised.frontId;
    const shown = [...this.volumes.values()].filter((volume) => volume.group.visible);
    if (this.stillStale && atlas.dataset["atlasEngaged"]) {
      const poses = shown.map(({ group }) => ({
        group,
        lift: group.position.y,
        scale: group.scale.x,
        turn: group.rotation.y,
      }));
      const raised = new Set(this.raised.books.map((book) => book.id));
      for (const [index, { group, book }] of shown.entries()) {
        group.visible = book.id !== front;
        const position = this.view.layout.positions[raised.has(book.id) ? this.books.indexOf(book) : -1];
        if (!position || !poses[index]) continue;
        group.position.y = position.lift ?? 0;
        group.scale.setScalar(position.scale ?? 1);
        group.rotation.y = position.rotation ?? book.profile.rotation;
      }
      this.scene.render();
      frozen.width = canvas.width;
      frozen.height = canvas.height;
      frozen.getContext("2d")?.drawImage(canvas, 0, 0);
      for (const { group, lift, scale, turn } of poses) {
        group.position.y = lift;
        group.scale.setScalar(scale);
        group.rotation.y = turn;
      }
    }
    this.stillStale = false;
    for (const volume of shown) volume.group.visible = false;
    for (const { id, solid } of this.raised.books) {
      const volume = this.volumes.get(id);
      if (!volume) continue;
      volume.group.visible = true;
      // Each is drawn over the last, with a shadow of its own.
      if (!renderer.autoClear) renderer.clearDepth();
      this.scene.render();
      renderer.autoClear = false;
      if (solid < 1) this.thinner.draw(this.scene, solid);
      volume.group.visible = false;
    }
    renderer.autoClear = true;
    for (const volume of shown) volume.group.visible = true;
    this.showLayers(front);
  }
  /** Forget what was raised, leaving each book where it had got to. */
  private dropRaised() {
    this.raised.clear();
    this.raisedAt = null;
    this.pointed = null;
    this.layered = false;
    this.showLayers(null);
  }

  /**
   * Pick a book up. When its cover is already being shown flat by the time the book is
   * ready, the book takes that cover's place instead of setting out from the table again.
   */
  async inspect(id: string, origin: DOMRect, coverShown: () => boolean): Promise<void> {
    if (this.disposed || this.inspection) return;
    const request = ++this.inspectionGeneration;
    if (this.standing) throw new Error("A printed shelf presents its books");
    await this.sheetPromise;
    if (this.preparing) await this.preparing;
    if (this.disposed || request !== this.inspectionGeneration || !this.elements.dialog.open) return;
    const book = this.books.find((candidate) => candidate.id === id);
    const base = book ? this.baseTexture(book) : null;
    if (!book || !base) return;
    this.requests++;
    const presented = coverShown();
    let volume = this.volumes.get(id);
    const browsingTexture = this.textures.get(this.source(book))?.value ?? base;
    if (!volume) {
      volume = this.scene.createVolume(book, browsingTexture);
      this.place(volume);
    } else if (volume.compact) {
      const old = volume;
      volume = this.scene.createVolume(book, browsingTexture);
      volume.group.position.copy(old.group.position);
      volume.group.quaternion.copy(old.group.quaternion);
      volume.group.scale.copy(old.group.scale);
      old.dispose();
    }
    this.volumes.set(id, volume);
    const bounds = this.elements.stage.getBoundingClientRect();
    const projected = volume.group.position.clone().project(this.scene.camera);
    const pose: Pose = {
      x: bounds.left + ((projected.x + 1) * bounds.width) / 2,
      y: bounds.top + ((1 - projected.y) * bounds.height) / 2,
      centered: 0,
      scale: volume.group.scale.x,
      rotation: volume.group.quaternion.clone(),
    };
    const placement = this.view.layout.positions[this.books.indexOf(book)];
    const table: Pose = {
      x: origin.x + origin.width / 2,
      y: origin.y + origin.height / 2,
      centered: 0,
      scale: placement?.scale ?? 1,
      rotation: new Quaternion().setFromEuler(new Euler(0, placement?.rotation ?? book.profile.rotation, 0)),
    };
    const { canvas, frozen, inspectorCanvas, dialog } = this.elements;
    const others = this.raised.books;
    this.dropRaised();
    for (const { id: other } of others) {
      const lowered = other === id ? undefined : this.volumes.get(other);
      if (lowered) this.place(lowered);
    }
    volume.group.visible = false;
    this.scene.render();
    frozen.width = canvas.width;
    frozen.height = canvas.height;
    frozen.getContext("2d")?.drawImage(canvas, 0, 0);
    frozen.hidden = false;
    for (const candidate of this.volumes.values()) candidate.group.visible = candidate === volume;
    this.inspection = {
      volume,
      browsingTexture,
      from: pose,
      current: { ...pose, rotation: pose.rotation.clone() },
      table,
      phase: presented ? "open" : "opening",
      elapsed: 0,
      drawn: null,
      hold: new AtlasHold(this.slowFor >= SLOW_SPELL),
      resolve: null,
    };
    if (this.blurb?.id === id) volume.setBlurb(this.blurb.words);
    inspectorCanvas.append(canvas);
    this.scene.showGround(false);
    this.resize();
    dialog.toggleAttribute("data-inspector-presented", presented);
    dialog.dataset["inspectorReady"] = "true";
    this.drawInspection(performance.now());
    this.renderHeld(this.inspection);
    // The first picture may have had materials to prepare. The move starts from the next one.
    this.inspection.drawn = null;
    this.invalidate();
    const texture = await this.texture(book.cover.src);
    if (texture && this.inspection?.volume === volume && !this.disposed) {
      volume.setTexture(texture);
      this.invalidate();
    }
  }
  /**
   * Take over from the picture of a standing book, once it has `arrived` where it is held. The
   * live book is made ready behind it and first shown in the same pose.
   */
  async present(id: string, arrived: Promise<unknown>): Promise<void> {
    const book = this.books.find((candidate) => candidate.id === id);
    if (this.disposed || this.inspection || !book) return;
    const request = ++this.inspectionGeneration;
    const wanted = () => !this.disposed && request === this.inspectionGeneration && this.elements.dialog.open;
    const texture = (await this.texture(book.cover.src)) ?? (await this.texture(atlasCoverSource(book.cover, 256)));
    if (this.preparing) await this.preparing;
    if (!texture || !wanted()) return;
    const volume = this.standUp(book, texture);
    if (this.blurb?.id === id) volume.setBlurb(this.blurb.words);
    this.scene.showGround(false);
    this.preparing = this.scene.renderer.compileAsync(this.scene.scene, this.scene.camera);
    await this.preparing;
    this.preparing = null;
    if (!wanted()) return;
    const still: Pose = { x: 0, y: 0, scale: 1, centered: 1, rotation: new Quaternion() };
    const inspection: Inspection = {
      volume,
      browsingTexture: texture,
      from: still,
      current: { ...still, rotation: new Quaternion() },
      table: still,
      phase: "open",
      elapsed: 0,
      drawn: null,
      hold: new AtlasHold(this.slowFor >= SLOW_SPELL),
      resolve: null,
    };
    this.inspection = inspection;
    const { inspectorCanvas, canvas, dialog } = this.elements;
    this.resizeStanding();
    // Its first picture is drawn out of sight, where preparing it holds nothing up.
    this.drawInspection(performance.now());
    this.renderHeld(inspection);
    await arrived;
    if (!wanted()) {
      if (this.inspection === inspection) this.finishInspection();
      return;
    }
    inspection.hold = new AtlasHold(this.slowFor >= SLOW_SPELL);
    inspectorCanvas.append(canvas);
    this.resizeStanding();
    this.drawInspection(performance.now());
    this.renderHeld(inspection);
    this.publishFrame();
    inspection.drawn = null;
    dialog.toggleAttribute("data-inspector-presented", true);
    dialog.dataset["inspectorReady"] = "true";
    this.invalidate();
  }
  /** Only the last book opened is kept, ready to be opened again. */
  private standUp(book: AtlasBook, texture: AtlasTexture) {
    const { kept } = this;
    if (kept?.print === texture.texture) {
      kept.group.visible = true;
      return kept;
    }
    // Made before the last one goes, so that the shaders they share are never without a user.
    const volume = this.scene.createVolume(book, texture);
    this.kept = volume;
    if (kept) {
      const { print } = kept;
      kept.dispose();
      print?.dispose();
      for (const [source, entry] of this.textures) if (entry.value?.texture === print) this.textures.delete(source);
    }
    return volume;
  }
  /** Print what the catalogue knows about a book on its back, now or when it is picked up. */
  describe(id: string, words: AtlasBlurb): void {
    this.blurb = { id, words };
    if (this.inspection?.volume.book.id !== id) return;
    this.inspection.volume.setBlurb(words);
    this.invalidate();
  }
  private renderHeld({ volume, current }: Inspection) {
    const { x, y } = this.window;
    this.scene.renderHeld(volume, current.centered, { x: current.x - x, y: current.y - y });
  }
  /** An idle drift is only worth drawing on a machine that can draw it smoothly. */
  private watchPace({ drawn, hold }: Inspection, time: number) {
    if (this.slowFor >= SLOW_SPELL || drawn === null) return;
    // One long gap, such as a hidden tab, is not a slow spell.
    this.slowFor = time - drawn > SLOW_FRAME ? this.slowFor + Math.min(250, time - drawn) : 0;
    if (this.slowFor >= SLOW_SPELL) hold.quieten();
  }
  private drawInspection(time: number) {
    const state = this.inspection;
    if (!state) return false;
    const bounds = this.elements.anchor.getBoundingClientRect();
    const profile = state.volume.book.profile;
    // A frame that took too long slows the book for that moment. It must never jump ahead.
    const passed = Math.min(MAX_STEP, Math.max(0, time - (state.drawn ?? time)));
    this.watchPace(state, time);
    state.elapsed += passed;
    state.drawn = time;
    if (passed > 0) state.hold.step(passed);
    const held = state.hold.pose();
    const target: Pose =
      state.phase === "closing" || state.phase === "landed"
        ? state.table
        : {
            x: bounds.x + bounds.width / 2,
            y: bounds.y + bounds.height * (0.5 - held.float),
            centered: 1,
            scale: heldScale(profile, bounds) / this.unit,
            rotation: facing(held),
          };
    const progress =
      state.phase === "open" || state.phase === "landed" ? 1 : Math.min(1, state.elapsed / ATLAS.pickupDuration);
    const eased = 1 - Math.pow(1 - progress, 3);
    const pose = state.current;
    pose.x = state.from.x + (target.x - state.from.x) * eased;
    pose.y = state.from.y + (target.y - state.from.y) * eased;
    pose.scale = state.from.scale + (target.scale - state.from.scale) * eased;
    pose.centered = state.from.centered + (target.centered - state.from.centered) * eased;
    pose.rotation.copy(state.from.rotation).slerp(target.rotation, eased);
    holdBook(
      state.volume.group,
      profile,
      {
        ...pose,
        x: pose.x - this.window.x - this.window.width / 2,
        y: pose.y - this.window.y - this.window.height / 2,
      },
      this.unit,
    );
    if (progress === 1) {
      if (state.phase === "closing") {
        state.phase = "landed";
        state.resolve?.();
        return false;
      }
      if (state.phase === "opening") state.phase = "open";
      // A book in the hand is never quite still, unless drawing it is too slow for that.
      return state.phase === "open" && !state.hold.still;
    }
    return true;
  }
  private get hold() {
    const phase = this.inspection?.phase;
    return phase === "opening" || phase === "open" ? this.inspection?.hold : undefined;
  }
  /** Take hold of the open book. False when there is no book ready to be held. */
  grab(): boolean {
    this.hold?.grab();
    return !!this.hold;
  }
  /** Turn the held book by a drag in CSS pixels. Its cover keeps pace with the pointer. */
  drag(x: number, y: number): void {
    const state = this.inspection;
    if (!state || !this.hold) return;
    const across = state.volume.book.profile.width * state.current.scale * this.unit;
    const turn = DRAG_TURN / Math.max(120, across);
    this.hold.turn(x * turn, y * turn * 0.8);
    this.invalidate();
  }
  /** Let go, and the book swings back to where it was. */
  release(): void {
    this.hold?.release();
    this.invalidate();
  }
  /** Turn the book a step, in radians, and leave it there. */
  rotate(x: number, y: number): void {
    this.hold?.place(x, y);
    this.invalidate();
  }
  refreshInspection(): void {
    if (this.standing) this.resizeStanding();
    else if (this.inspection) this.invalidate();
  }
  resetRotation(): void {
    this.hold?.home();
    this.invalidate();
  }
  closeInspection(animate = true): Promise<void> {
    this.inspectionGeneration++;
    const state = this.inspection;
    if (!state) return Promise.resolve();
    if (this.standing) {
      // The last picture stays on the canvas while the page puts the book back.
      cancelAnimationFrame(this.frame);
      this.frame = 0;
      state.phase = "landed";
      if (!animate || !this.active) this.finishInspection();
      return Promise.resolve();
    }
    if (!animate || !this.active) {
      this.finishInspection();
      return Promise.resolve();
    }
    if (state.phase === "closing" || state.phase === "landed") return Promise.resolve();
    state.from = { ...state.current, rotation: state.current.rotation.clone() };
    state.phase = "closing";
    state.elapsed = 0;
    state.drawn = null;
    this.invalidate();
    return new Promise((resolve) => {
      state.resolve = resolve;
    });
  }
  /**
   * Hand the table back its canvas. Resizing the drawing buffer costs a frame or
   * two, so the caller waits until nothing else on the page is still moving.
   */
  settleInspection(): void {
    if (this.inspection?.phase === "landed") this.finishInspection();
  }
  private finishInspection() {
    const state = this.inspection;
    if (!state) return;
    this.inspection = null;
    const { canvas, stage, dialog, frozen } = this.elements;
    stage.append(canvas);
    delete dialog.dataset["inspectorReady"];
    dialog.removeAttribute("data-inspector-presented");
    if (this.standing) {
      state.volume.group.visible = false;
      // Nothing is drawn until the next book, so nothing is held for it either.
      if (!this.disposed) this.scene.resize(1, 1, 1, 1);
      return;
    }
    // Inspection geometry is temporary; repeated pickup must not make the fitted table heavier.
    if (!this.disposed) {
      const restored = this.scene.createVolume(state.volume.book, state.browsingTexture, true);
      this.volumes.set(state.volume.book.id, restored);
      state.volume.dispose();
    }
    for (const volume of this.volumes.values()) {
      volume.group.visible = true;
      this.place(volume);
    }
    const source = state.volume.book.cover.src;
    const entry = this.textures.get(source);
    if (entry && entry.value?.texture !== state.browsingTexture.texture) {
      entry.value?.texture.dispose();
      // Deleting a pending entry also makes its eventual load dispose itself.
      this.textures.delete(source);
    }
    this.scene.showGround(true);
    this.rangeKey = "";
    if (!this.disposed) {
      this.resize();
      this.scene.render();
      this.publishFrame();
    }
    frozen.hidden = true;
    state.resolve?.();
    this.evict();
  }
  suspend(suspended: boolean): void {
    this.active = !suspended;
    if (suspended) {
      if (!this.raised.empty) {
        this.dropRaised();
        for (const volume of this.volumes.values()) this.place(volume);
      }
      if (this.inspection?.phase === "closing" || this.inspection?.phase === "landed") this.finishInspection();
      cancelAnimationFrame(this.frame);
      this.frame = 0;
    } else {
      this.resize();
      this.invalidate();
    }
  }
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.inspectionGeneration++;
    this.requests++;
    this.finishInspection();
    this.dropRaised();
    cancelAnimationFrame(this.frame);
    const release = () => {
      for (const volume of this.volumes.values()) volume.dispose();
      this.rehearsal?.dispose();
      this.kept?.dispose();
      for (const texture of this.textures.values()) texture.value?.texture.dispose();
      this.sheet?.texture.dispose();
      this.volumes.clear();
      this.textures.clear();
      this.baseTextures.clear();
      this.thinner.dispose();
      this.scene.dispose();
      return undefined;
    };
    if (this.preparing) void this.preparing.then(release, release);
    else release();
    delete this.elements.atlas.dataset["atlasReady"];
    for (const id of [...this.liveCovers]) this.showLiveCover(id, false);
  }
}
