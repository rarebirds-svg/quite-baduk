/**
 * Programmatic access to design tokens for places where Tailwind utilities
 * are not reachable (e.g. SVG inline attributes in Board, image generation).
 *
 * UI should prefer Tailwind classes; only use these constants when necessary.
 */

export const tokens = {
  light: {
    paper: "rgb(248 249 246)",
    "paper-deep": "rgb(237 241 235)",
    ink: "rgb(36 42 40)",
    "ink-mute": "rgb(94 104 100)",
    "ink-soft": "rgb(132 142 137)",
    "ink-faint": "rgb(200 208 202)",
    accent: "rgb(58 106 92)",
    danger: "rgb(168 58 48)",
    gold: "rgb(138 102 28)",
    moss: "rgb(46 92 66)",
    "stone-black": "rgb(15 13 12)",
    "stone-white": "rgb(250 248 242)",
  },
  dark: {
    paper: "rgb(30 33 32)",
    "paper-deep": "rgb(40 44 42)",
    ink: "rgb(230 235 231)",
    "ink-mute": "rgb(152 162 157)",
    "ink-soft": "rgb(118 128 123)",
    "ink-faint": "rgb(76 84 80)",
    accent: "rgb(126 178 160)",
    danger: "rgb(226 124 112)",
    gold: "rgb(217 166 72)",
    moss: "rgb(116 164 132)",
    "stone-black": "rgb(15 13 12)",
    "stone-white": "rgb(250 248 242)",
  },
} as const;

export const motion = {
  base: "150ms ease-out",
  stone: "300ms cubic-bezier(.2,.7,.2,1)",
  page: "200ms ease-out",
} as const;

export type TokenName = keyof typeof tokens.light;
