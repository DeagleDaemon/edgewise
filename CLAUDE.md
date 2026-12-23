# Edgewise

A diagram editor: shapes, connectors with configurable arrows, drag and drop, a guided canvas. Documents save and load as JSON and export to SVG and PNG, transparent or opaque. Vite, TypeScript, no runtime dependencies.

## Design system (active)

The design system is the artifact "Edgewise design system" (slug `9a3aee3f-55e0-4f52-a2d8-efcc5a42eec6`, https://claude.ai/artifact/L3cPVvomU7VqUtPZSNkaiq). Read its `project/README.md` and `project/tokens.json` before any UI work, and treat them as the source of truth. `src/tokens.css` is a copy of the tokens: update it from the artifact, never the other way round. If the artifact and this file disagree, the artifact wins.

Rules that apply to every change:

- The diagram is the hero. Chrome stays quiet: `paper` ground, white `surface` panels, `hairline` borders, `ink` text. Cyan `accent` is for the one primary action only. Selection and focus use `accent-strong`.
- Colour is a category, never decoration: violet compute, green data, amber people, coral risk, cyan "look here". On nodes it appears only as the tint fill with the full colour as outline and `ink` for the label.
- Lines are 1.5px (`stroke-edge`) in `line`, with open arrowheads and right-angle elbows by default. Selected things are 2.5px (`stroke-bold`) in `accent-strong`. Dashed means something (async, optional, planned).
- Everything snaps to 8px. Canvas dots are 1.5px every 16px. Nodes use 6px radius and `shadow-node`, start and end nodes are pills, decisions are sharp diamonds.
- Fonts: Bricolage Grotesque (display), Instrument Sans (UI), Monaspace Neon (labels, code, uppercase eyebrows). Icons are 16px, 1.4px stroke, round caps, never filled, no emoji.
- Motion is 120ms ease-out and must respect `prefers-reduced-motion`.
- Copy: sentence case, verbs on buttons ("Add node", "Export SVG"), say what happened then what to do, no exclamation marks. Use "Node", "Edge", "Canvas" in product text.
- Dark theme is `data-theme="dark"` on the root. Never hard-code a colour in the editor chrome, use the tokens.

## Code rules

- The `Doc` (`src/types.ts`) is the only source of truth, and the SVG is rendered from it. Never store derived data in it. Optional fields are omitted, never `null`, so a JSON round trip is exact.
- Diagram content stores literal values (hex colours, numbers), not CSS variables, because exports must be self-contained. Editor chrome (grid, handles, panels) may use variables.
- `diagramMarkup()` in `src/render.ts` is the export path: it must never include the grid, handles or guides.
- Exported text must not depend on web fonts (PNG export taints on cross-origin fonts): use a system fallback or embed the font.
- Checks before finishing: `npx tsc --noEmit && npm test && npx vite build`.

## Decisions

- The product name is **Edgewise** (decided 23 December 2026), matching the design system. File names are lowercase `edgewise-*`.
- What is displayed is what is stored. Diagram colours (fill, outline, `textColor`, connector colour) are literal values in the document, so a saved, exported or reopened diagram looks exactly as it did on screen, in either theme. Do not add a displayed property that the file format cannot carry. Pan, zoom and selection are editor state and are not saved.
- Shapes carry their own text colour (`style.textColor`, default the `ink` token `#14213d`), so text can be made light on a dark canvas.
