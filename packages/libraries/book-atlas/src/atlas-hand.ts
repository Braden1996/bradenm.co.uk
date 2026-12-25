import {
  type DirectionalLight,
  Euler,
  Mesh,
  type Object3D,
  type OrthographicCamera,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  Vector2,
  Vector3,
} from "three";

import { ATLAS, type AtlasBook } from "@bradenm/bookshelf/atlas-layout";

/** How far away a held book is viewed from, as a multiple of its height. */
const VIEW_DISTANCE = 3.4;
/** On the table the view is orthographic. This is close enough to it that the change does not show. */
const FLATTEST = 0.03;
/** Where the key light stands on the table, from the point it lights. */
const TABLE_KEY = new Vector3(-9, 13, -12);
/** Where it stands for a held book, in the reader's own directions: left, up and towards them. */
const HAND_KEY = new Vector3(-8.5, 11, 12.5);

const OUTWARD = new Vector3(0, 0, 1);

/** The way a book faces a reader looking straight at it, turned and tipped by this much. */
export function facing({ yaw, pitch }: { yaw: number; pitch: number }): Quaternion {
  const rotation = new Quaternion().setFromEuler(new Euler(Math.PI / 2 - ATLAS.pitch + pitch, 0, 0));
  rotation.premultiply(
    new Quaternion().setFromAxisAngle(new Vector3(0, Math.cos(ATLAS.pitch), -Math.sin(ATLAS.pitch)), yaw),
  );
  return rotation;
}

/** Where a book is held: its middle in pixels from the middle of the view, and world units to one of its own. */
export interface AtlasGrip {
  x: number;
  y: number;
  scale: number;
  centered: number;
  rotation: Quaternion;
}

export function holdBook(book: Object3D, { depth }: AtlasBook["profile"], grip: AtlasGrip, unit: number): void {
  book.scale.setScalar(grip.scale);
  book.quaternion.copy(grip.rotation);
  // Moving in the plane of the screen keeps every book the same distance from the reader.
  const rise = -grip.y / unit;
  book.position.set(grip.x / unit, rise * Math.cos(ATLAS.pitch), -rise * Math.sin(ATLAS.pitch));
  // Table models pivot at the bottom board. Held ones are centred on the physical
  // volume, including its thickness, and blend back to the table's pivot.
  book.position.sub(
    new Vector3(0, (depth + 0.006) / 2, 0).applyQuaternion(grip.rotation).multiplyScalar(grip.scale * grip.centered),
  );
}

const shadowVertex = `uniform float span; varying vec2 at;
void main(){at=position.xy*span;gl_Position=projectionMatrix*modelViewMatrix*vec4(position.xy,0.0,1.0);}`;
// The blur of a box has a closed form, so a soft shadow costs one quad and no passes.
const shadowFragment = `uniform vec2 extent; uniform float strength; varying vec2 at;
float edge(float x){x*=1.7;return x/sqrt(1.0+x*x)*0.5+0.5;}
float box(vec2 p,float blur){
  vec2 low=(p+extent)/blur; vec2 high=(p-extent)/blur;
  return (edge(low.x)-edge(high.x))*(edge(low.y)-edge(high.y));
}
void main(){
  float reach=length(extent);
  float shade=box(at,reach*0.12)*0.55+box(at+vec2(0.0,reach*0.12),reach*0.34)*0.6;
  float fade=1.0-smoothstep(1.7,2.2,max(abs(at.x)/reach,abs(at.y)/reach));
  gl_FragColor=vec4(0.10,0.075,0.05,shade*fade*strength);
}`;

/** How one book held up to the reader is seen: its perspective, its key light and the shadow behind it. */
export class AtlasHand {
  readonly camera: PerspectiveCamera = new PerspectiveCamera();
  readonly shadow: Mesh<PlaneGeometry, ShaderMaterial>;
  private readonly extent = new Vector2(1, 1);
  private readonly strength = { value: 0 };
  private readonly span = { value: 1 };
  private readonly right = new Vector3();
  private readonly up = new Vector3();
  private readonly back = new Vector3();
  private readonly axis = new Vector3();
  private readonly spin = new Quaternion();

  constructor() {
    this.shadow = new Mesh(
      new PlaneGeometry(1, 1),
      new ShaderMaterial({
        uniforms: { extent: { value: this.extent }, strength: this.strength, span: this.span },
        vertexShader: shadowVertex,
        fragmentShader: shadowFragment,
        transparent: true,
        depthWrite: false,
      }),
    );
    this.shadow.renderOrder = -1;
    this.shadow.frustumCulled = false;
    this.shadow.visible = false;
  }

  /**
   * Set the view for a book whose middle is `at`, measured on the plane through the world's
   * origin. The vanishing point stays on the book wherever it is on the screen.
   */
  frame(
    table: OrthographicCamera,
    book: Object3D,
    profile: AtlasBook["profile"],
    closeness: number,
    at: { x: number; y: number; width: number; height: number },
  ): void {
    table.updateMatrixWorld();
    table.matrixWorld.extractBasis(this.right, this.up, this.back);
    const size = profile.height * book.scale.x;
    const distance = (size * VIEW_DISTANCE) / Math.max(FLATTEST, closeness);
    const { camera } = this;
    camera.position
      .set(0, 0, 0)
      .addScaledVector(this.right, at.x)
      .addScaledVector(this.up, at.y)
      .addScaledVector(this.back, distance);
    camera.quaternion.copy(table.quaternion);
    const near = Math.max(distance * 0.02, distance - size * 2);
    const far = distance + size * 3;
    const scale = near / distance;
    camera.projectionMatrix.makePerspective(
      (-at.width / 2 - at.x) * scale,
      (at.width / 2 - at.x) * scale,
      (at.height / 2 - at.y) * scale,
      (-at.height / 2 - at.y) * scale,
      near,
      far,
      camera.coordinateSystem,
    );
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();

    // The shadow falls on nothing in particular, a little behind and below, in the book's outline.
    const edges = [
      new Vector3(profile.width, 0, 0),
      new Vector3(0, profile.depth, 0),
      new Vector3(0, 0, profile.height),
    ].map((edge) => edge.applyQuaternion(book.quaternion).multiplyScalar(book.scale.x * 0.5));
    // It leans with the book: the outline is measured along the way its height runs on the screen.
    const height = edges[2] ?? this.up;
    const lean = Math.atan2(-height.dot(this.right), height.dot(this.up));
    const upright = Math.abs(lean) > Math.PI / 2 ? lean - Math.sign(lean) * Math.PI : lean;
    const along = this.right.clone().multiplyScalar(Math.cos(upright)).addScaledVector(this.up, Math.sin(upright));
    const above = this.up.clone().multiplyScalar(Math.cos(upright)).addScaledVector(this.right, -Math.sin(upright));
    const outline = (axis: Vector3) => edges.reduce((sum, edge) => sum + Math.abs(edge.dot(axis)), 0);
    this.extent.set(outline(along) * 0.97, outline(above) * 0.97);
    this.strength.value = 0.42 * closeness;
    this.span.value = this.extent.length() * 4.4;
    this.shadow.scale.setScalar(this.span.value);
    this.shadow.quaternion.copy(table.quaternion).multiply(this.spin.setFromAxisAngle(OUTWARD, upright));
    this.shadow.position
      .set(0, 0, 0)
      .addScaledVector(this.right, at.x + size * 0.025)
      .addScaledVector(this.up, at.y - size * 0.05)
      .addScaledVector(this.back, -size * 0.55);
  }

  light(table: OrthographicCamera, light: DirectionalLight, middle: Vector3, reach: number, closeness: number): void {
    table.matrixWorld.extractBasis(this.right, this.up, this.back);
    const held = this.axis
      .set(0, 0, 0)
      .addScaledVector(this.right, HAND_KEY.x)
      .addScaledVector(this.up, HAND_KEY.y)
      .addScaledVector(this.back, HAND_KEY.z);
    light.position.copy(TABLE_KEY).lerp(held, closeness).setLength(20).add(middle);
    light.target.position.copy(middle);
    const { camera } = light.shadow;
    camera.left = -reach * 1.1;
    camera.right = reach * 1.1;
    camera.top = reach * 1.1;
    camera.bottom = -reach * 1.1;
    camera.near = 20 - reach * 1.4;
    camera.far = 20 + reach * 1.4;
    camera.updateProjectionMatrix();
  }

  dispose(): void {
    this.shadow.geometry.dispose();
    this.shadow.material.dispose();
  }
}
