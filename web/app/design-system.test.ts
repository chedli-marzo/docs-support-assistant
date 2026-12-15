// Spec 045: the design tokens and the classes that use them. jsdom applies no stylesheet, so these
// tests read the files as text. What only a browser shows is checked by hand (spec 045, plan step 8).
import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";

/** Spec 045's colour tokens. */
const TOKENS = {
  background: "#f8fafc",
  foreground: "#0f172a",
  card: "#ffffff",
  popover: "#ffffff",
  "card-foreground": "#0f172a",
  primary: "#2563eb",
  "primary-hover": "#1d4ed8",
  "primary-foreground": "#ffffff",
  secondary: "#f1f5f9",
  muted: "#f1f5f9",
  "secondary-foreground": "#334155",
  "muted-foreground": "#475569",
  accent: "#eff6ff",
  "accent-foreground": "#1e40af",
  destructive: "#dc2626",
  border: "#e2e8f0",
  input: "#64748b",
  ring: "#2563eb",
  success: "#166534",
  "success-bg": "#dcfce7",
  warning: "#92400e",
  "warning-bg": "#fef3c7",
};

/** Each colour used for text, with the backgrounds it is meant for. */
const TEXT_ON: [text: string, backgrounds: string[]][] = [
  ["foreground", ["background"]],
  ["card-foreground", ["card"]],
  ["primary", ["background", "card"]],
  ["primary-foreground", ["primary", "primary-hover"]],
  ["secondary-foreground", ["secondary"]],
  ["muted-foreground", ["background", "card", "muted", "accent"]],
  ["accent-foreground", ["accent"]],
  ["destructive", ["background", "card"]],
  ["success", ["success-bg"]],
  ["warning", ["warning-bg"]],
];

/** Colours that must stand out from the page, though they are not text: the focus ring and input borders. */
const EDGES = ["ring", "input"];

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const css = () => read("./globals.css");

/** The colour variables in globals.css, as { name: "#rrggbb" }. */
function cssColours(): Record<string, string> {
  return Object.fromEntries(
    [...css().matchAll(/^\s*--([\w-]+):\s*(#[0-9a-f]{6});/gim)].map(([, name, hex]) => [name, hex.toLowerCase()]),
  );
}

/** Every class name and other word in the pages and components, with its file. */
function words(): { file: string; word: string }[] {
  return ["./", "../components/"].flatMap((folder) =>
    readdirSync(new URL(folder, import.meta.url), { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".tsx") && !file.endsWith(".test.tsx"))
      .flatMap((file) => (read(folder + file).match(/[^\s"'`]+/g) ?? []).map((word) => ({ file, word }))),
  );
}

/** WCAG's contrast ratio between two colours, from 1 to 21. */
function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

/** WCAG's relative luminance of an "#rrggbb" colour. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5]
    .map((start) => parseInt(hex.slice(start, start + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// AC1
test.fails("globals.css holds the design tokens", () => {
  expect(cssColours()).toMatchObject(TOKENS);
  // Each token is also a Tailwind colour, so bg-primary and the like exist.
  for (const name of Object.keys(TOKENS)) expect(css()).toContain(`--color-${name}: var(--${name});`);
  expect(css()).toContain("--radius: 10px;");
});

test.fails("globals.css has no dark colours", () => {
  expect(css()).toContain("color-scheme: light;");
  expect(css()).not.toMatch(/prefers-color-scheme|light-dark\(|\.dark\s*\{/);
});

// AC2
test.fails("only the seven chat page components exist", () => {
  const files = readdirSync(new URL("../components/ui", import.meta.url));
  expect(files.sort()).toEqual([
    "alert.tsx",
    "badge.tsx",
    "button.tsx",
    "card.tsx",
    "label.tsx",
    "skeleton.tsx",
    "textarea.tsx",
  ]);
});

// AC5
test.fails("components use token classes only", () => {
  // A raw colour (#2563eb, rgb(…)), or a Tailwind palette class (bg-blue-600, text-white).
  const raw = /#[0-9a-f]{3,8}\b|\b(?:rgb|hsl|oklch|oklab)a?\(/i;
  const palette =
    /\b(?:bg|text|border|ring|outline|fill|stroke|from|via|to|divide|decoration|shadow|caret|placeholder)-(?:white|black|[a-z]+-(?:50|[1-9]00|950))\b/;
  expect(words().filter(({ word }) => raw.test(word) || palette.test(word))).toEqual([]);
});

// AC6
test.fails("text and button colours meet 4.5:1", () => {
  const colours = cssColours();
  const ratios = TEXT_ON.flatMap(([text, backgrounds]) =>
    backgrounds.map((background) => ({
      pair: `${text} on ${background}`,
      ratio: contrast(colours[text], colours[background]),
    })),
  );
  expect(ratios.filter(({ ratio }) => ratio < 4.5)).toEqual([]);

  for (const edge of EDGES) expect(contrast(colours[edge], colours.background)).toBeGreaterThanOrEqual(3);
});

test.fails("text and button fills are never see-through", () => {
  // bg-primary/90 lets the background through, so its contrast isn't the token's.
  // dark: classes never apply: nothing sets a .dark class.
  const seeThrough = new RegExp(`(?:^|:)(?:text|bg)-(?:${Object.keys(TOKENS).join("|")})/`);
  expect(words().filter(({ word }) => !word.startsWith("dark:") && seeThrough.test(word))).toEqual([]);
});
