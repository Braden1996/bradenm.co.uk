import { ATLAS } from "@bradenm/bookshelf/atlas-layout";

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
