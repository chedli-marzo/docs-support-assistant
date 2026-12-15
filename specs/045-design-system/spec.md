# Spec 045: `Set up the design system and restyle the chat page`

**Issue:** #45 · **Milestone:** M3 · **Status:** Tests approved (2026-12-15)

## Goal

Give `web/` one set of colours, type, spacing and components, built on Tailwind CSS v4 and shadcn/ui, and restyle the chat page with it. The screens that come next (#13, #14 and the admin pages) then reuse it instead of each adding its own CSS.

## Context

- **PRD:** §5 in scope (chat page, admin page), §7 v1 stack (Next.js frontend). Neither the PRD nor the architecture names a CSS framework or a component library, so this ticket records the choice in an ADR.
- **Architecture:** §5 `POST /api/ask` (`question` is 1 to 1,000 characters; the stream's `start`, `text-delta` and `source-url` parts), §9 repo layout, §10 decisions.
- **Invariants that apply:**
  - The API contract doesn't change: this ticket touches only what the browser shows.
  - In `web/`, pure logic lives in `lib/`. Tests never call Gemini or Supabase.
  - Unimplemented tests use Vitest's `test.fails`, and CI refuses any that are left.
- **Depends on:** #12 (merged): `web/`, the chat page `web/app/page.tsx`, its 9 tests in `web/app/page.test.tsx`, and the `web` CI job. Tailwind was left out when `web/` was created.
- **Used by:** #13 (the "I don't know" state), #14 (thumbs up and down), #15 to #17 (admin pages). Doing this first means their screens are styled once.
- **Source of the values:** the developer's design draft (2026-12-15), whose colours come from the spec pages (`specs/_template/page.html`).

## Scope

**In:**

- Tailwind CSS v4 and shadcn/ui set up in `web/`, with the design tokens in `web/app/globals.css`.
- The seven components the chat page uses, in `web/components/ui/`: Button, Textarea, Label, Card, Badge, Alert, Skeleton.
- The chat page restyled with them, at the same URL and with the same behaviour, plus three new things: a character counter, a skeleton until the answer's first word, and a question box that stays at the bottom of the window (decision 12).
- Light theme only. Today the page follows the device's dark mode (`color-scheme: light dark`); that goes away.
- `docs/design-system.md`, ADR 0014 for Tailwind and shadcn/ui, and the UI rules in `CLAUDE.md`.
- Architecture §10 lists ADR 0014, as it does every other ADR (added).

**Out:**

- Dark theme: later, if wanted.
- Markdown in answers: the board's "Later" column. Answers stay plain text with their line breaks.
- `Input` and `Table`, which the draft lists for the admin pages: they come with #15 to #17. The issue allows no component beyond the seven.
- The `warning` look of Alert, for "I don't know" and the rate limit: #13, the first screen that needs it. Its tokens are added now.
- The thumbs up and down buttons, and any icon: #14.
- shadcn's tokens for things v1 doesn't show (`chart-*`, `sidebar-*`).
- A component gallery (Storybook) and visual regression tests.

## Interface

### Colour tokens

CSS variables on `:root` in `web/app/globals.css`, mapped to Tailwind colours, so `--primary` gives `bg-primary`, `text-primary` and so on. Values marked † differ from the draft or are new; decisions 1 to 3 say why.

| Token | Value | Used for |
| --- | --- | --- |
| `--background` | `#f8fafc` | Page background |
| `--foreground` | `#0f172a` | Main text |
| `--card`, `--popover` | `#ffffff` | Answer cards, panels |
| `--card-foreground` | `#0f172a` | Text on cards |
| `--primary` | `#2563eb` | Ask button, links, focus |
| `--primary-hover` † | `#1d4ed8` (new) | Ask button under the pointer |
| `--primary-foreground` | `#ffffff` | Text on primary |
| `--secondary`, `--muted` | `#f1f5f9` | Subtle backgrounds, table header |
| `--secondary-foreground` | `#334155` | Secondary text |
| `--muted-foreground` † | `#475569` (draft: `#64748b`) | Hints, counter, timestamps |
| `--accent` | `#eff6ff` | Hover on ghost buttons, source chips |
| `--accent-foreground` | `#1e40af` | Text on accent |
| `--destructive` | `#dc2626` | Errors, thumbs-down count |
| `--border` | `#e2e8f0` | Card and table borders |
| `--input` † | `#64748b` (draft: `#cbd5e1`) | Input borders |
| `--ring` | `#2563eb` | Focus ring |
| `--success`, `--success-bg` | `#166534`, `#dcfce7` | Index run "done", thumbs up |
| `--warning`, `--warning-bg` | `#92400e`, `#fef3c7` | "I don't know", "try again later" |

### Type, spacing, shape

- **Fonts:** the system sans stack and the system mono stack from the draft. No web font to load.
- **Sizes:** `text-sm` 14px (hints, counter, source chips), `text-base` 16px (body, answers, question box), `text-lg` 18px (card titles), `text-2xl` 24px (page title). Answers have a line height of 1.65.
- **Spacing:** Tailwind's 4px scale, only steps 1, 2, 3, 4, 6, 8 and 12. The rule covers page code; the inner sizes of shadcn's components stay as they ship.
- **Radius:** `--radius: 10px`. `rounded-sm` 6px (badges, inputs), `rounded-md` 10px (buttons, cards), `rounded-lg` 14px (chat panel), `rounded-full` (pills). See decision 4.
- **Shadow:** `shadow-sm`, on cards only.
- **Width:** the chat column is at most 768px (`max-w-3xl`). The admin pages will use 1152px (`max-w-6xl`).

### Components

shadcn/ui copies each component's source into `web/components/ui/`, so the files are ours. They change only where they break a rule of this spec:

| Component | On the chat page | Change from shadcn's source (read on 2026-12-15) |
| --- | --- | --- |
| Button | Ask | Keeps the draft's variants (`default`, `outline`, `ghost`), the default size and the icon sizes. `destructive`, `secondary`, `link` and the `xs`, `sm` and `lg` sizes go: no v1 screen uses them, and `destructive` uses `text-white`, which isn't a token. Hover uses `--primary-hover` instead of `bg-primary/90`. No shadow. |
| Textarea | Question box | 6px corners, 16px text at every width, no shadow |
| Label | "Your question" | None |
| Card | Each answer, with its sources | 10px corners |
| Badge | Each source link | One look: accent colours, 14px text, 6px corners. shadcn's variants go (decision 10). A long title wraps instead of being cut. |
| Alert | Error messages | The error text is full `text-destructive`, not 90%. 10px corners. |
| Skeleton | Until the answer's first word | `--border` grey, not `--accent` (decision 11). No pulse when the device asks for reduced motion. |

The focus ring is the full `--ring` colour, not shadcn's 50%, with a 2px gap so it shows around a filled button. It is set once in `globals.css` for every control, and shadcn's own ring classes go.

### Chat page behaviour

- **Counter:** under the question box, `<count> / 1,000`, for example `29 / 1,000`. It counts the box's content the way the browser's `maxLength` does, spaces included, so it reads `1,000 / 1,000` exactly when the box is full. It goes back to `0 / 1,000` when the question is sent. Screen readers get it as the box's description, not as an announcement on every key.
- **Skeleton:** shown in the answer's place from the moment the question is sent until the first non-empty answer text, including while only the stream's `start` part has arrived. It is named "Loading the answer" for screen readers. An error removes it.
- **Question box:** always at the bottom of the window, under a thin line, also when the page is empty. The conversation, with the page title, scrolls above it (decision 12).
  - A growing answer stays in view. An asker who scrolls up keeps their place, and sending a question brings them back to the newest message.
  - The box grows with its text up to 160px, then scrolls inside, so a long question can't push the conversation off the screen. An error shows just above the box.
  - The conversation can be scrolled with the keyboard: it takes the focus, and is named "Conversation".
  - On a window under 320px high, such as a phone at high zoom, the page itself scrolls instead, so the conversation keeps some room.
- **Unchanged:** sending, trimming, Enter and Shift+Enter, streaming, source links in a new tab, and error texts, as in spec 012.

## Data changes

None: no table, migration, setting or env variable.

**New packages in `web/package.json`**, with versions pinned in the plan: `tailwindcss` and its PostCSS plugin, and what the seven components import (today `class-variance-authority`, `cn` and `radix-ui`). Nothing else: no icon or animation package until a screen uses one. shadcn's command runs with `pnpm dlx`.

**New files:** `web/postcss.config.mjs`, `web/components.json`, `web/components/ui/` (seven files), `docs/design-system.md`, `docs/adr/0014-tailwind-and-shadcn-ui.md`.

## Acceptance criteria

- **AC1:** Given `web/`, when `pnpm build` runs, then Tailwind v4 compiles `app/globals.css`, which holds every token of the Interface table with its value. Given a device in dark mode, then the page keeps its light colours (added).
- **AC2:** Given the chat page, then it is built with Button, Textarea, Label, Card, Badge, Alert and Skeleton, and `web/components/ui/` holds no other component. Given a source title longer than the screen on a 320px-wide phone, then the title wraps and the page doesn't scroll sideways (added).
- **AC3:** Given the question box, when the asker types or pastes, then the counter shows the number of characters out of 1,000, and never more than `1,000 / 1,000`. When the question is sent, then it shows `0 / 1,000` (added).
- **AC4:** Given a question just sent, then a skeleton shows until the answer's first word, and then the text takes its place. Given an error before the first word, then the skeleton goes, the error shows, and no empty answer card is left (added).
- **AC5:** Given every `.tsx` file in `web/app/` and `web/components/`, then colours come only from token classes such as `bg-primary`: no raw hex, no Tailwind palette class such as `bg-blue-600`, and no `text-white` (the last two added).
- **AC6:** Given every text and button colour pair the tokens are meant for, then its contrast is at least 4.5:1, the Ask button's hover included. Disabled buttons are exempt, as in WCAG. Given keyboard use, then the focused control shows a ring of at least 3:1 (added).
- **AC7:** Given the 9 tests in `web/app/page.test.tsx`, when the page is restyled, then they pass without being edited. An answer's line breaks still show (added).
- **AC8:** Given the repo, then `docs/design-system.md` lists the tokens, type, spacing, shape and components with their use; ADR 0014 records why Tailwind and shadcn/ui were chosen, with the alternatives and the consequences; `CLAUDE.md` has the UI rules; and architecture §10 links the ADR (added).

- **AC9:** Given the chat page, whatever the length of the conversation, then the question box is at the bottom of the window, and the conversation scrolls above it. Given an answer that streams in, then its newest line stays in view, unless the asker has scrolled up. When a question is sent, then it is in view, on a window at least 357px high (added on 2026-12-15, at plan step 8, decision 12; the limit at verification, decision 13).

## Test plan

Page tests use Vitest, Testing Library and jsdom, with `fetch` stubbed as in spec 012. jsdom doesn't apply stylesheets, so the token tests read `globals.css` and the `.tsx` files as text, and what only a browser can show is checked there, with `/api/ask` stubbed so no Gemini quota is used. Evidence is recorded in Verification.

| Criterion | Test |
| --- | --- |
| AC1 | `globals.css holds the design tokens`; `globals.css has no dark colours`. Evidence: `tailwind_build` (`pnpm build` passes and the built CSS holds the token classes) and `light_in_dark_mode` (the page in a browser set to dark mode) |
| AC2 | `only the seven chat page components exist`; `chat page is built from the design system's components`. Evidence: `long_source_at_320px` |
| AC3 | `counter shows the characters typed out of 1,000`; `counter stops at 1,000 when a longer text is pasted`; `counter goes back to 0 after sending` |
| AC4 | `skeleton shows until the answer's first word`; `an error replaces the skeleton and leaves no empty answer` |
| AC5 | `components use token classes only` |
| AC6 | `text and button colours meet 4.5:1` (computed from `globals.css`); `text and button fills are never see-through` (no `/90` on them). Evidence: `focus_ring_with_keyboard` |
| AC7 | The 9 existing tests, unedited. Evidence: `answer_line_breaks` |
| AC8 | Evidence: `docs_recorded`. Each value in `docs/design-system.md` is compared with `globals.css`, and the links are opened. |
| AC9 | `sending a question scrolls the conversation back to its newest message`. Evidence: `question_box_at_bottom` (in a browser, with an answer that streams in piece by piece) |

## Plan

One PR into `develop`, with `Closes #45`. No split: the trial below already built every part.

**Checked on 2026-12-15**, in a scratch copy of `web/` (without its env file). Nothing from it is committed.

- **It builds.** `tailwindcss@4.3.5` with `@tailwindcss/postcss@4.3.5` works with Next 16.5.1. Tests, lint, type check and `next build` pass on the restyled page, and the 9 existing tests pass unedited.
- **shadcn's command.** `pnpm dlx shadcn@4.24.1 add …` works from a hand-written `components.json` and leaves `globals.css` alone, so `shadcn init` isn't needed. `init` would bring icon and animation packages that nothing here uses.
- **A package it forgets.** It adds `cn` and `radix-ui`, but not `class-variance-authority`, which Button, Badge and Alert import. Without it the type check fails, so step 3 adds it by hand. `cn` is shadcn's own package and replaces `clsx` with `tailwind-merge`.
- **Style.** `components.json` uses shadcn's `new-york` style, built on Radix. The files it gives are the ones the Interface table was written from.
- **The tests can fail.** All 5 new counter and skeleton tests fail on today's page. The two class tests fail on shadcn's unedited files.
- **In Chrome, with a made-up `/api/ask`:** the page stays light in dark mode, doesn't scroll sideways at 320px with a long source title, and shows the focus ring on Ask at 2px, `#2563eb`, with a 2px gap.

**Files.**

```text
web/package.json, pnpm-lock.yaml     the five packages                              steps 2, 3
web/postcss.config.mjs               new: the Tailwind plugin                       step 2
web/app/globals.css                  tokens, fonts, radius, focus ring              steps 2, 4
web/components.json                  new: where shadcn puts components              step 3
web/components/ui/*.tsx              new: the seven components                      step 3
web/app/page.tsx                     the chat page                                  steps 4, 5, 6
web/lib/chat.ts                      messageText                                    step 6
web/app/design-system.test.ts        new: 6 tests on tokens, classes and files      step 1
web/app/page.test.tsx                6 tests added, the 9 existing ones unedited    step 1
docs/design-system.md                new                                            step 7
docs/adr/0014-tailwind-and-shadcn-ui.md   new                                       step 7
docs/architecture.md (§10), CLAUDE.md                                               step 7
```

**New dependencies in `web/`**, exact versions:

- dev: `tailwindcss@4.3.5`, `@tailwindcss/postcss@4.3.5`
- runtime: `class-variance-authority@0.7.1`, `cn@0.5.2`, `radix-ui@1.8.4`

**Env variables:** none new.

### Steps

0. **Commit the spec, the page and this plan.** No code.
   - Commit: `docs(specs): add spec 045 for the design system` / `Refs #45`

1. **Failing tests** (AC1 to AC6). Stop for approval.
   - New `web/app/design-system.test.ts` reads `globals.css` and the `.tsx` files as text. Six tests, each marked `test.fails`:
     - AC1: `globals.css holds the design tokens` (every value, and its Tailwind colour); `globals.css has no dark colours`.
     - AC2: `only the seven chat page components exist`.
     - AC5: `components use token classes only`.
     - AC6: `text and button colours meet 4.5:1` (also 3:1 for `--ring` and `--input` on the page); `text and button fills are never see-through`.
   - Added to `web/app/page.test.tsx`, after the 9 existing tests, which stay as they are. Six tests, each marked `test.fails`:
     - AC2: `chat page is built from the design system's components`, which looks for each component's `data-slot`.
     - AC3: `counter shows the characters typed out of 1,000`; `counter stops at 1,000 when a longer text is pasted`; `counter goes back to 0 after sending`.
     - AC4: `skeleton shows until the answer's first word`, also once only `start` has arrived; `an error replaces the skeleton and leaves no empty answer`.
   - No stubs: the tests import nothing that doesn't exist yet. No new test passes before implementation.
   - The spec's Status becomes `Tests approved (<date>)` in this commit.
   - Result (2026-12-15): `pnpm test` gives 50 passed and 12 expected fails, the 12 tests above. Lint and type check are clean, and `page.test.tsx` has only added lines.
   - Checked in a scratch copy, with the markers off: on today's code the 12 fail because the tokens, the components, the counter or the skeleton are missing. On the trial page all 12 pass. 14 deliberate breaks, such as a skeleton that stops at `start` or a lighter hint grey, each made at least one test fail.
   - Texts and details the plan didn't name: the skeleton's text is `Loading the answer`; the counter test types a trailing space, which counts; `components use token classes only` also refuses `rgb(…)`, `hsl(…)` and `oklch(…)`.
   - Commit: `test(web): add failing tests for the design system` / `Refs #45`

2. **Tailwind and the tokens** (AC1, AC6). Files: `web/package.json`, `web/pnpm-lock.yaml`, `web/postcss.config.mjs`, `web/app/globals.css`.
   - `globals.css` gets the Interface table's tokens, the fonts, the three radius sizes, the 1.65 answer line height, `color-scheme: light` and the focus ring.
   - shadcn's `dark:` classes are tied to a `.dark` class that nothing sets. Without that line, Tailwind would apply them on a device in dark mode.
   - The page's old rules stay until step 4, except the two that follow dark mode.
   - Removes 3 markers: the two AC1 tests and `text and button colours meet 4.5:1`.
   - Result (2026-12-15): exactly those three tests started passing. `pnpm test` gives 53 passed and 9 expected fails; lint, type check and `pnpm build` are clean. The lockfile only gains packages: no installed version changed.
   - Added in this step: `@source not` in `globals.css` keeps test files out of Tailwind's scan. Without it, class names written in the tests, such as `bg-primary/90`, ended up in the built CSS, and step 8's look at that CSS would have found classes that no component uses.
   - Until step 4 the page looks bare: Tailwind's reset removes the borders of the question box and the button.
   - Commit: `feat(web): add Tailwind and the design tokens` / `Refs #45`

3. **The seven components** (AC2, AC5, AC6). Files: `web/components.json`, `web/components/ui/` (seven files), `web/package.json`, `web/pnpm-lock.yaml`.
   - Run shadcn's command, add `class-variance-authority`, pin the three versions, then make the changes in the Interface table.
   - Removes 3 markers: `only the seven chat page components exist`, `components use token classes only`, `text and button fills are never see-through`.
   - Result (2026-12-15): exactly those three tests started passing. `pnpm test` gives 56 passed and 6 expected fails; lint, type check and `pnpm build` are clean. The lockfile gains 72 packages and no installed version changed; `git diff --patience` shows it, where the plain diff looks like a rewrite.
   - The files shadcn gave are the ones read for the Interface table, and they differ from them only as it says. Their `dark:` classes stay: they never apply (step 2).
   - Seen: `radix-ui` accounts for nearly all of the 72, and Button, Badge and Label use only its `Slot` and `Label`. They are shadcn's imports, kept as they are so that later components work.
   - Seen: pnpm warns that three ESLint plugins don't list ESLint 10 as supported. It comes from `eslint-config-next` (#12), not from this step, and lint works.
   - Commit: `feat(web): add the chat page's shadcn/ui components` / `Refs #45`

4. **Restyle the chat page** (AC2, AC7). Files: `web/app/page.tsx`, `web/app/globals.css`.
   - Button, Textarea, Label, Card, Badge and Alert replace the plain elements. Long words and titles wrap, and answers keep their line breaks.
   - The old page rules leave `globals.css`.
   - Alert holds only the error text, with no title, because an existing test compares its whole text.
   - Removes 1 marker: `chat page is built from the design system's components`. The 9 existing tests pass unedited.
   - Result (2026-12-15): exactly that test started passing. `pnpm test` gives 57 passed and 5 expected fails; lint, type check and `pnpm build` are clean.
   - A first look in Chrome, with made-up answers: the page stays light in dark mode, line breaks show, and a long source title wraps at 320px with no sideways scroll. Step 8 checks this again on the finished page.
   - The `aria-live` answer area stays on the page while it is empty. Hiding it would have closed a gap above the question box, but some screen readers then miss the first answer.
   - Commit: `feat(web): restyle the chat page with the design system` / `Refs #45`

5. **The character counter** (AC3). File: `web/app/page.tsx`.
   - It shows the length of the box's text and the existing `MAX_QUESTION`, tied to the box with `aria-describedby`.
   - Removes 3 markers.
   - Result (2026-12-15): exactly the three counter tests started passing. `pnpm test` gives 60 passed and 2 expected fails; lint, type check and `pnpm build` are clean.
   - Commit: `feat(web): show a character counter under the question box` / `Refs #45`

6. **The skeleton** (AC4). Files: `web/app/page.tsx`, `web/lib/chat.ts`.
   - It shows while a request runs and the last message isn't an answer with text. An answer with no text shows no card.
   - `messageText` in `lib/chat.ts` gives a message's text. `questionText` and the page share it, in place of two copies of the same line.
   - Removes the last 2 markers. No `test.fails` is left.
   - Result (2026-12-15): exactly those two tests started passing. `pnpm test` gives 62 passed and no expected fails, and CI's marker search finds nothing. Lint, type check and `pnpm build` are clean.
   - Commit: `feat(web): show a skeleton until the answer's first word` / `Refs #45`

7. **The documents** (AC8). Files: `docs/design-system.md`, `docs/adr/0014-tailwind-and-shadcn-ui.md`, `docs/architecture.md`, `CLAUDE.md`.
   - `design-system.md`: the tokens, type, spacing, shape and components, each with its use, and what to check when adding a component.
   - ADR 0014: context, decision, alternatives (plain CSS or CSS Modules; a packaged library such as MUI) and consequences, such as owning the copied files and updating them by hand.
   - Architecture §10 gets item 14.
   - `CLAUDE.md` gets a short "UI rules" section: token classes only, components only from `web/components/ui/` and added when a screen needs them, the spacing and text steps, light theme only, and a new colour pair goes into the contrast test.
   - Result (2026-12-15): a script compared the guide with the code. All 22 colour values match `globals.css`, the contrast ratios match the colours, the tested pairs are all listed, and every link in the guide and the ADR opens its file and heading.
   - Added in this step: the 320px rule of AC2 is written as a rule for every page, in the guide and in `CLAUDE.md`; `CLAUDE.md`'s repo layout names the design system; and the guide has an "Add a component" list, from what step 3 had to edit.
   - Commit: `docs(web): add the design system guide, ADR 0014 and the UI rules` / `Refs #45`

8. **Check in a browser** (AC1, AC2, AC6, AC7, AC9). The check itself changes no file; the change below has its own commit.
   - Claude runs `pnpm build`, looks for the token classes in the built CSS, starts the app, and opens it in Chrome with `/api/ask` answered inside the browser. No Gemini quota or database is used. The script stays outside the repo.
   - Evidence: `tailwind_build`, `light_in_dark_mode`, `long_source_at_320px`, `focus_ring_with_keyboard`, `answer_line_breaks`.
   - The developer looks at the page too: whether it looks right is their call.
   - Result (2026-12-15), in Chrome 159, all as planned:
     - `tailwind_build`: the 18 colour classes the page and components use are in the built CSS, and no palette or see-through class is.
     - `light_in_dark_mode`: the page is pixel for pixel the same in both modes.
     - `long_source_at_320px`: the title wraps and nothing is cut. No sideways scroll, also with 1,000 characters without a space.
     - `focus_ring_with_keyboard`: every control gets 2px `#2563eb` with a 2px gap. Text contrast as shown is 4.83:1 or more, and Ask is `#1d4ed8` under the pointer.
     - `answer_line_breaks`: the four lines show, the blank one included.
     - Also: the skeleton pulses, and doesn't when the device asks for reduced motion.
   - Change (decided by the developer on 2026-12-15, decision 12, AC9): the question box stays at the bottom of the window. Files: `web/app/page.tsx`, `web/app/page.test.tsx`.
     - Test first: `sending a question scrolls the conversation back to its newest message` failed before the change and passes after it. `pnpm test` gives 63 passed; lint, type check and `pnpm build` are clean, and the 9 existing tests are still unedited.
     - `question_box_at_bottom`, with an answer fed piece by piece: the box is at the bottom on an empty page, with a short and a long conversation, at 1024x700, 320x568 and 640x320. At 1024x700, the newest of 40 streamed lines stayed in view; after scrolling up, 10 more lines moved the view by 0px; and a question sent from there came into view. The sent question wasn't looked at in the smaller windows: verification did that, and found the limit in decision 13. PageUp scrolls the conversation once it has the focus. At 320x256 the page scrolls instead, as meant.
     - The checks above were run again on the changed page, with the same results. The conversation's own focus ring is drawn inside its edge, because it fills the width of the window.
     - Commit: `feat(web): keep the question box at the bottom of the window` / `Refs #45`

9. **Verify and open the PR** (all criteria).
   - `/verify-spec 45` fills Verification, and `/spec-page 45` updates the page.
   - Commit: `docs(specs): record verification for spec 045` / `Refs #45`
   - The developer pushes and opens the PR into `develop`: title `feat(web): add the design system and restyle the chat page`, description with `Closes #45`.

| Criterion | Steps |
| --- | --- |
| AC1 | 1, 2, 8 |
| AC2 | 1, 3, 4, 8 |
| AC3 | 1, 5 |
| AC4 | 1, 6 |
| AC5 | 1, 3 |
| AC6 | 1, 2, 3, 8 |
| AC7 | 4, 8 |
| AC8 | 7 |
| AC9 | 8 |

## Open questions

None open. The developer decided the following on 2026-12-15, taking each recommendation, and the spec above uses each decision.

1. **`--muted-foreground` is `#475569`,** not the draft's `#64748b`, which gives 4.34:1 on `--muted` and 4.37:1 on `--accent`, under AC6's 4.5:1. The new value gives 6.9:1 or more on the page, cards, `--muted` and `--accent`. Keeping `#64748b` would have needed a rule against using it on those two backgrounds.
2. **One more token, `--primary-hover` `#1d4ed8`** (6.70:1 with white text). shadcn fades the button to 90% on hover, which drops its text from 5.17:1 to about 4.3:1.
3. **`--input` is `#64748b`,** not the draft's `#cbd5e1`, which gives 1.4:1 against the page. The issue asks for contrast on text and buttons only, but WCAG AA also asks for 3:1 on an input's edge. The new value gives 4.55:1, so `docs/design-system.md` can say AA without an exception.
4. **The draft's radius names stay:** `sm` 6px, `md` 10px, `lg` 14px, as in the spec pages. With `--radius: 10px`, shadcn's own scale would give `md` 8px, `lg` 10px and `xl` 14px, so `globals.css` sets the three sizes. A component added later must have its corner classes checked; `docs/design-system.md` says so.
5. **No "chat panel".** The draft gives it a 14px radius but doesn't describe it. Answers are cards on the page background, with the question box under them. `rounded-lg` is defined and stays unused for now.

Decided by the developer earlier on 2026-12-15, before this spec:

6. **Light theme only,** for now.
7. **The counter and the skeleton are criteria** of this ticket (AC3, AC4).
8. **Markdown in answers goes to the board's "Later" column.**
9. **The choice of Tailwind and shadcn/ui gets an ADR.**

Decided with the plan on 2026-12-15:

10. **Badge has one look.** Of shadcn's variants, `destructive` uses `text-white` and three fade on hover, which AC5 and AC6 refuse, and the chat page needs only source chips. #15 and #16 add the status looks they need.
11. **The skeleton is `--border` grey.** shadcn's `--accent` gives 1.09:1 on a white card, which hardly shows. `--border` gives 1.23:1. Screen readers get the text "Loading the answer" either way.

Decided by the developer on 2026-12-15, at plan step 8:

12. **The question box is always at the bottom of the window.** In steps 4 to 7 it sat under the last answer and moved down as the conversation grew. The conversation now has its own scroll area, laid out from its bottom up, so the browser keeps a growing answer in view without any script. The page title scrolls away with the conversation, which leaves more room for answers.

Decided by the developer on 2026-12-15, after `/verify-spec`:

13. **AC9's limit on short windows is accepted, and the page stays as it is.** On a window under 357px high, such as many phones held sideways, the skeleton hides part or all of a question just sent, until the answer's first word. A shorter skeleton would fix it, if it turns out to matter.

## Notes for other tickets

Not part of this ticket. Raise them when drafting these specs.

- **#13:** adds the `warning` variant to Alert, with `--warning` text on `--warning-bg` (6.37:1).
- **#14:** uses Button's `ghost` variant and an icon size, and adds the icon package.
- **#15 to #17:** add `Input` and `Table`, and use the 1152px width. #15 and #16 add Badge's status looks.
- **Any ticket that adds a component:** adds its name to the test `only the seven chat page components exist`, and checks the copied file's corners, focus classes, see-through fills and imports (`docs/design-system.md`).

## Verification

Checked on 2026-12-15 by /verify-spec, on commit `f16bd07`. The checker ran everything below again: the tests, lint, type check, the build, the browser checks and the comparison of the docs with the code. The build and the browser used a scratch copy of that commit, without an env file, and `/api/ask` was answered inside the browser, so no Gemini quota or database was used. The developer ran nothing for this section.

- **PR:** not opened yet, and the branch isn't on GitHub yet, so there is no CI run.
- **Tests:** `pnpm vitest run --reporter=verbose` in `web/` gives 63 passed in 5 files: 16 in `page.test.tsx` (9 from spec 012, 7 new), 6 in `design-system.test.ts`. They also pass without an env file. No `test.fails` or `xfail` marker is left. The new tests read files or stub `fetch`, so none reaches Gemini, Supabase or the network. `pnpm lint` and `pnpm typecheck` are clean.
- **The tests can fail:** 8 deliberate breaks in the scratch copy (no scroll back, a trimmed count, no `maxLength`, a skeleton that stops at `start`, an empty answer card, a lighter hint grey, `text-white`, a faded hover) each made at least one test fail.
- **Real run:** `pnpm build` passes. The built page was checked in Chrome 159, and the scrolling also in WebKit 27.2, Safari's engine. Not checked: a real phone with its on-screen keyboard open.

| Criterion | Result | Evidence |
| --- | --- | --- |
| AC1 | ✅ | `globals.css holds the design tokens` compares all 22 values and their Tailwind colours, and `globals.css has no dark colours` passes. `tailwind_build`: the built CSS holds the 22 tokens and the classes the page uses, such as `bg-primary`, and no palette class. `light_in_dark_mode`: screenshots of the page with an answer, in light and dark mode, are identical byte for byte. |
| AC2 | ✅ | `only the seven chat page components exist` and `chat page is built from the design system's components` pass. The second finds Label, Textarea, Button, Card, Badge and Alert by `data-slot`; the AC4 test finds Skeleton. `long_source_at_320px`: at 320x568 a long title with a 79-character word wraps inside its card, nothing is cut, and the page is 320px wide. The same holds with a question and an answer of 1,000 characters without a space. |
| AC3 | ✅ | The three counter tests pass: `0 / 1,000`, then `30 / 1,000` with a trailing space, `1,000 / 1,000` after a paste of 1,200, and `0 / 1,000` after sending. In Chrome, 1,200 characters with line breaks or emoji also stop at `1,000 / 1,000`, the same as the box's length. |
| AC4 | ✅ | `skeleton shows until the answer's first word` (also after `start` and `text-start`, with no empty card) and `an error replaces the skeleton and leaves no empty answer` pass. In Chrome, the skeleton goes when the first word arrives, and doesn't pulse when the device asks for reduced motion. |
| AC5 | ✅ | `components use token classes only` passes over every `.tsx` file in `web/app/` and `web/components/` except tests. It refuses hex, `rgb()`, `hsl()`, `oklch()`, palette classes and `text-white`. No file uses a `style=` attribute. |
| AC6 | ✅ | `text and button colours meet 4.5:1` (16 pairs, plus 3:1 for the ring and input borders) and `text and button fills are never see-through` pass. Measured in Chrome: text is 4.83:1 (the error) or more, and Ask is 5.17:1, 6.70:1 under the pointer. `focus_ring_with_keyboard`: the source links, the question box and Ask show a 2px `#2563eb` ring with a 2px gap, and the conversation shows it inside its edge. The ring is 4.94:1 on the page. |
| AC7 | ✅ | The 9 tests of spec 012 pass, and `git diff` shows 125 lines added to `page.test.tsx` and none removed. `answer_line_breaks`: the four lines of an answer, the blank one included, show on four lines, 26.4px apart (1.65 x 16px). |
| AC8 | ✅ | `docs_recorded`: a script compared the 22 values in `docs/design-system.md` and in this spec with `globals.css`, and computed the 16 contrast ratios: no difference. All 18 links in the guide and the ADR open their file and heading. ADR 0014 has the reasons, two alternatives and the consequences, `CLAUDE.md` has "UI rules", and architecture §10 links the ADR as item 14. |
| AC9 | ✅ with a limit | It failed as first written, and passes with the limit the developer accepted (decision 13). **Holds:** `sending a question scrolls the conversation back to its newest message` passes. `question_box_at_bottom`: the box is at the bottom at 1024x700, 320x568 and 640x320, with an empty, short and long conversation. The newest of 40 streamed lines was in view each time, and 10 more lines moved a scrolled-up view by 0px (the same in WebKit). **The limit:** on a window under 357px high, a question just sent is not fully in view while the skeleton shows. At 640x320 none of it shows: the skeleton's card fills the conversation. It comes into view with the answer's first words. |

**Gaps:**

- **AC9, short windows: closed by decision 13,** not by a change to the page. The limit is now in AC9. `/verify-spec` wasn't run again.
- **Not tied to a criterion, still open:** step 8 asks the developer to look at the final page, and no result is recorded. The developer went on without one.

**Deviations from the plan:**

- **Step 8 changed code.** It was planned as a check only. The developer's decision 12 added AC9, the fixed question box and a 7th test in `page.test.tsx`, so the plan's file list (6 tests there, `page.tsx` in steps 4 to 6) is out of date. The step itself records this.
- **`@source not` in `globals.css`** (step 2) keeps class names written in tests out of the built CSS. Not planned; the step gives the reason.
- **Files:** none outside the plan. The 22 changed files are those it names, with this spec and its page.

## Done when

- [x] All criteria have passing tests or recorded evidence (AC9 with the limit in decision 13)
- [x] Lint and type check pass
- [ ] `/verify-spec` shows no gaps (not run again: the developer accepted what it found, decision 13)
- [ ] PR into `develop` with `Closes #45`
