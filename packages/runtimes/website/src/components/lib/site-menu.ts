import { paperWashAccents, paperWashTints } from "@bradenm/paper/accents";

import type { IconicIconName } from "../../icons/iconic";

export interface SiteMenuRoom {
  href: string;
  label: string;
  pigments: readonly [string, string];
}

export interface SiteMenuPlace {
  href: string;
  /** Who Braden is there, written beside the name where there is room for it. */
  handle: string;
  icon: IconicIconName;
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
    handle: "braden-marshall",
    href: "https://www.linkedin.com/in/braden-marshall/",
    icon: "linkedin",
    label: "LinkedIn",
  },
  { handle: "@SirBraden1996", href: "https://x.com/SirBraden1996", icon: "x", label: "X" },
  { handle: "Braden1996", href: "https://github.com/Braden1996", icon: "github", label: "GitHub" },
  { handle: "Braden1996", href: "https://steamcommunity.com/id/Braden1996", icon: "steam", label: "Steam" },
  { handle: "me@bradenm.co.uk", href: "mailto:me@bradenm.co.uk", icon: "mail", label: "Email" },
];

/** One leading slash, no trailing one: "/bookshelf/" and "/bookshelf" are one tab. */
export function normaliseMenuPath(path: string) {
  const trimmed = path.replace(/\/+$/, "");

  return trimmed === "" ? "/" : trimmed;
}
