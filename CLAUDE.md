# Edgewise

A diagram editor: shapes, connectors with configurable arrows, drag and drop, a guided canvas. Documents save and load as JSON and export to SVG and PNG, transparent or opaque. Vite, TypeScript, no runtime dependencies.

## Design system (active)

The design system lives in the folder `/Users/hannoa/www/designs/edgewise` (the older artifact "Edgewise design system" is stale, ignore it). Read its `README.md`, `tokens.json` and component READMEs before any UI work and treat them as the source of truth. `src/tokens.css` is a copy of its tokens: update it from the folder, never the other way round. If the folder and this file disagree, the folder wins, except for the decisions below, which were made on 23 December 2026 and written back into the folder.

**Keep in sync:** the folder and the "Edgewise design system" artifact (slug `9a3aee3f-55e0-4f52-a2d8-efcc5a42eec6`, files under `project/`) must always match. Any change to one is made to the other in the same piece of work, then compare hashes of both sides and report any difference.

Decisions: three-column layout kept. Nodes have no fill by default; the icon chip, fill, dashed outline and shadow are optional per node. Node default 120x40 with a 1.5px outline. Both group kinds exist: the selection group (Ctrl/Cmd+G) and the Container shape. Edges default to elbow with an open arrowhead; straight, other arrowheads and dotted are allowed options. Spelling is "color".

Rules that apply to every change:

- The diagram is the hero. Chrome stays quiet: `paper` ground, white `surface` panels, `hairline` borders, `ink` text. Cyan `accent` is for the one primary action only. Selection and focus use `accent-strong`.
- Color is a category, never decoration: violet compute, green data, amber people, coral risk, cyan "look here". On nodes it appears only in the optional icon chip; a container may take a category color (tint fill, full-color outline and label).
- Lines are 1.5px (`stroke-edge`) in `line`, with open arrowheads and right-angle elbows by default. Selected things are 2.5px (`stroke-bold`) in `accent-strong`. Dashed means something (async, optional, planned).
- Everything snaps to 8px. Canvas dots are 1.5px every 16px. Nodes use 6px radius and `shadow-node`, start and end nodes are pills, decisions are sharp diamonds.
- Fonts: Instrument Sans (display and UI), Monaspace Neon (labels, code, uppercase eyebrows). Icons are 16px, 1.4px stroke, round caps, never filled, no emoji.
- Motion is 120ms ease-out and must respect `prefers-reduced-motion`.
- Copy: sentence case, verbs on buttons ("Add node", "Export SVG"), say what happened then what to do, no exclamation marks. Use "Node", "Edge", "Canvas" in product text.
- Dark theme is `data-theme="dark"` on the root. Never hard-code a color in the editor chrome, use the tokens.

## Code rules

- The `Doc` (`src/types.ts`) is the only source of truth, and the SVG is rendered from it. Never store derived data in it. Optional fields are omitted, never `null`, so a JSON round trip is exact.
- Diagram content stores literal values (hex colors, numbers), not CSS variables, because exports must be self-contained. Editor chrome (grid, handles, panels) may use variables.
- `diagramMarkup()` in `src/render.ts` is the export path: it must never include the grid, handles or guides.
- Exported text must not depend on web fonts (PNG export taints on cross-origin fonts): use a system fallback or embed the font.
- Checks before finishing: `npx tsc --noEmit && npm test && npx vite build`.

## Decisions

- The product name is **Edgewise** (decided 23 December 2026), matching the design system. File names are lowercase `edgewise-*`.
- What is displayed is what is stored. Diagram colors (fill, outline, `textColor`, connector color) are literal values in the document, so a saved, exported or reopened diagram looks exactly as it did on screen, in either theme. Switching theme swaps every color that is exactly a swatch (`src/swatches.ts`) for its counterpart in the other theme, as one undo step; colors typed by hand have no counterpart and stay. Do not add a displayed property that the file format cannot carry. Pan, zoom and selection are editor state and are not saved.
- Shapes carry their own text color (`style.textColor`, default the `ink` token `#14213d`), so text can be made light on a dark canvas.

## Diagram code and the MCP server

- `src/dsl/` turns diagram code into a `Doc` (`parse.ts` text to tree, `layout.ts` layered layout, `build.ts` tree to `Doc`, `describe.ts` `Doc` back to code, `reference.ts` the syntax page). It is pure TypeScript with no DOM, because `mcp/` bundles it into the Node server. Keep it that way.
- The syntax follows Eraser's diagram code (nodes with `[icon:, color:]`, braces for groups, `>` `<` `<>` `-`, `: label`). Unknown properties and names are errors with a line number, never silently skipped. When the language changes, update `reference.ts`, the Syntax list in `index.html` and the CodePane README in the design system folder and artifact together.
- Generating from code replaces the canvas, as one undo step, and asks first if the canvas was changed by hand. `Doc.source` holds the code the canvas came from; it is optional, omitted when absent, and saved in the file.
- The layout puts every node and group on the 8px grid. It does not route around obstacles and has no dummy nodes for long edges (marked `shortcut:` in `layout.ts`).
- **Accounts.** Every feature needs an account, including the public MCP endpoint. Invite only: no sign-up route exists, and accounts are made with `deploy/admin.sh` (create-user, reset-password, disable, enable, delete-user, list). There is no email, so an administrator resets forgotten passwords. The application enforces this itself, not the proxy: `mcp/app.ts` serves the built files (`STATIC_DIR`) only to a browser with a valid session cookie (`ew_session`, HttpOnly, SameSite=Strict, only its SHA-256 stored), and redirects everything else to `/login`, the one public page (`public/login.html`, self-contained). Nothing is read from disk before the session check. Caddy only adds HTTPS and passes every request to the service, so if the service is down nobody gets in. `npm run serve` runs the same thing locally on the built app, and `npm run dev` runs the account service inside Vite's dev server with a gate in `vite.config.ts` (the same rule; it needs `npm --prefix mcp install` once and `DATABASE_URL` in `.env`, and stays closed with a clear message if the service cannot start). `/mcp` takes personal access tokens (`ew_pat_...`, created under Account, SHA-256 stored, shown once), never the cookie. Passwords are scrypt, at least 12 characters. Sign-in is throttled per address and per email, and changes need the site's own `Origin`. Never log passwords, tokens or cookies. The `audit_log` table records sign-ins (and failed and blocked ones), sign-outs, password changes, token creation and revocation, MCP tool names, app activity labels reported by the browser (open, save, export, generate: labels only, never content) and administrator commands, each with the time, the email as it was then and the client address; it is append-only and read in the app by administrators only (the Audit log button in the header, `GET /api/audit`, refused with 403 for anyone else; reading it is logged as `audit_viewed`). An administrator is an account with `is_admin` set by `deploy/admin.sh <ssh-host> make-admin <email>` (and `remove-admin`); there is no way to become one from the app, and no command-line view of the log. Details are short labels only, so adding an event must never put a password, token, diagram code or other content in one. Client-reported activity is a convenience, not proof; the server-side events are the record. The database is MySQL on the same machine (`DATABASE_URL`; `.env` locally, `/etc/edgewise/env` on the server, never in git); migrations are numbered entries in `mcp/store.ts` that run on start and are never edited once released. The local stdio server runs on your own machine and needs no account.
- `mcp/` is its own package (own `package.json`, run `npm run build && npm test` there). `server.ts` is the local stdio server (reads and writes files); `http.ts` is the public one (stateless Streamable HTTP, no files, never logs diagram code). Both use `tools.ts`, where `remote` mode has the size limits. Anything added to the public server must keep it file-free and bounded.

## Hosting

A static site on an existing Amazon Linux 2023 EC2 instance that already runs Caddy for other sites. Caddy serves `/var/www/edgewise/current` for the site's domain (Let's Encrypt) from its own file `/etc/caddy/sites/edgewise.caddy`, pulled in by one `import` line in the main Caddyfile. The only process is the MCP server (`mcp/dist/http.js`, systemd unit `edgewise-mcp`, loopback port 8787, behind Caddy at `/mcp`); the accounts database is the MySQL already on the box (database and user `edgewise`, made by setup). `deploy/setup-server.sh` is the one-time setup (it waits for the DNS A record before it touches Caddy); `deploy/deploy.sh <ssh-host> [git-ref]` pulls, builds on the server and switches the `current` symlink to the new release (the last three are kept). If another setup script rewrites the Caddyfile and drops the `import` line, run Edgewise's setup again. The instance, region, address, ssh host and access details are kept out of this repository (it is public): they are in the owner's local notes and `~/.ssh/config`.
