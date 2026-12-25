<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
# FortneyMFG Hardware Viewer

Shared, self-contained 3D WebGL viewer for Fortney Manufacturing LLC electrical designs and
KiCad board exports. The engine lives here once; each hardware repository carries only a small
`viewer.json` manifest and its GLB model assets.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="viewer/brand/fortneymfg-wordmark-white.svg">
    <source media="(prefers-color-scheme: light)" srcset="viewer/brand/fortneymfg-wordmark-color.svg">
    <img src="viewer/brand/fortneymfg-wordmark-color.svg" alt="FortneyMFG" width="360">
  </picture>
</p>

## What is shared

| Piece | Where | Purpose |
|---|---|---|
| Viewer shell | `viewer/template.html`, `viewer/app.css` | FortneyMFG masthead, collapsible sidebar, sticky action dock, canvas layer/explode dock, responsive drawer, inspector and toast |
| WebGL engine | `viewer/app.js` | GLB parsing, mipmapped embedded/alpha-tested textures, node toggles, indexed/multi-primitive meshes, node transforms, soft ground shadow, smooth orbit/pinch/zoom including underside, 3/4 Top / 3/4 Bottom presets, click-to-inspect, exploded view, URL state, auto-fit or manifest frames |
| Builder | `tools/build_viewer.py` | Validates the manifest and embeds GLBs + CSS + JS into one offline HTML file |
| Brand assets | `viewer/brand/` | Official FortneyMFG wordmark and favicon (all rights reserved) |
| Manifest contract | `schema/fortney-viewer.schema.json` | `fortney.hardware-viewer/v1` |
| Pages workflow | `.github/workflows/pages.yml` | Reusable GitHub Actions Pages build/deploy for design repos |

There is deliberately no hardware model, catalog, or board-specific Python in this repository.
The generated page is a single HTML artifact with base64 GLBs; it works on GitHub Pages, from
disk, or over a USB stick with no network.

## Using it from a hardware repository

1. Put one or more exported `.glb` files in the repository (or generate them in CI/locally).
2. Add a minimal `viewer.json` next to them:

```json
{
  "schema": "fortney.hardware-viewer/v1",
  "page": {
    "title": "My Board | FortneyMFG",
    "eyebrow": ["Open hardware", "KiCad 8", "CERN-OHL-S-2.0"],
    "kicker": "MY BOARD",
    "heading_html": "Main <span>Board</span>",
    "lead_html": "Short description with only the information needed to read the 3D model.",
    "specs": [
      {"label": "Size", "value": "100 &times; 100 mm"},
      {"label": "Layers", "value": "6"},
      {"label": "Status", "value": "placement draft"}
    ],
    "note_html": "Optional footer note about model approximations and keepouts."
  },
  "groups": [
    {
      "id": "board",
      "title": "Board",
      "items": [
        {
          "id": "board",
          "label": "Main board assembly",
          "tag": "3D export",
          "tag_style": "navy",
          "meta": "Exported GLB from KiCad; toggle hidden nodes/refs via additional items if needed.",
          "glb": "models/board.glb",
          "default": true
        }
      ]
    }
  ],
  "build": {"outputs": ["docs/index.html"]}
}
```

3. Build locally from a sibling checkout:

```powershell
git clone https://github.com/FortneyManufacturingLLC/hardware-viewer ../hardware-viewer
python ../hardware-viewer/tools/build_viewer.py viewer.json
# or validate only:
python ../hardware-viewer/tools/build_viewer.py viewer.json --check
# override outputs:
python ../hardware-viewer/tools/build_viewer.py viewer.json -o docs/index.html -o exports/board-viewer.html
```

4. Deploy GitHub Pages with the shared workflow. Set the repository Pages source to
   **GitHub Actions**, then add:

```yaml
name: Pages
on:
  push:
    branches: [main]
  workflow_dispatch:
permissions:
  contents: read
  pages: write
  id-token: write
jobs:
  viewer:
    uses: FortneyManufacturingLLC/hardware-viewer/.github/workflows/pages.yml@main
    with:
      viewer-config: viewer.json
      artifact-path: docs
```

Any future change to the shared palette, controls, WebGL engine, or camera behavior reaches all
designs on their next Pages build; design repositories never need to copy `app.js`/`app.css`.

### Per-project branding (optional, no fork needed)

A consuming repository with its own identity can override the masthead wordmark, favicon,
wordmark width and shell colours in its own `viewer.json`:

```json
"brand": {
  "wordmark": "assets/brand/wordmark-white.svg",
  "favicon": "assets/brand/favicon.svg",
  "wordmark_width": 240,
  "theme": {
    "primary": "#1f2f5f",
    "primary_dark": "#141f42",
    "accent": "#a51e36",
    "masthead_top": "#2a3f7a",
    "masthead_bottom": "#18264d",
    "masthead_border": "#74c4d6",
    "stage": "#eef2f6"
  }
}
```

Paths are relative to the manifest. `wordmark` and `favicon` must point to SVG files
(≤ 512 KB); `wordmark_width` is an optional desktop masthead width from 120 to 360 px
(default 172; narrow screens cap it at 156). All four fields are optional and an omitted field
keeps the FortneyMFG default. The consumer's SVG files stay in the consumer repository and are
embedded in its generated HTML, so non-FortneyMFG projects never need to copy this repository or
its brand assets. The FortneyMFG marks in `viewer/brand/` remain all rights reserved — supply
your own marks rather than copying them. All page text (`title`, `eyebrow`, `mark_html`,
`stage_badge`, etc.) was already per-manifest.

`brand.theme` is an optional set of 6-digit hex colours appended as CSS custom properties after
the default stylesheet. Supported keys: `primary`, `primary_dark`, `primary_soft`, `accent`,
`masthead_top`, `masthead_bottom`, `masthead_border` and `stage`. `accent` drives the kicker,
heading emphasis, stage mark, status dot and inspector top rule; the masthead gradient uses
`masthead_top` → `primary` → `masthead_bottom` with `masthead_border` underneath. The
`<meta name="theme-color">` follows `primary`. Omitted keys keep the defaults, so existing
manifests are unchanged.

## Manifest features

- **Brand overrides (`brand`):** optional `wordmark` and `favicon` SVG paths, `wordmark_width`
  and `theme` colour overrides replace the default FortneyMFG masthead, page icon and shell
  colours (see "Per-project branding").
- **GLB paths** are relative to `viewer.json`. Files are deduplicated and embedded once.
- **Whole GLB or named nodes:** omit `node`/`nodes` to toggle the whole GLB, or set
  `"node": "J1"` / `"nodes": ["J1", "U3"]` to expose top-level or nested GLB nodes. Use
  `"exclude_nodes": ["J5", "J6"]` to draw everything except specific nodes. Node names from
  `tools/name_rx_glb_nodes.py` / KiCad exports work directly. Repeated node names merge.
- **Arbitrary glTF transforms:** node translation, rotation, scale and matrix are applied in
  the viewer; primitives can be indexed, non-indexed, or have multiple primitives per mesh.
  Embedded glTF base-colour textures (`TEXCOORD_0` + PNG/JPEG `images`/`textures`) are rendered
  in WebGL and preserved in `visible_glb` exports; `alphaMode: "MASK"` + `alphaCutoff` are
  supported so real drill cut-outs can show through overlay textures. This is used for KiCad
  copper/silkscreen surface overlays. Camera orbit smoothly crosses under the board; built-in
  views are `3/4 Top` (`iso`), `3/4 Bottom` (`bottom`), Top, Front and Side.
- **Groups:** `kind: "reference"` marks an optional overlay excluded from Show all/Hide all and
  the node count. Other groups are controllable layers.
- **Configurator controls (`controls`):** checkbox and select inputs grouped into sections.
  Control values can show/hide hidden `layers` through `when` conditions (a value or array of
  allowed values), and can substitute into download filenames/keys. Hidden layers can also use
  `translation: [x,y,z]` in metres (for example carrier boards at different stack heights).
  Select options may carry a `code`, and checkboxes may carry `true_code`/`false_code`, for use
  in stable configuration identifiers.
- **Configuration identifiers (`identifiers`):** read-only templated IDs shown above downloads
  with Copy buttons (for example a PCB build ID and a carrier-footprint ID). Identifier IDs are
  also available as placeholders in download filenames, zip filenames, keys and README text.
- **Downloads (`downloads` + `attachments`):**
  - `visible_glb` exports the currently visible scene as a merged, self-contained GLB in the
    browser (applies all node transforms, exploded-view offsets and material colours);
  - `text` / `zip` use prebuilt maps from a repository JSON file keyed by control values, with
    `{control}` and `{identifier}` placeholders in filenames/keys/zip filenames/READMEs; zips can
    include embedded binary attachments (for example STEP models) and a README;
  - `kicad_pcb` wraps the selected footprint text in a minimal KiCad board outline using the
    download's `board` dimensions and placement, producing a ready-to-open starter PCB.
  - A **PNG** toolbar action always saves the current 3D view; the sticky action dock exposes the
    primary download, the current identifier/copy button, share-link copy and an expandable export
    tray with every identifier and download.
- **Presets, constraints and share URLs:** `presets` add quick configurator buttons (control
  values plus optional `view`); `constraints` show live error/warn/info status cards for an active
  `when` condition; `auto_select` rules apply dependent control values after a user change (for
  example enabling one option automatically selects the matching companion option), optionally
  scoped to specific `on` control ids and `when` conditions; non-default control values, scene-layer
  visibility, camera view and exploded position are written to the URL and restored on reload.
- **Canvas layer controls:** `canvas_controls` promotes visibility checkboxes (for example eval
  board / carrier board) to compact toggle chips on the canvas instead of the sidebar. Scene groups
  live in the canvas **Layers** popover with Show all / Hide all and Solo.
- **Exploded view:** add `explode: {enabled, max_mm, label}` and set `"explode": 1` (or another
  multiplier) on layers/items to make them lift along +Y from the canvas slider.
- **Slide control with detent snap stops:** add `slide: {enabled, label, axis, direction,
  travel_mm, stops_mm, snap_mm, closed_label, open_label, stop_label, sets}` and set
  `"slide": 1` (or another multiplier) on the layers/items that should travel (for example a
  sliding lid, while the box stays put). The control sits bottom-center: while dragging, the
  thumb is magnetically pulled to any stop within `snap_mm`, and on release it eases to the
  nearest stop; arrow keys / Home / End step detent-to-detent. `sets` is an array of
  `{when, travel_mm, stops_mm}` entries so different configurator states can have their own
  travel and stop list (the first matching `when` wins). Stops include `0` (closed) and
  `travel_mm` (open) automatically; tick marks are drawn at every stop. `axis` uses glTF model
  axes (`x` = model length, `y` = up, `z` = across). The current position (mm) is written to
  the URL as `s` and read back on reload.
- **Component inspector:** `inspector` maps GLB node names to title/subtitle/badge/description,
  fields and links; clicking a visible component opens an inspector card and selection marker.
  Its picking is done in the browser against the embedded geometry.
- **Solo:** non-reference items get a Solo button. Mark one item `"solo_anchor": true` (for
  example, a connector header) so soloing another layer keeps the anchor visible.
- **Camera:** omit `camera.frames` to auto-fit all GLBs (portrait-aware horizontal/vertical fit);
  or provide named frames/views for a precise hero angle. `camera.views` merges onto built-in
  `iso` (3/4 Top), `bottom` (3/4 Bottom), `top`, `front` and `side` presets. An item's
  `"frame": "board"` switches framing while it is visible. With no `camera.frames`, set
  `"camera": {"auto_fit_controls": true}` to re-fit the visible geometry automatically when a
  configurator control or preset changes the visible parts (useful when options switch whole
  boards or reference stacks in and out). Fit, Reset, fullscreen, pinch zoom and keyboard Escape
  are built in.
- **Cards:** `label`, `tag`, `tag_style` (`navy`/`silver`), `meta` lines, highlighted
  `dockline`, optional `slug`/`show_id`.
- **Outputs:** `build.outputs` lists repo-relative HTML outputs; `-o/--out` overrides.

The authoritative field reference is [`schema/fortney-viewer.schema.json`](schema/fortney-viewer.schema.json)
and the builder error messages.

## Current consumers

| Design | Mode | Config |
|---|---|---|
| [CRSF / ELRS Receiver Bay](https://github.com/FortneyManufacturingLLC/CRSF-ELRS-Receiver-Bay) | Pages via shared workflow; committed artifact + offline copy | [`viewer.json`](https://github.com/FortneyManufacturingLLC/CRSF-ELRS-Receiver-Bay/blob/main/viewer.json) |
| [UM982 Evaluation Board](https://github.com/FortneyManufacturingLLC/UM982-Evaluation-Board) | Pages via shared workflow; configurable eval board + carrier footprint/3D downloads | [`viewer.json`](https://github.com/FortneyManufacturingLLC/UM982-Evaluation-Board/blob/main/viewer.json) |
| [HawkWorks Pixhawk 6X Reference](https://github.com/viterbo-hawkworks/pixhawk-6x-reference) | Pages via shared workflow; per-project `brand` override with HawkWorks SVG marks (cross-organization consumer, no fork) | [`viewer.json`](https://github.com/viterbo-hawkworks/pixhawk-6x-reference/blob/main/viewer.json) |
| [CM5 AIO V1](https://github.com/FortneyManufacturingLLC/CM5-AIO-V1) | Local-only (private; GLB embeds non-redistributable third-party CAD) | [`viewer.json`](https://github.com/FortneyManufacturingLLC/CM5-AIO-V1/blob/main/viewer.json) |

Each repo keeps only its manifest + GLB assets (the CM5 viewer writes into the git-ignored
`preview/` folder and is intentionally not deployed to Pages).

## FortneyMFG house style

FortneyMFG electrical design repositories intentionally share one identity:

- Navy `#19457D` and Cool Silver `#BCC4CC` from the FortneyMFG brand library
- Official wordmark in the masthead and favicon embedded in every page (the default when
  `brand` is not set)
- Flat technical/spec-sheet surfaces, grid stage, compact uppercase labels, navy primary
  buttons, no per-project palette forks or emoji
- Brand assets in `viewer/brand/` remain all rights reserved; do not relicense them
- Projects outside FortneyMFG use the manifest `brand.wordmark` / `brand.favicon` overrides with
  their own SVG marks (see "Per-project branding") instead of forking the viewer or reusing the
  FortneyMFG marks

## Image-capture / workflow compatibility

This repo only consumes `.glb` outputs. A separate reusable image-capture or KiCad-export
workflow can drop GLBs and use the same manifest contract; if capture tools need to publish
snapshots, keep them outside this repository and point `viewer.json` at the resulting GLBs.
That keeps the viewer central and the rendering workflow independent.

## Licensing

- Viewer code, builder and workflow: **GPL-3.0-only** (`LICENSES/GPL-3.0-only.txt`)
- Documentation and schema text: **CC-BY-SA-4.0** (`LICENSES/CC-BY-SA-4.0.txt`)
- FortneyMFG wordmark, icon and favicon in `viewer/brand/`: **All rights reserved** (`TRADEMARKS.md`)

`Copyright (c) 2026 Fortney Manufacturing LLC`
