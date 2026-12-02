# Partsmith

An AI-assisted CAD app in a single HTML page. Describe a part and the assistant models it; edit features, sketch, split parts for printing, make 2D drawings, and export to Fusion 360 (parametric Python script) or STL/OBJ.

## Features
- Feature-based solid modelling (box, cylinder, sphere, cone, torus, prism, sketch extrudes, imported meshes) with CSG run in a Web Worker
- Assistant that edits the model and drives the app (views, selection, move/rotate parts, mesh repair, markup, exports); one chat per project
- Import STL/OBJ, mesh check and repair (also adds Fusion's Mesh Repair step to the exported script)
- Print layout with auto-orient, per-part print kit
- Fusion 360 package export, 2D drawings (SVG/PNG)
- Project tabs, undo/redo, pins and rulers, section view, move/rotate gizmo, dockable panels

## Layout
| File | Purpose |
| --- | --- |
| `core.js` | Geometry, CSG, evaluation, exports, Fusion script generator, mesh repair |
| `drawing.js` | 2D drawing generator |
| `app.js` | UI, viewport, assistant |
| `shell.html` | Markup and styles |
| `sample.js` | Sample project |
| `build.js` | Assembles everything into `index.html` |

## Build
```
node build.js
```
Open `index.html` in a browser. The assistant and cloud saving need the page to run as a Claude artifact; everything else works standalone.

## Windows app
Download `Partsmith-Setup-x.y.z.exe` (installer) or `Partsmith-x.y.z-portable.exe` (no install) from [Releases](../../releases). Releases are built by GitHub Actions (`.github/workflows/release.yml`) whenever the `version` in `desktop/package.json` changes on `main`, or a `v*` tag is pushed. The exe is unsigned, so Windows SmartScreen may ask you to click "More info → Run anyway".

Build it yourself on Windows: `cd desktop && npm install && npm run dist` (or `npm start` to run without packaging).

## Assistant through your Claude Code
Outside claude.ai the assistant uses your own [Claude Code](https://docs.claude.com/en/docs/claude-code) install, so it runs on your Claude subscription or API key.

1. Install Claude Code: `npm install -g @anthropic-ai/claude-code`
2. Run `claude` once in a terminal and sign in.
3. **Desktop app:** just open Partsmith; the chat says "Assistant connected to your Claude Code".
   **Browser (index.html opened from disk):** run `node bridge/claude-bridge.js` and reload the page. The bridge listens only on 127.0.0.1:4417 and only accepts pages opened from disk or localhost.

Prompts run headless (`claude -p`) with tools off (only `Read`, for an attached image). Simple requests use Sonnet, larger designs your default model; set `PARTSMITH_MODEL` to force one.
