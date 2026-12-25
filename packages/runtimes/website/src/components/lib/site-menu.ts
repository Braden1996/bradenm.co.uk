import { paperWashAccents, paperWashTints } from "@bradenm/paper/accents";

import type { IconicIconName } from "../../icons/iconic";

export interface SiteMenuRoom {
  href: string;
  label: string;
  pigments: readonly [string, string];
}

export interface SiteMenuPlace {
  href: string;
  /** Its mark, which stands for the name on a phone. An address speaks for itself. */
  icon?: IconicIconName;
  label: string;
}

/** The rooms of the site, in the order they are worth visiting. */
export const siteMenuRooms: readonly SiteMenuRoom[] = [
  { href: "/", label: "About", pigments: [paperWashAccents.green, paperWashTints.mint] },
  {
    href: "/bookshelf",
    label: "Bookshelf",
    pigments: [paperWashAccents.blue, paperWashTints.slate],
  },
];

/** Everywhere else Braden is, in full — the list Connect unfolds. */
export const siteMenuPlaces: readonly SiteMenuPlace[] = [
  {
    href: "https://www.linkedin.com/in/braden-marshall/",
    icon: "linkedin",
    label: "LinkedIn",
  },
  { href: "https://x.com/SirBraden1996", icon: "x", label: "X" },
  { href: "https://github.com/Braden1996", icon: "github", label: "GitHub" },
  { href: "https://steamcommunity.com/id/Braden1996", icon: "steam", label: "Steam" },
  { href: "mailto:me@bradenm.co.uk", label: "Email" },
];

/** One leading slash, no trailing one: "/bookshelf/" and "/bookshelf" are one tab. */
export function normaliseMenuPath(path: string) {
  const trimmed = path.replace(/\/+$/, "");

  return trimmed === "" ? "/" : trimmed;
}
