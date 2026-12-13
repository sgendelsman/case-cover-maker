# Case Cover Maker

Make printable cover art for Blu-ray, 4K and DVD cases in your browser. Everything runs on the page: nothing is uploaded anywhere, and your work autosaves in the browser.

## Case sizes

| Case | Full wrap (mm) | Spine (mm) |
|---|---|---|
| Blu-ray standard | 264 × 148 | 12 |
| Blu-ray slim | 257 × 148 | 5 |
| Blu-ray multi-disc | 266 × 148 | 14 |
| Blu-ray multi-disc | 270 × 148 | 15 |
| Blu-ray box set | 276 × 148 | 24 |
| DVD standard | 273 × 183 | 14 |
| DVD slim | 266 × 183 | 7 |

## How to make a cover

1. Pick the case type at the top left. The sliders button next to it holds bleed, background color and guide settings. Turn on bleed if you trim with a paper cutter and want no white slivers at the edges.
   Rulers around the cover show centimetres and millimetres, counting from 0,0 at the cover's top-left corner. With bleed on, the bleed reads as negative numbers. The rulers can be turned off in the same settings.
2. Add pictures: drop scans onto the cover, paste one from the clipboard, or use **Picture** in the toolbar at the bottom. A wide picture fills the whole wrap and a tall one fills the front; dropping onto the spine fills the spine. Use **Fill** in the side panel to move it to another area. Drag to move, drag a corner to resize, or drag the round handle to rotate.
3. Add titles with **Text**, and a colored strip for the top of the front or spine with **Banner**. Banner labels use a Blu-ray style font; switch a banner to Arial in its Font setting, or pick "Blu-ray style" for any text. Upload your own logo as a picture if you want one.
4. Switch to **Inside** for a reversible cover's inside art.
5. **3D Preview** shows your cover on a case standing upright and half open, with a disc inside. Drag to look around, scroll to zoom, and use the sliders to turn the case and open or close it. It needs an internet connection the first time, to load the 3D library.
6. **Export** saves a 300 DPI PNG, or prints straight to the printer at the real size with crop marks.

## Saving projects to GitHub

**Projects** (top left) saves covers to the private repo `sgendelsman/case-cover-projects`, one file per project in `projects/`, so you can open them on any computer. The first time, paste a GitHub fine-grained token with **Contents: Read and write** on that repo. The token stays in the browser and is never saved inside a project.

From the Projects window you can save (or type a new name to save a copy), open a saved project, start a new one, or delete one; deleting asks "Are you sure?" first. Ctrl+S (⌘S on a Mac) saves the open project. An orange dot next to Projects means the open project has changes that aren't saved to GitHub yet.

When printing, choose landscape and 100% scale (or "Actual size"). A Blu-ray cover fits on Letter paper. A DVD cover is 273 mm wide, so on Letter it needs a printer that can print borderless; otherwise use Legal or Tabloid.

## Credits

Banner lettering uses the "Blue Rays" font by Daniel P. Lyons, free for personal use.

## Shortcuts

| Key | Does |
|---|---|
| Ctrl+Z / Ctrl+Y | Undo / redo |
| Arrow keys | Nudge 0.5 mm (Shift for 5 mm) |
| Delete | Delete the selected layer |
| Ctrl+D | Duplicate |
| Alt while dragging | Turn off snapping |
| Mouse wheel | Resize the selected layer |

## Running it

Open `index.html` in a browser, or serve the folder with any static server. It works as a GitHub Pages site with no build step.
