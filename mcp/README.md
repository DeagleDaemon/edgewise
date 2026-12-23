# Edgewise MCP server

Lets Claude Code (or any MCP client) write a diagram as code and get back a diagram file, an SVG or a PNG. It uses the same parser, layout and renderer as the app, so an export looks like the app's export.

## Use the public server

The public server needs an Edgewise account, as does the whole app (the service itself checks the sign-in, so it holds wherever it runs). Accounts are made by an administrator (`deploy/admin.sh <ssh-host> create-user <email>`); nobody can sign themselves up.

1. Sign in at `https://edgewise.nulldev.co.za`, open Account (the person icon in the top bar) and create an access token. The dialog shows the full command once:

```sh
claude mcp add --transport http edgewise https://edgewise.nulldev.co.za/mcp --header "Authorization: Bearer ew_pat_..."
```

2. Sign-ins, token changes and the tools you call (by name, never the diagram code) go in an audit log that an administrator can read.
3. Revoke the token under Account whenever you like; it stops working at once. A disabled account's tokens stop too.

The tools are the same, but the server never touches files. `create_diagram` returns the text of the `.json` file, `export_diagram` returns the SVG as text or the PNG as an image (add `format: "png"`), and `read_diagram` takes the file's text (`json`) instead of a path. Ask Claude to save the result where you want it. Diagram code is not logged or kept.

Limits: 20,000 characters of code, 300 nodes and groups, 600 edges, PNG up to 4096 px, and a request rate per address and per account (a burst of 20, then 60 a minute). Over the limit you get a clear error or a 429.

## Run it on your machine

```sh
cd mcp
npm install
npm run build
claude mcp add edgewise -- node "$(pwd)/dist/server.js"
```

Add `--scope user` to `claude mcp add` to use it from every project. Run `npm test` in this folder to check the server end to end.

## Tools (local server)

| Tool | What it does |
|---|---|
| `syntax_reference` | The diagram language on one page. |
| `check_code` | Validates code and reports each problem with its line number. Writes nothing. |
| `create_diagram` | Code to an Edgewise `.json` file. Open it in the app with Open. The code is kept inside the file, so it shows in the code pane. |
| `export_diagram` | Code, or a saved `.json`, to an `.svg` or `.png`. Options: `theme`, `background` (`transparent`, `white` or a hex color), `scale` for PNG. |
| `read_diagram` | A saved `.json` back to code, so it can be edited and created again. A diagram drawn by hand is described from its structure, which loses positions. |
| `save_diagram` | Code to a new diagram stored in your Edgewise account (public server only, with your access token). It appears on the dashboard in the app. It never replaces an existing diagram, and the account holds up to 200. |

Relative paths start in the folder Claude Code was launched from. Only `.json`, `.svg` and `.png` files are written.

## Fonts in PNG

The PNG is drawn with system fonts (the app's export does not embed web fonts either). The server asks for Helvetica and Menlo; on Linux it loads DejaVu Sans from `/usr/share/fonts` if present. Otherwise set `EDGEWISE_FONT` and `EDGEWISE_MONO_FONT` to installed families, or `EDGEWISE_FONT_FILES` to a comma-separated list of font files.
