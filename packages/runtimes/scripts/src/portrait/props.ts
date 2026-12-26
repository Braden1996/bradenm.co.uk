import path from "node:path";

import sharp from "sharp";

import { replaceFile } from "../command-line/files";
import { PACKED } from "./places";

const SUPPORT = `
  <svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800" viewBox="0 0 1200 800">
    <rect width="1200" height="800" fill="black" />
    <g fill="white" stroke="white" stroke-linecap="round" stroke-linejoin="round">
      <path
        d="M610 800 L615 710 C620 680 631 656 648 646 C639 625 647 607 668 602
           C684 596 699 607 706 619 C718 607 740 611 751 629
           C768 625 787 637 790 655 C809 661 820 680 816 704 L805 800 Z"
        stroke-width="8"
      />
      <path d="M681 690 L644 554" fill="none" stroke-width="12" />
      <path d="M760 710 L800 560" fill="none" stroke-width="15" />
      <ellipse cx="803" cy="553" rx="8" ry="13" transform="rotate(18 803 553)" />
    </g>
  </svg>
`;

/** The cup and its spoons never move, so one drawn matte holds them steady through the whole loop. */
export async function drawProps(): Promise<void> {
  const png = await sharp(Buffer.from(SUPPORT)).grayscale().png({ compressionLevel: 9 }).toBuffer();
  await replaceFile(path.join(PACKED, "prop-support.png"), png);
  console.log(`Wrote prop-support.png (${png.length} bytes)`);
}
