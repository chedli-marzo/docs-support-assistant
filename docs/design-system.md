# Design system

How screens in `web/` look: the colours, type, spacing and components they share. The values live in [`web/app/globals.css`](../web/app/globals.css) and the components in [`web/components/ui/`](../web/components/ui/). [ADR 0014](adr/0014-tailwind-and-shadcn-ui.md) says why they are built on Tailwind CSS and shadcn/ui.

Change a value here and in `globals.css` together. [`web/app/design-system.test.ts`](../web/app/design-system.test.ts) checks the colours, their contrast and the class names, and fails if `globals.css` and its own list differ. It doesn't read this page.

## Colours

Use a colour only through its class: `bg-primary`, `text-muted-foreground`, `border-input`. Never write a raw colour (`#2563eb`), a Tailwind palette class (`bg-blue-600`) or `text-white`.

| Token | Value | Used for |
| --- | --- | --- |
| `--background` | `#f8fafc` | Page background |
| `--foreground` | `#0f172a` | Main text |
| `--card`, `--popover` | `#ffffff` | Answer cards, panels |
| `--card-foreground` | `#0f172a` | Text on cards |
| `--primary` | `#2563eb` | Ask button, links, focus |
| `--primary-hover` | `#1d4ed8` | Ask button under the pointer |
| `--primary-foreground` | `#ffffff` | Text on primary |
| `--secondary`, `--muted` | `#f1f5f9` | Subtle backgrounds, table header |
| `--secondary-foreground` | `#334155` | Secondary text |
| `--muted-foreground` | `#475569` | Hints, counter, timestamps |
| `--accent` | `#eff6ff` | Hover on ghost buttons, source chips |
| `--accent-foreground` | `#1e40af` | Text on accent |
| `--destructive` | `#dc2626` | Errors, thumbs down, thumbs-down count |
| `--border` | `#e2e8f0` | Card and table borders, skeleton |
| `--input` | `#64748b` | Input borders |
| `--ring` | `#2563eb` | Focus ring |
| `--success`, `--success-bg` | `#166534`, `#dcfce7` | Index run "done", thumbs up |
| `--warning`, `--warning-bg` | `#92400e`, `#fef3c7` | "I don't know", "try again later" |

Some of these wait for their first screen, such as the secondary colours.

There is one theme, the light one. The page stays light on a device in dark mode.

### Contrast

Text needs at least 4.5:1 against its background (WCAG AA). The focus ring and input borders need 3:1. These pairs are tested:

| Text | On | Ratio |
| --- | --- | --- |
| `foreground` | `background` | 17.06 |
| `card-foreground` | `card` | 17.85 |
| `primary` | `background`, `card` | 4.94, 5.17 |
| `primary-foreground` | `primary`, `primary-hover` | 5.17, 6.70 |
| `secondary-foreground` | `secondary` | 9.45 |
| `muted-foreground` | `background`, `card`, `muted`, `accent` | 7.24, 7.58, 6.92, 6.96 |
| `accent-foreground` | `accent` | 8.01 |
| `destructive` | `background`, `card` | 4.62, 4.83 |
| `success` | `success-bg` | 6.49 |
| `warning` | `warning-bg` | 6.37 |

Before using another pair, add it to `TEXT_ON` in the test. Don't make text or a filled button see-through (`bg-primary/90`): the background shows through and lowers the contrast. Disabled buttons are the exception, as in WCAG.

## Type

System fonts, so there is nothing to download: `font-sans` everywhere, `font-mono` for code.

| Class | Size | Used for |
| --- | --- | --- |
| `text-sm` | 14px | Hints, counter, source chips, buttons, tables |
| `text-base` | 16px | Body, answers, question box |
| `text-lg` | 18px | Card titles |
| `text-2xl` | 24px | Page title |

Answers add `leading-answer`, a line height of 1.65.

## Spacing, shape and width

- **Spacing:** steps 1, 2, 3, 4, 6, 8 and 12 of Tailwind's 4px scale (`gap-4` is 16px). Inside shadcn/ui's components, its own spacing stays.
- **Corners:** `rounded-sm` 6px for badges and inputs, `rounded-md` 10px for buttons, cards and alerts, `rounded-lg` 14px for larger panels, `rounded-full` for pills. shadcn/ui gives other sizes to these names, and `rounded-xl` isn't one of ours.
- **Shadow:** `shadow-sm`, on cards only.
- **Width:** `max-w-3xl` (768px) for the chat column, `max-w-6xl` (1152px) for admin pages. Every page also has to work on a 320px screen, without sideways scroll.

## Components

| Component | Use it for | What it offers |
| --- | --- | --- |
| [Button](../web/components/ui/button.tsx) | Any action | `default` for the main action, `outline`, `ghost` for icon buttons; icon sizes `icon-xs` to `icon-lg`. The mouse shows a hand over it, unless it is disabled. |
| [Textarea](../web/components/ui/textarea.tsx) | Long text, such as the question box | Grows with its text |
| [Label](../web/components/ui/label.tsx) | The name of every input | Tied to the input with `htmlFor` |
| [Card](../web/components/ui/card.tsx) | One answer, or one panel | `CardContent` holds the body |
| [Badge](../web/components/ui/badge.tsx) | Source links | One look. `asChild` turns a link into a badge. |
| [Alert](../web/components/ui/alert.tsx) | Messages about the page, such as an error, and the "I don't know" reply | `default`, `destructive` for errors, `warning` for "I don't know" and the question limit. Screen readers announce it at once. Where a live region already reads it out, as in the conversation, pass `role={undefined}`. |
| [Skeleton](../web/components/ui/skeleton.tsx) | The place of content that is loading | Set its size with classes, and add `sr-only` text that says what is loading |

Every control gets the same focus ring from `globals.css`, so a component needs no focus classes of its own.

### Icons

Icons come from [`lucide-react`](https://lucide.dev/icons/), imported by name: `import { ThumbsUp } from "lucide-react"`. [`web/components/rating.tsx`](../web/components/rating.tsx), the thumbs under an answer, shows how to use them:

- **Size and colour:** Button sets the size, and the icon takes the button's text colour. Give it no colour of its own.
- **Name:** a button that holds only an icon needs an `aria-label`, such as "Good answer".
- **On or off:** a button that stays pressed has `aria-pressed`, and its icon is filled with `fill-current`, so the state doesn't depend on colour alone. Thumbs up is `success` on `success-bg`, and thumbs down is `destructive` on `card`.

### Add a component

Add one only when a screen needs it.

1. In `web/`, run `pnpm dlx shadcn@4.24.1 add <name>`. If it asks to overwrite a component we already have, say no: ours is edited.
2. Run `pnpm typecheck`. If an import is missing, add its package: the command doesn't always install everything. Pin exact versions in `package.json`.
3. Edit the new file to follow this page:
   - corners: use the sizes above, not shadcn/ui's;
   - focus: remove `outline-none` and the `focus-visible:ring-*` and `focus-visible:border-*` classes;
   - colour: replace `text-white`, and see-through text or fills such as `hover:bg-primary/90`;
   - size and shadow: no `text-xs`, and no shadow unless it is a card;
   - remove the variants no screen uses.
4. Add its file name to the test `only the seven chat page components exist`, and rename the test.
5. Add it to the table above.
