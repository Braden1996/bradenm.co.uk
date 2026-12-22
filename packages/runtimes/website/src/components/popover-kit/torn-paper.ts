import { generatedAsset } from "@bradenm/paper-images/generated-asset";
import { fbm2 } from "@bradenm/paper/noise";

const round = (value: number) => Number(value.toFixed(2));

/** A torn line that meets itself again after `period`, in a long sway with fibres along it. */
function tornLine(period: number, seed: number, sway: number, fibre: number) {
  return (position: number) => {
    const angle = (position / period) * 2 * Math.PI;
    const long = fbm2(Math.cos(angle) * 2.4 + 9, Math.sin(angle) * 2.4 + 9, 3, seed) - 0.5;
    const short = fbm2(Math.cos(angle) * (period / 11) + 60, Math.sin(angle) * (period / 11) + 60, 2, seed + 5) - 0.5;
    return long * sway * 2 + short * fibre * 2;
  };
}

function svg(width: number, height: number, path: string) {
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none"><path fill-rule="evenodd" d="${path}"/></svg>`,
  );
}

/** The bottom edge of a scrap: `spread` shows the bare fibres left behind the printed face. */
function scrapEdge(spread: number) {
  const width = 480;
  const height = 10;
  const line = tornLine(width, 71, 2.6, 1.1);
  const fibres = tornLine(width, 119, 1.2, 1.3);
  const points = Array.from({ length: width / 2 + 1 }, (_, index) => {
    const x = index * 2;
    return `${x} ${round(5.2 + line(x) + (spread ? spread + fibres(x) : 0))}`;
  });
  return svg(width, height, `M0 0H${width}L${points.toReversed().join(" ")}Z`);
}

/**
 * The binding edge of a page pulled off its spiral. Each hole is punched clean, and the
 * strip between it and the edge has given way in its own fashion, or not at all.
 */
function bindingEdge(spread: number) {
  const width = 24;
  const pitch = 60;
  const holes = 6;
  const height = pitch * holes;
  const line = tornLine(height, 203, 1.4, 0.9);
  const fibres = tornLine(height, 311, 0.7, 0.8);
  const edge = (y: number) => 4 + line(y) - (spread ? spread + Math.abs(fibres(y)) : 0);
  // How wide each hole's strip has torn open. None at zero.
  const tears = [5.5, 0, 7.5, 3.2, 0, 6.4];
  const points: string[] = [];
  for (let y = 0; y <= height; y += 1.5) {
    const hole = Math.floor(y / pitch) % holes;
    const offset = y - (hole * pitch + pitch / 2);
    const tear = Math.max(0, (tears[hole] ?? 0) - spread);
    const open = tear > 0 && Math.abs(offset + 1) < tear;
    points.push(`${round(open ? 15 - Math.abs(offset + 1) * 0.35 : edge(y))} ${y}`);
  }
  const radius = 4.4 - spread * 0.35;
  const punched = Array.from({ length: holes }, (_, hole) => {
    const y = hole * pitch + pitch / 2;
    return `M${17 - radius} ${y}a${radius} ${radius * 1.05} 0 1 0 ${radius * 2} 0a${radius} ${radius * 1.05} 0 1 0 ${-radius * 2} 0Z`;
  });
  return svg(width, height, `M${width} 0L${points.join(" ")}H${width}Z${punched.join("")}`);
}

/** Masks for the printed face of the paper, and for the paler torn core that shows behind it. */
export const tornPaper = {
  scrap: generatedAsset("paper-scrap.svg", scrapEdge(0), "image/svg+xml"),
  scrapCore: generatedAsset("paper-scrap-core.svg", scrapEdge(1.3), "image/svg+xml"),
  binding: generatedAsset("paper-binding.svg", bindingEdge(0), "image/svg+xml"),
  bindingCore: generatedAsset("paper-binding-core.svg", bindingEdge(1.2), "image/svg+xml"),
};
