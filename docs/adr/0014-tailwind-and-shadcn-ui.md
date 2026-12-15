# 0014. Tailwind CSS and shadcn/ui for the web app

- **Status:** Accepted
- **Date:** 2026-12-15

## Context

The [PRD](../prd.md) names Next.js for the frontend, but neither it nor the [architecture](../architecture.md) says how screens are styled. #12 built the chat page with about 40 lines of CSS of its own. Five more tickets add to the web app's screens before v1 is live: "I don't know" (#13), ratings (#14) and the admin pages (#15 to #17). Without shared colours and components, each would style its buttons, tables and messages again.

One person builds and maintains the app, so the styling has to be quick to use and easy to change. Text and buttons also have to meet WCAG AA contrast (#45).

## Decision

`web/` uses Tailwind CSS v4 for styling and shadcn/ui for components.

- The colours, fonts and corner sizes are CSS variables in [`web/app/globals.css`](../../web/app/globals.css). Tailwind turns each into classes, such as `bg-primary`.
- shadcn/ui's command copies a component's source into [`web/components/ui/`](../../web/components/ui/). We use its `new-york` style, built on Radix, and edit the copy to follow our rules.
- Only components that a screen uses are added. The first seven are the chat page's.
- There is one theme, the light one.

[`docs/design-system.md`](../design-system.md) lists the values, the components and the rules.

## Alternatives considered

- **Plain CSS or CSS Modules.** No new dependency, and enough for one page. But every component, with its states for focus, hover and disabled, would be written and kept accessible by hand.
- **A packaged component library, such as MUI.** More components, ready to use and updated with the package. But it comes with a look of its own, and matching ours means overriding its theme from outside instead of editing the component.

## Consequences

- A new screen starts from the same parts, and changing a token changes every screen.
- The component files are ours. Fixes that shadcn/ui makes later don't reach us: we copy a component again and redo our edits.
- shadcn/ui's files break some of our rules as they come. Its main button fades on hover, which takes the text to about 4.3:1, under the 4.5:1 we need, and its corner names mean other sizes. Each new component is checked against the list in [`docs/design-system.md`](../design-system.md#add-a-component), and [`web/app/design-system.test.ts`](../../web/app/design-system.test.ts) catches raw colours, see-through fills and low contrast.
- Five packages are added: `tailwindcss` and `@tailwindcss/postcss` to build the CSS, and `class-variance-authority`, `cn` and `radix-ui`, which the components import. `radix-ui` brings in almost 70 more, though the first seven components use two small parts of it.
- Class names sit in the markup, so a component's lines get long.
- A dark theme would need a second set of values in `globals.css` and a look at every screen.
