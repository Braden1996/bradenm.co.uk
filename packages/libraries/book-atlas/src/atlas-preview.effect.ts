import { ATLAS } from "@bradenm/bookshelf/atlas-layout";
import { SHELF, SHELF_SLOT, shelfStance } from "@bradenm/bookshelf/atlas-shelf";

import { facing, holdBook } from "./atlas-hand";
import { AtlasScene, loadAtlasTexture, type AtlasVolume } from "./atlas-scene";

const canvas = document.createElement("canvas");
document.body.append(canvas);
const scene = new AtlasScene(canvas, false);
scene.resize(640, 640, 640 / ATLAS.sprite, 1, true);
let previous: AtlasVolume | null = null;

window.renderAtlasPreview = async (book) => {
  const texture = book.cover.src ? await loadAtlasTexture(book.cover.src) : null;
  const volume = scene.createVolume(book, texture, true);
  // The last book goes only once this one is made: a shader with no user is thrown away.
  previous?.dispose();
  previous = volume;
  await scene.renderer.compileAsync(scene.scene, scene.camera);
  scene.render();
  const url = canvas.toDataURL("image/png");
  texture?.texture.dispose();
  return url;
};

/** Drawn larger than it is kept, so lettering and edges are smoothed as it is brought down. */
const FINE = 2;
const UNIT = 100;
let shelf: AtlasScene | null = null;
let standing: AtlasVolume | null = null;

/** One book standing on a phone's shelf, exactly as the live book is first drawn in its place. */
window.renderShelfPrint = async (book) => {
  if (!shelf) {
    shelf = new AtlasScene(document.createElement("canvas"), false);
    shelf.showGround(false);
    shelf.resize(SHELF.pixels.width, SHELF.pixels.height, UNIT, FINE, true);
  }
  const { renderer } = shelf;
  const texture = book.cover.src ? await loadAtlasTexture(book.cover.src) : null;
  const volume = shelf.createVolume(book, texture);
  standing?.dispose();
  standing = volume;
  const stance = shelfStance(book.profile, SHELF_SLOT);
  const { width, height } = SHELF.pixels;
  const focus = {
    x: SHELF.bleed.side * SHELF_SLOT + stance.x,
    y: height - SHELF.bleed.bottom * SHELF_SLOT - stance.rise,
  };
  holdBook(
    volume.group,
    book.profile,
    {
      x: focus.x - width / 2,
      y: focus.y - height / 2,
      scale: stance.scale / UNIT,
      centered: 1,
      rotation: facing(SHELF),
    },
    UNIT,
  );
  shelf.renderHeld(volume, 1, focus);
  const url = renderer.domElement.toDataURL("image/png");
  texture?.texture.dispose();
  return url;
};
