import {
  BackSide,
  Color,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
} from "three";

import { ATLAS } from "@bradenm/bookshelf/atlas-layout";

/** A lit panel: which way it hangs from the book, its size, and how bright it is. */
interface Panel {
  from: [number, number, number];
  width: number;
  height: number;
  colour: number;
  brightness: number;
}

// Directions are the reader's: x to the right, y up, z towards them.
const PANELS: Panel[] = [
  // A tall window over the reader's left shoulder, in panes so its reflection has a shape.
  ...[-1, 0, 1].flatMap((row) =>
    [-1, 1].map((column): Panel => ({
      from: [-8.4 + column * 1.25, 4.2 + row * 2.5, 6.2 + column * 1.1],
      width: 2.7,
      height: 2.2,
      colour: 0xfff6e8,
      brightness: 3.6,
    })),
  ),
  // A narrow lamp on the right, which draws a line down the fore-edge and the spine as they turn.
  { from: [9.4, 1.4, 1.6], width: 1.3, height: 10, colour: 0xffe9cf, brightness: 4 },
  // A dim ceiling, seen by covers lying on the table.
  { from: [0, 10, 1], width: 13, height: 9, colour: 0xfffaf2, brightness: 1.5 },
];

/** The room a book is reflected in, drawn once into an environment map. */
export function createStudio(): { scene: Scene; dispose: () => void } {
  const scene = new Scene();
  const room = new Group();
  // Turn the room to face the way the camera looks down at the table.
  room.rotation.x = -ATLAS.pitch;
  const walls = new Mesh(
    new SphereGeometry(20, 32, 24),
    new ShaderMaterial({
      side: BackSide,
      depthWrite: false,
      uniforms: { above: { value: new Color(0xf4ece0) }, below: { value: new Color(0x8d7a63) } },
      vertexShader:
        "varying vec3 at; void main(){at=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}",
      fragmentShader: `uniform vec3 above; uniform vec3 below; varying vec3 at;
void main(){gl_FragColor=vec4(mix(below*0.55,above*1.05,smoothstep(-0.7,0.8,normalize(at).y)),1.0);}`,
    }),
  );
  room.add(walls);
  const middle = new Vector3();
  const panels = PANELS.map(({ from, width, height, colour, brightness }) => {
    const panel = new Mesh(
      new PlaneGeometry(width, height),
      new MeshBasicMaterial({ color: new Color(colour).multiplyScalar(brightness), side: DoubleSide }),
    );
    panel.position.set(...from);
    panel.lookAt(middle);
    room.add(panel);
    return panel;
  });
  scene.add(room);
  return {
    scene,
    dispose: () => {
      for (const { geometry, material } of [walls, ...panels]) {
        geometry.dispose();
        material.dispose();
      }
    },
  };
}
