# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Fortney Manufacturing LLC
"""Build a self-contained FortneyMFG hardware viewer from a manifest JSON.

Typical use from a hardware repository::

    python ../hardware-viewer/tools/build_viewer.py viewer.json

The manifest names GLB files (paths relative to the manifest), optional configurator controls,
hidden variant layers, downloadable footprint/package bundles, optional per-project branding
(`brand.wordmark` / `brand.favicon` SVG paths relative to the manifest; omitted fields keep the
FortneyMFG defaults) and output HTML paths. Every
referenced GLB is embedded as base64 and the shared FortneyMFG CSS/JS shell is inlined, so each
generated HTML file works from GitHub Pages, local disk or a USB stick without a server or
network. GLB node transforms, rotations, scales, indexed meshes and multiple primitives are
handled by the shared viewer.
"""
from __future__ import annotations

import argparse
import base64
import html
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
VIEWER_DIR = os.path.join(ROOT, "viewer")
TEMPLATE = os.path.join(VIEWER_DIR, "template.html")
APP_CSS = os.path.join(VIEWER_DIR, "app.css")
APP_JS = os.path.join(VIEWER_DIR, "app.js")
WORDMARK = os.path.join(VIEWER_DIR, "brand", "fortneymfg-wordmark-white.svg")
FAVICON = os.path.join(VIEWER_DIR, "brand", "fortneymfg-favicon.svg")

# Optional per-project brand.theme keys mapped to the CSS custom properties in viewer/app.css.
BRAND_THEME_VARS = {
    "primary": "--navy",
    "primary_dark": "--navy-dark",
    "primary_soft": "--navy-soft",
    "accent": "--accent",
    "masthead_top": "--masthead-top",
    "masthead_bottom": "--masthead-bottom",
    "masthead_border": "--masthead-border",
    "stage": "--stage",
}


class ManifestError(ValueError):
    pass


def _read_text(path: str) -> str:
    with open(path, encoding="utf-8") as f:
        return f.read()


def _resolve_rel(base_dir: str, raw: str, where: str, must_exist: bool = True) -> tuple[str, str]:
    if not isinstance(raw, str) or not raw.strip():
        raise ManifestError(f"{where}: path must be a non-empty relative path")
    if os.path.isabs(raw):
        raise ManifestError(f"{where}: path must be relative to the manifest ({raw!r})")
    abs_path = os.path.abspath(os.path.join(base_dir, raw))
    if must_exist and not os.path.isfile(abs_path):
        raise ManifestError(f"{where}: file not found: {raw!r} (resolved {abs_path})")
    key = os.path.relpath(abs_path, base_dir).replace(os.sep, "/")
    return key, abs_path


def _normalize_nodes(item_in: dict, where: str) -> tuple[list[str], list[str]]:
    nodes_in = item_in.get("nodes")
    if nodes_in is None and item_in.get("node") is not None:
        nodes_in = [item_in["node"]]
    if nodes_in is None:
        nodes_in = []
    if isinstance(nodes_in, str):
        nodes_in = [nodes_in]
    if not isinstance(nodes_in, list) or not all(isinstance(n, str) and n for n in nodes_in):
        raise ManifestError(f"{where}: node/nodes must be a string or array of strings")
    excl_in = item_in.get("exclude_nodes") or []
    if isinstance(excl_in, str):
        excl_in = [excl_in]
    if not isinstance(excl_in, list) or not all(isinstance(n, str) and n for n in excl_in):
        raise ManifestError(f"{where}: exclude_nodes must be a string or array of strings")
    return nodes_in, excl_in


def _normalize_translation(raw, where: str):
    if raw is None:
        return None
    if not isinstance(raw, list) or len(raw) != 3 or not all(isinstance(v, (int, float)) for v in raw):
        raise ManifestError(f"{where}: translation must be [x, y, z] metres")
    return [float(v) for v in raw]


def _normalize_when(raw, where: str):
    if raw is None:
        return None
    if not isinstance(raw, dict):
        raise ManifestError(f"{where}: when must be an object mapping control id to value(s)")
    return raw


def normalize_manifest(config: dict, base_dir: str) -> tuple[dict, dict[str, str]]:
    if not isinstance(config, dict):
        raise ManifestError("manifest root must be a JSON object")
    schema = config.get("schema")
    if schema and schema != "fortney.hardware-viewer/v1":
        raise ManifestError(f"unsupported schema {schema!r}; expected fortney.hardware-viewer/v1")

    # Optional per-project brand overrides: wordmark/favicon SVG paths, wordmark_width, and theme colours.
    # Omitted fields keep the FortneyMFG defaults. Paths are relative to this manifest and must be SVG files.
    brand_in = config.get("brand")
    brand: dict = {}
    if brand_in is not None:
        if not isinstance(brand_in, dict):
            raise ManifestError("brand must be an object with optional wordmark/favicon SVG paths, wordmark_width and theme")
        unknown = sorted(set(brand_in) - {"wordmark", "favicon", "wordmark_width", "theme"})
        if unknown:
            raise ManifestError(f"brand: unknown field(s) {unknown}; allowed: wordmark, favicon, wordmark_width, theme")
        for key in ("wordmark", "favicon"):
            raw = brand_in.get(key)
            if raw is None:
                continue
            key_path, abs_path = _resolve_rel(base_dir, raw, f"brand.{key}")
            if not key_path.lower().endswith(".svg"):
                raise ManifestError(f"brand.{key}: must be an .svg file (got {raw!r})")
            if os.path.getsize(abs_path) > 512 * 1024:
                raise ManifestError(f"brand.{key}: SVG exceeds 512 KB ({raw!r})")
            try:
                text = _read_text(abs_path)
            except (OSError, UnicodeDecodeError) as exc:
                raise ManifestError(f"brand.{key}: cannot read SVG ({raw!r}): {exc}") from exc
            if "<svg" not in text[:4096].lower():
                raise ManifestError(f"brand.{key}: not an SVG file (no <svg> element near the start): {raw!r}")
            brand[key] = key_path
        width = brand_in.get("wordmark_width")
        if width is not None:
            if isinstance(width, bool) or not isinstance(width, (int, float)) or not 120 <= width <= 360:
                raise ManifestError("brand.wordmark_width must be a number from 120 to 360 (pixels)")
            brand["wordmark_width"] = int(round(width))
        theme_in = brand_in.get("theme")
        if theme_in is not None:
            if not isinstance(theme_in, dict):
                raise ManifestError("brand.theme must be an object mapping colour names to #rrggbb values")
            unknown_theme = sorted(set(theme_in) - set(BRAND_THEME_VARS))
            if unknown_theme:
                raise ManifestError(
                    f"brand.theme: unknown field(s) {unknown_theme}; allowed: {', '.join(BRAND_THEME_VARS)}"
                )
            theme: dict[str, str] = {}
            for key, value in theme_in.items():
                if not isinstance(value, str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", value):
                    raise ManifestError(f"brand.theme.{key} must be a 6-digit hex colour like #1f2f5f (got {value!r})")
                theme[key] = value.lower()
            brand["theme"] = theme

    groups_in = config.get("groups") or []
    controls_in = config.get("controls") or []
    layers_in = config.get("layers") or []
    if not isinstance(groups_in, list) or not isinstance(controls_in, list) or not isinstance(layers_in, list):
        raise ManifestError("groups, controls and layers must be arrays")
    if not groups_in and not controls_in and not layers_in:
        raise ManifestError("manifest needs at least one of groups, controls or layers")

    page_in = config.get("page") or {}
    if not isinstance(page_in, dict):
        raise ManifestError("page must be an object")
    page = {
        "title": page_in.get("title") or "Hardware viewer | FortneyMFG",
        "eyebrow": page_in.get("eyebrow") or ["Open hardware", "KiCad", "FortneyMFG"],
        "kicker": page_in.get("kicker") or "",
        "heading_html": page_in.get("heading_html") or page_in.get("heading") or "",
        "lead_html": page_in.get("lead_html") or page_in.get("lead") or "",
        "specs": page_in.get("specs") or [],
        "hints": page_in.get("hints") or ["Drag to orbit", "Scroll to zoom"],
        "mark_html": page_in.get("mark_html") or "FortneyMFG <span class=\"sep\">/</span> Open hardware",
        "note_html": page_in.get("note_html") or page_in.get("note") or "",
        "labels": page_in.get("labels") or {},
        "count_noun": page_in.get("count_noun") or "nodes visible",
        "stage_badge": page_in.get("stage_badge") or "",
    }
    if not isinstance(page["specs"], list):
        raise ManifestError("page.specs must be an array")
    specs = []
    for i, s in enumerate(page["specs"]):
        if isinstance(s, str):
            specs.append({"label": "", "value": s})
        elif isinstance(s, dict):
            specs.append({"label": str(s.get("label", "")), "value": str(s.get("value", ""))})
        else:
            raise ManifestError(f"page.specs[{i}] must be a string or {{label,value}}")
    page["specs"] = specs

    glbs: dict[str, str] = {}
    seen_ids: set[str] = set()
    attachments: dict[str, str] = {}

    def add_glb(raw: str, where: str) -> str:
        key, abs_path = _resolve_rel(base_dir, raw, where)
        if key not in glbs:
            with open(abs_path, "rb") as f:
                glbs[key] = base64.b64encode(f.read()).decode("ascii")
        return key

    def normalize_item(item_in: dict, where: str, default: bool, is_layer: bool = False):
        iid = str(item_in.get("id") or "").strip()
        if not iid:
            raise ManifestError(f"{where}: id is required")
        if iid in seen_ids:
            raise ManifestError(f"duplicate item/layer id {iid!r}")
        seen_ids.add(iid)
        where = f"item {iid}"
        if item_in.get("glb") is None:
            raise ManifestError(f"{where}: glb is required")
        key = add_glb(item_in["glb"], where)
        nodes_in, excl_in = _normalize_nodes(item_in, where)
        meta = item_in.get("meta") or []
        if isinstance(meta, str):
            meta = [meta]
        if not isinstance(meta, list):
            raise ManifestError(f"{where}: meta must be a string or array")
        item = {
            "id": iid,
            "label": str(item_in.get("label") or iid),
            "tag": item_in.get("tag"),
            "tag_style": item_in.get("tag_style") or "silver",
            "meta": [str(m) for m in meta],
            "dockline": item_in.get("dockline") or "",
            "slug": str(item_in.get("slug") or iid),
            "show_id": item_in.get("show_id", not is_layer),
            "glb": key,
            "nodes": nodes_in,
            "exclude_nodes": excl_in,
            "default": bool(item_in.get("default", default)),
            "solo": item_in.get("solo", not is_layer),
            "solo_anchor": bool(item_in.get("solo_anchor", False)),
            "frame": item_in.get("frame"),
            "row_id": item_in.get("row_id"),
            "when": _normalize_when(item_in.get("when"), where),
            "translation": _normalize_translation(item_in.get("translation"), where),
            "explode": float(item_in.get("explode", 0) or 0),
            "slide": float(item_in.get("slide", 0) or 0),
        }
        if item["row_id"] is None:
            item.pop("row_id")
        return item

    groups = []
    for gi, g_in in enumerate(groups_in):
        if not isinstance(g_in, dict):
            raise ManifestError(f"groups[{gi}] must be an object")
        gid = str(g_in.get("id") or f"group{gi + 1}")
        kind = str(g_in.get("kind") or "dock")
        items_in = g_in.get("items")
        if not isinstance(items_in, list) or not items_in:
            raise ManifestError(f"group {gid}: items must be a non-empty array")
        group = {
            "id": gid, "title": str(g_in.get("title") or gid), "badge": g_in.get("badge"),
            "kind": kind, "solo": g_in.get("solo", True), "items": [],
        }
        for ii, item_in in enumerate(items_in):
            if not isinstance(item_in, dict):
                raise ManifestError(f"group {gid} item {ii}: must be an object")
            default = item_in.get("default")
            if default is None:
                default = kind != "reference"
            group["items"].append(normalize_item(item_in, f"group {gid} item {ii}", default))
        groups.append(group)

    controls = []
    seen_controls: set[str] = set()
    for ci, c_in in enumerate(controls_in):
        if not isinstance(c_in, dict):
            raise ManifestError(f"controls[{ci}] must be an object")
        cid = str(c_in.get("id") or "").strip()
        if not cid:
            raise ManifestError(f"controls[{ci}]: id is required")
        if cid in seen_controls:
            raise ManifestError(f"duplicate control id {cid!r}")
        seen_controls.add(cid)
        ctype = c_in.get("type")
        if ctype not in ("checkbox", "select"):
            raise ManifestError(f"control {cid}: type must be checkbox or select")
        ctrl = {
            "id": cid, "type": ctype, "label": str(c_in.get("label") or cid),
            "section": str(c_in.get("section") or "Configure"),
            "help": str(c_in.get("help") or ""),
            "wide": bool(c_in.get("wide", ctype == "checkbox" or False)),
        }
        if ctype == "checkbox":
            ctrl["default"] = bool(c_in.get("default", True))
        else:
            opts_in = c_in.get("options")
            if not isinstance(opts_in, list) or not opts_in:
                raise ManifestError(f"control {cid}: select needs a non-empty options array")
            opts = []
            for oi, o in enumerate(opts_in):
                if isinstance(o, dict):
                    val = o.get("value")
                    lab = str(o.get("label", val))
                    opt = {"value": val, "label": lab}
                    if o.get("code") is not None:
                        opt["code"] = str(o["code"])
                else:
                    val = o
                    lab = str(o)
                    opt = {"value": val, "label": lab}
                if val is None:
                    raise ManifestError(f"control {cid}: option {oi} needs a value")
                opts.append(opt)
            vals = [o["value"] for o in opts]
            default = c_in.get("default", vals[0])
            if default not in vals:
                raise ManifestError(f"control {cid}: default {default!r} not in options")
            ctrl["options"] = opts
            ctrl["default"] = default
        if ctype == "checkbox":
            if c_in.get("true_code") is not None:
                ctrl["true_code"] = str(c_in["true_code"])
            if c_in.get("false_code") is not None:
                ctrl["false_code"] = str(c_in["false_code"])
        controls.append(ctrl)

    control_by_id = {c["id"]: c for c in controls}

    def normalize_control_value(ctrl: dict, value, where: str):
        if ctrl["type"] == "checkbox":
            if isinstance(value, str):
                return value.strip().lower() in ("1", "true", "yes", "on")
            return bool(value)
        for opt in ctrl.get("options", []):
            if str(opt["value"]) == str(value):
                return opt["value"]
        raise ManifestError(f"{where}: {value!r} is not an option of control {ctrl['id']!r}")

    def normalize_when_values(raw, where: str):
        when = _normalize_when(raw, where)
        if not when:
            return when
        out = {}
        for cid, expected in when.items():
            if cid not in control_by_id:
                raise ManifestError(f"{where}: unknown control {cid!r} in when")
            ctrl = control_by_id[cid]
            if isinstance(expected, list):
                out[cid] = [normalize_control_value(ctrl, v, where) for v in expected]
            else:
                out[cid] = normalize_control_value(ctrl, expected, where)
        return out

    # Normalize per-item when conditions too (items were normalized before controls).
    for g in groups:
        for it in g["items"]:
            if it.get("when"):
                it["when"] = normalize_when_values(it["when"], f"item {it['id']}")
    canvas_controls = []
    raw_canvas_controls = config.get("canvas_controls") or []
    if not isinstance(raw_canvas_controls, list):
        raise ManifestError("canvas_controls must be an array")
    for ci, entry in enumerate(raw_canvas_controls):
        if isinstance(entry, str):
            cid, label = entry, None
        elif isinstance(entry, dict):
            cid = entry.get("control") or entry.get("id")
            label = entry.get("label")
        else:
            raise ManifestError(f"canvas_controls[{ci}] must be a control id or object")
        if cid not in control_by_id:
            raise ManifestError(f"canvas_controls[{ci}]: unknown control {cid!r}")
        if control_by_id[cid]["type"] != "checkbox":
            raise ManifestError(f"canvas_controls[{ci}]: control {cid!r} must be a checkbox")
        canvas_controls.append({
            "control": cid,
            "label": str(label or control_by_id[cid]["label"]),
        })

    presets = []
    raw_presets = config.get("presets") or []
    if not isinstance(raw_presets, list):
        raise ManifestError("presets must be an array")
    seen_presets: set[str] = set()
    for pi, p_in in enumerate(raw_presets):
        if not isinstance(p_in, dict):
            raise ManifestError(f"presets[{pi}] must be an object")
        pid = str(p_in.get("id") or f"preset{pi + 1}").strip()
        if not pid or pid in seen_presets:
            raise ManifestError(f"presets[{pi}]: id must be unique and non-empty")
        seen_presets.add(pid)
        p_controls = p_in.get("controls") or {}
        if not isinstance(p_controls, dict):
            raise ManifestError(f"preset {pid}: controls must be an object")
        norm_controls = {}
        for cid, val in p_controls.items():
            if cid not in control_by_id:
                raise ManifestError(f"preset {pid}: unknown control {cid!r}")
            norm_controls[cid] = normalize_control_value(control_by_id[cid], val, f"preset {pid}")
        preset = {
            "id": pid,
            "label": str(p_in.get("label") or pid),
            "controls": norm_controls,
        }
        if p_in.get("description"):
            preset["description"] = str(p_in["description"])
        if p_in.get("view"):
            preset["view"] = str(p_in["view"])
        presets.append(preset)

    constraints = []
    raw_constraints = config.get("constraints") or []
    if not isinstance(raw_constraints, list):
        raise ManifestError("constraints must be an array")
    seen_constraints: set[str] = set()
    for ci, c_in in enumerate(raw_constraints):
        if not isinstance(c_in, dict):
            raise ManifestError(f"constraints[{ci}] must be an object")
        cid = str(c_in.get("id") or f"constraint{ci + 1}").strip()
        if not cid or cid in seen_constraints:
            raise ManifestError(f"constraints[{ci}]: id must be unique and non-empty")
        seen_constraints.add(cid)
        level = str(c_in.get("level") or "warn").lower()
        if level not in ("error", "warn", "info"):
            raise ManifestError(f"constraint {cid}: level must be error, warn or info")
        message = str(c_in.get("message") or "").strip()
        if not message:
            raise ManifestError(f"constraint {cid}: message is required")
        constraints.append({
            "id": cid,
            "level": level,
            "when": normalize_when_values(c_in.get("when") or {}, f"constraint {cid}"),
            "message": message,
        })

    auto_select = []
    raw_auto_select = config.get("auto_select") or []
    if not isinstance(raw_auto_select, list):
        raise ManifestError("auto_select must be an array")
    seen_auto_select: set[str] = set()
    for ai, a_in in enumerate(raw_auto_select):
        if not isinstance(a_in, dict):
            raise ManifestError(f"auto_select[{ai}] must be an object")
        aid = str(a_in.get("id") or f"auto{ai + 1}").strip()
        if not aid or aid in seen_auto_select:
            raise ManifestError(f"auto_select[{ai}]: id must be unique and non-empty")
        seen_auto_select.add(aid)
        on_raw = a_in.get("on")
        on = []
        if on_raw is not None:
            on_values = on_raw if isinstance(on_raw, list) else [on_raw]
            for cid in on_values:
                cid = str(cid).strip()
                if cid not in control_by_id:
                    raise ManifestError(f"auto_select {aid}: unknown control {cid!r} in on")
                on.append(cid)
        set_in = a_in.get("set") or {}
        if not isinstance(set_in, dict) or not set_in:
            raise ManifestError(f"auto_select {aid}: set must be a non-empty object")
        norm_set = {}
        for cid, val in set_in.items():
            if cid not in control_by_id:
                raise ManifestError(f"auto_select {aid}: unknown control {cid!r} in set")
            norm_set[cid] = normalize_control_value(control_by_id[cid], val, f"auto_select {aid}")
        auto_select.append({
            "id": aid,
            "on": on,
            "when": normalize_when_values(a_in.get("when") or {}, f"auto_select {aid}"),
            "set": norm_set,
        })

    def normalize_slide_stops(raw, travel: float, where: str) -> list[float]:
        if not isinstance(raw, list) or not raw:
            raise ManifestError(f"{where}: stops_mm must be a non-empty array of numbers")
        values = []
        for i, v in enumerate(raw):
            if isinstance(v, bool) or not isinstance(v, (int, float)):
                raise ManifestError(f"{where}: stops_mm[{i}] must be a number")
            fv = float(v)
            if fv < -1e-9 or fv > travel + 1e-9:
                raise ManifestError(f"{where}: stops_mm[{i}] = {fv} is outside 0..travel_mm ({travel})")
            values.append(round(min(max(fv, 0.0), travel), 4))
        values = sorted(set(values))
        if 0.0 not in values:
            values.insert(0, 0.0)
        if travel not in values:
            values.append(travel)
        return values

    slide = None
    raw_slide = config.get("slide")
    if raw_slide:
        if raw_slide is True:
            raw_slide = {}
        if not isinstance(raw_slide, dict):
            raise ManifestError("slide must be true or an object")
        if raw_slide.get("enabled", True):
            axis = str(raw_slide.get("axis") or "x").lower()
            if axis not in ("x", "y", "z"):
                raise ManifestError("slide.axis must be x, y or z (glTF model axes)")
            direction = raw_slide.get("direction", 1)
            if isinstance(direction, bool) or direction not in (1, -1, 1.0, -1.0):
                raise ManifestError("slide.direction must be 1 or -1")
            try:
                travel = float(raw_slide.get("travel_mm", 10.0))
                snap_mm = float(raw_slide.get("snap_mm", 3.0))
            except (TypeError, ValueError) as exc:
                raise ManifestError(f"slide.travel_mm/snap_mm must be numbers: {exc}") from exc
            if travel <= 0:
                raise ManifestError("slide.travel_mm must be positive")
            if snap_mm <= 0:
                raise ManifestError("slide.snap_mm must be positive")
            raw_sets = raw_slide.get("sets") or []
            if not isinstance(raw_sets, list):
                raise ManifestError("slide.sets must be an array")
            sets = []
            for si, s_in in enumerate(raw_sets):
                where_s = f"slide.sets[{si}]"
                if not isinstance(s_in, dict):
                    raise ManifestError(f"{where_s}: must be an object")
                if "travel_mm" not in s_in:
                    raise ManifestError(f"{where_s}: travel_mm is required")
                try:
                    s_travel = float(s_in["travel_mm"])
                except (TypeError, ValueError) as exc:
                    raise ManifestError(f"{where_s}: travel_mm must be a number") from exc
                if s_travel <= 0:
                    raise ManifestError(f"{where_s}: travel_mm must be positive")
                s_when = normalize_when_values(s_in.get("when") or {}, where_s)
                if not s_when:
                    raise ManifestError(f"{where_s}: when is required")
                s_stops = s_in.get("stops_mm")
                if s_stops is None:
                    s_stops = [0.0, s_travel]
                sets.append({
                    "when": s_when,
                    "travel_mm": s_travel,
                    "stops_mm": normalize_slide_stops(s_stops, s_travel, where_s),
                })
            slide = {
                "enabled": True,
                "label": str(raw_slide.get("label") or "Slide"),
                "axis": axis,
                "direction": int(direction),
                "snap_mm": snap_mm,
                "travel_mm": travel,
                "stops_mm": normalize_slide_stops(
                    raw_slide.get("stops_mm") if raw_slide.get("stops_mm") is not None else [0.0, travel],
                    travel,
                    "slide",
                ),
                "closed_label": str(raw_slide.get("closed_label") or "Closed"),
                "open_label": str(raw_slide.get("open_label") or "Open"),
                "stop_label": str(raw_slide.get("stop_label") or "Stop"),
                "sets": sets,
            }

    explode = None
    raw_explode = config.get("explode")
    if raw_explode:
        if raw_explode is True:
            raw_explode = {}
        if not isinstance(raw_explode, dict):
            raise ManifestError("explode must be true or an object")
        if raw_explode.get("enabled", True):
            explode = {
                "enabled": True,
                "max_mm": float(raw_explode.get("max_mm", 8.0)),
                "label": str(raw_explode.get("label") or "Explode"),
            }

    inspector = {}
    raw_inspector = config.get("inspector") or {}
    if not isinstance(raw_inspector, dict):
        raise ManifestError("inspector must be an object keyed by GLB node name")
    for key, info in raw_inspector.items():
        if not isinstance(info, dict):
            info = {"title": str(info)}
        fields = []
        raw_fields = info.get("fields") or []
        if not isinstance(raw_fields, list):
            raise ManifestError(f"inspector[{key}].fields must be an array")
        for fi, f_in in enumerate(raw_fields):
            if not isinstance(f_in, dict):
                raise ManifestError(f"inspector[{key}].fields[{fi}] must be an object")
            field = {"label": str(f_in.get("label") or ""), "value": str(f_in.get("value") or "")}
            if f_in.get("url"):
                field["url"] = str(f_in["url"])
            fields.append(field)
        entry = {
            "title": str(info.get("title") or key),
            "subtitle": str(info.get("subtitle") or ""),
            "badge": str(info.get("badge") or ""),
            "description": str(info.get("description") or ""),
            "fields": fields,
        }
        raw_link = info.get("link")
        if isinstance(raw_link, dict) and raw_link.get("url"):
            entry["link"] = {"label": str(raw_link.get("label") or "Open link"), "url": str(raw_link["url"])}
        elif isinstance(raw_link, str) and raw_link:
            entry["link"] = {"label": "Open link", "url": raw_link}
        inspector[str(key)] = entry

    identifiers = []
    raw_identifiers = config.get("identifiers") or []
    if not isinstance(raw_identifiers, list):
        raise ManifestError("identifiers must be an array")
    seen_identifiers: set[str] = set()
    for ii, ident_in in enumerate(raw_identifiers):
        if not isinstance(ident_in, dict):
            raise ManifestError(f"identifiers[{ii}] must be an object")
        iid = str(ident_in.get("id") or "").strip()
        if not iid:
            raise ManifestError(f"identifiers[{ii}]: id is required")
        if iid in seen_identifiers:
            raise ManifestError(f"duplicate identifier id {iid!r}")
        seen_identifiers.add(iid)
        tmpl = ident_in.get("template")
        if not isinstance(tmpl, str) or not tmpl:
            raise ManifestError(f"identifier {iid}: template is required")
        identifiers.append({
            "id": iid,
            "label": str(ident_in.get("label") or iid),
            "template": tmpl,
            "help": str(ident_in.get("help") or ""),
        })

    layers = [normalize_item(l_in, f"layers[{li}]", True, is_layer=True) for li, l_in in enumerate(layers_in)]
    for it in layers:
        if it.get("when"):
            it["when"] = normalize_when_values(it["when"], f"layer {it['id']}")

    raw_attachments = config.get("attachments") or []
    if not isinstance(raw_attachments, list):
        raise ManifestError("attachments must be an array")
    for ai, a_in in enumerate(raw_attachments):
        if not isinstance(a_in, dict) or not a_in.get("id") or not a_in.get("path"):
            raise ManifestError(f"attachments[{ai}]: needs id and path")
        aid = str(a_in["id"])
        if aid in attachments:
            raise ManifestError(f"duplicate attachment id {aid!r}")
        _, abs_path = _resolve_rel(base_dir, a_in["path"], f"attachment {aid}")
        with open(abs_path, "rb") as f:
            attachments[aid] = base64.b64encode(f.read()).decode("ascii")

    download_bundles: dict = {}
    downloads = []
    raw_downloads = config.get("downloads") or []
    if not isinstance(raw_downloads, list):
        raise ManifestError("downloads must be an array")
    for di, d_in in enumerate(raw_downloads):
        if not isinstance(d_in, dict):
            raise ManifestError(f"downloads[{di}] must be an object")
        did = str(d_in.get("id") or f"download{di + 1}")
        kind = d_in.get("kind") or "visible_glb"
        if kind not in ("text", "zip", "visible_glb", "kicad_pcb"):
            raise ManifestError(f"download {did}: kind must be text, zip, visible_glb or kicad_pcb")
        dl = {
            "id": did, "kind": kind, "label": str(d_in.get("label") or did),
            "filename": str(d_in.get("filename") or f"{did}.bin"),
            "key": str(d_in.get("key") or ""),
            "field": str(d_in.get("field") or "footprint"),
        }
        if d_in.get("help"):
            dl["help"] = str(d_in["help"])
        if kind in ("text", "zip", "kicad_pcb"):
            if not d_in.get("source"):
                raise ManifestError(f"download {did}: {kind} needs a source JSON path")
            skey, abs_path = _resolve_rel(base_dir, d_in["source"], f"download {did} source")
            if skey not in download_bundles:
                with open(abs_path, encoding="utf-8") as f:
                    download_bundles[skey] = json.load(f)
            dl["source_key"] = skey
            dl["field"] = str(d_in.get("field") or "footprint")
            if kind == "zip":
                dl["zip_filename"] = str(d_in.get("zip_filename") or "README.txt")
                dl["assets_field"] = str(d_in.get("assets_field") or "assets")
                dl["asset_prefix"] = str(d_in.get("asset_prefix") or "3d/")
                dl["readme"] = str(d_in.get("readme") or "")
        if kind == "kicad_pcb":
            board_in = d_in.get("board") or {}
            if not isinstance(board_in, dict):
                raise ManifestError(f"download {did}: board must be an object")
            dl["board"] = {
                "width": float(board_in.get("width", 100.0)),
                "height": float(board_in.get("height", 80.0)),
                "footprint_x": float(board_in.get("footprint_x", board_in.get("width", 100.0) / 2.0)),
                "footprint_y": float(board_in.get("footprint_y", board_in.get("height", 80.0) / 2.0)),
                "thickness": float(board_in.get("thickness", 1.6)),
            }
        downloads.append(dl)

    camera_in = config.get("camera") or {}
    if not isinstance(camera_in, dict):
        raise ManifestError("camera must be an object")
    camera = {}
    for k in ("fov", "default_view", "views", "view_order", "frames", "default_frame",
              "zoom_min_m", "zoom_max_m", "padding", "auto_fit_controls"):
        if k in camera_in:
            camera[k] = camera_in[k]
    if "frames" in camera:
        if not isinstance(camera["frames"], dict) or not camera["frames"]:
            raise ManifestError("camera.frames must be a non-empty object when present")
        for fname, fr in camera["frames"].items():
            if not isinstance(fr, dict) or not isinstance(fr.get("target"), list) or len(fr["target"]) != 3:
                raise ManifestError(f"camera frame {fname!r} needs target:[x,y,z]")
            if "distance" not in fr and "dist" not in fr:
                raise ManifestError(f"camera frame {fname!r} needs distance")
        if camera.get("default_frame") and camera["default_frame"] not in camera["frames"]:
            raise ManifestError(f"camera.default_frame {camera['default_frame']!r} is not in camera.frames")

    data = {
        "schema": "fortney.hardware-viewer/v1",
        "brand": brand,
        "page": page,
        "groups": groups,
        "controls": controls,
        "identifiers": identifiers,
        "layers": layers,
        "downloads": downloads,
        "download_bundles": download_bundles,
        "attachments": attachments,
        "camera": camera,
        "glbs": glbs,
        "canvas_controls": canvas_controls,
        "presets": presets,
        "constraints": constraints,
        "auto_select": auto_select,
        "explode": explode,
        "slide": slide,
        "inspector": inspector,
    }
    return data, glbs


def build(config_path: str, outs: list[str] | None = None) -> list[str]:
    config_path = os.path.abspath(config_path)
    base_dir = os.path.dirname(config_path)
    with open(config_path, encoding="utf-8") as f:
        raw_config = json.load(f)
    data, _glbs = normalize_manifest(raw_config, base_dir)

    template = _read_text(TEMPLATE)
    css = _read_text(APP_CSS)
    js = _read_text(APP_JS)
    brand_cfg = data.get("brand") or {}
    wordmark_path = os.path.join(base_dir, brand_cfg["wordmark"]) if brand_cfg.get("wordmark") else WORDMARK
    favicon_path = os.path.join(base_dir, brand_cfg["favicon"]) if brand_cfg.get("favicon") else FAVICON
    wordmark = _read_text(wordmark_path).strip()
    wordmark = re.sub(r"<svg\b", '<svg class="wordmark"', wordmark, count=1)
    with open(favicon_path, "rb") as f:
        favicon_b64 = base64.b64encode(f.read()).decode("ascii")
    # Optional brand theme: custom properties are appended after the default stylesheet so they win.
    brand_rules: list[str] = []
    if brand_cfg.get("wordmark_width"):
        brand_rules.append(f"--wordmark-w: {brand_cfg['wordmark_width']}px")
    for key, css_var in BRAND_THEME_VARS.items():
        colour = (brand_cfg.get("theme") or {}).get(key)
        if colour:
            brand_rules.append(f"{css_var}: {colour}")
    brand_css = (":root { " + "; ".join(brand_rules) + "; }") if brand_rules else ""
    if brand_css:
        css = css + "\n/* per-project brand overrides (manifest brand.theme / brand.wordmark_width) */\n" + brand_css + "\n"
    theme_color = (brand_cfg.get("theme") or {}).get("primary") or "#19457D"
    payload = json.dumps(data, separators=(",", ":"), ensure_ascii=False).replace("</", "<\\/")
    title = html.escape(str(data["page"]["title"]))
    out_html = (
        template.replace("__APP_CSS__", css)
        .replace("__APP_JS__", js)
        .replace("__WORDMARK_SVG__", wordmark)
        .replace("__FAVICON_B64__", favicon_b64)
        .replace("__TITLE__", title)
        .replace("__THEME_COLOR__", theme_color)
        .replace("__VIEWER_DATA__", payload)
    )

    if not outs:
        build_cfg = raw_config.get("build") or {}
        if isinstance(build_cfg, dict) and build_cfg.get("outputs"):
            outs = [os.path.join(base_dir, p) for p in build_cfg["outputs"]]
        else:
            outs = [os.path.join(base_dir, "docs", "index.html")]
    else:
        outs = [os.path.abspath(p) for p in outs]
    wrote = []
    for out_path in outs:
        os.makedirs(os.path.dirname(out_path) or ".", exist_ok=True)
        with open(out_path, "w", encoding="utf-8", newline="\n") as f:
            f.write(out_html)
        wrote.append(out_path)
        print("wrote", os.path.relpath(out_path, base_dir), f"({len(out_html) / 1e6:.2f} MB)")
    return wrote


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Build a self-contained FortneyMFG hardware viewer.")
    ap.add_argument("manifest", help="viewer manifest JSON (schema fortney.hardware-viewer/v1)")
    ap.add_argument("-o", "--out", action="append", default=[], help="output HTML path (repeatable; overrides build.outputs)")
    ap.add_argument("--check", action="store_true", help="validate the manifest and GLBs without writing output")
    args = ap.parse_args(argv)
    try:
        if args.check:
            with open(os.path.abspath(args.manifest), encoding="utf-8") as f:
                normalize_manifest(json.load(f), os.path.dirname(os.path.abspath(args.manifest)))
            print("OK", os.path.relpath(args.manifest))
            return 0
        build(args.manifest, args.out)
        return 0
    except (ManifestError, OSError, json.JSONDecodeError) as e:
        print("error:", e, file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
