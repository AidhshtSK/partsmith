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
