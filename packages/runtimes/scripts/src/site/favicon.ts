import { writeFile } from "node:fs/promises";
import path from "node:path";

import sharp from "sharp";

import { paperWashAccents } from "@bradenm/paper/accents";
import { SIGNATURE_STROKES } from "@bradenm/signature/strokes";

import { paths } from "../command-line/paths";

/*
 * The site's mark: the B of the signature, cut out against the portrait's two painted
 * blocks. It is drawn from the same pen movements that sign the letter, only heavier,
 * so it still reads as a B at sixteen pixels.
 */
const [bowl, stem, rest] = SIGNATURE_STROKES;
// The last movement runs on into the next letter; the mark lifts the pen before it does.
const pen = [bowl.d, stem.d, rest.d.slice(0, rest.d.lastIndexOf("C"))].map((d) => `<path d="${d.trim()}"/>`).join("");

function mark(radius: number) {
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 64 64">
<title>Braden Marshall</title>
<defs><clipPath id="sheet"><rect width="64" height="64" rx="${radius}"/></clipPath><g id="b" fill="none" stroke-linecap="round" stroke-linejoin="round">${pen}</g></defs>
<g clip-path="url(#sheet)">
<rect width="64" height="64" fill="#f7f1e3"/>
<path fill="${paperWashAccents.green}" d="M6.6 8.2c4.4-.5 9.600-.3 14.100-.500.300 14.200-.200 27.900.200 41.900-4.800.600-9.500.200-14.200.500-.500-13.800.200-27.900-.100-41.900Z"/>
<path fill="${paperWashAccents.blue}" d="M27.200 13.600c10.100-.600 20.200-.200 30.300-.700.400 14.300-.200 28.300.200 42.600-10.100.500-20.200.100-30.300.600-.500-14.100.100-28.300-.200-42.500Z"/>
<g transform="translate(-29.6 -16.6) scale(.307)">
<use href="#b" xlink:href="#b" stroke="#f7f1e3" stroke-width="29"/>
<use href="#b" xlink:href="#b" stroke="#2a241c" stroke-width="17"/>
</g></g></svg>
`;
}

/** An .ico that simply holds PNG images, which every browser that still asks for one accepts. */
function ico(images: { size: number; bytes: Buffer }[]) {
  const header = Buffer.alloc(6 + images.length * 16);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  for (const [index, { size, bytes }] of images.entries()) {
    const entry = 6 + index * 16;
    header.writeUInt8(size, entry);
    header.writeUInt8(size, entry + 1);
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(bytes.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += bytes.length;
  }
  return Buffer.concat([header, ...images.map(({ bytes }) => bytes)]);
}

const png = (svg: string, size: number) =>
  sharp(Buffer.from(svg), { density: 600 }).resize(size, size).png({ compressionLevel: 9 }).toBuffer();

export async function drawFavicon(): Promise<void> {
  const rounded = mark(14);
  await writeFile(path.join(paths.public, "favicon.svg"), rounded);
  // The phone rounds the corners of a home-screen icon itself.
  await writeFile(path.join(paths.public, "apple-touch-icon.png"), await png(mark(0), 180));
  const sizes = await Promise.all([16, 32, 48].map(async (size) => ({ size, bytes: await png(rounded, size) })));
  await writeFile(path.join(paths.public, "favicon.ico"), ico(sizes));
  console.log("Drew favicon.svg, favicon.ico and apple-touch-icon.png.");
}
