# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Fortney Manufacturing LLC
"""Build a self-contained FortneyMFG hardware viewer from a manifest JSON.

Typical use from a hardware repository::

    python ../hardware-viewer/tools/build_viewer.py viewer.json

The manifest names one or more GLB files (paths relative to the manifest) and describes the
sidebar groups, labels, metadata, default visibility, optional camera frames and output
paths.  Every referenced GLB is embedded as base64 and the shared FortneyMFG CSS/JS shell is
inlined, so each generated HTML file works from GitHub Pages, a local disk or a USB stick
without a server or network.  Existing GLB node names can be exposed as toggles; arbitrary glTF
rotations, scales, indexed primitives and indexed multiple mesh primitives are supported.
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


class ManifestError(ValueError):
    pass


def _read_text(path: str) -> str:
    with open(path, encoding="utf-8") as f:
        return f.read()


def _resolve_glb(base_dir: str, raw: str, where: str) -> tuple[str, str]:
    if not isinstance(raw, str) or not raw.strip():
        raise ManifestError(f"{where}: glb must be a non-empty relative path")
    if os.path.isabs(raw):
        raise ManifestError(f"{where}: glb must be relative to the manifest ({raw!r})")
    abs_path = os.path.abspath(os.path.join(base_dir, raw))
    if not os.path.isfile(abs_path):
        raise ManifestError(f"{where}: GLB not found: {raw!r} (resolved {abs_path})")
    key = os.path.relpath(abs_path, base_dir).replace(os.sep, "/")
    return key, abs_path


def normalize_manifest(config: dict, base_dir: str) -> tuple[dict, dict[str, str]]:
    if not isinstance(config, dict):
        raise ManifestError("manifest root must be a JSON object")
    schema = config.get("schema")
    if schema and schema != "fortney.hardware-viewer/v1":
        raise ManifestError(f"unsupported schema {schema!r}; expected fortney.hardware-viewer/v1")
    if not isinstance(config.get("groups"), list) or not config["groups"]:
        raise ManifestError("groups must be a non-empty array")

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

    groups = []
    glbs: dict[str, str] = {}
    seen_ids: set[str] = set()
    for gi, g_in in enumerate(config["groups"]):
        if not isinstance(g_in, dict):
            raise ManifestError(f"groups[{gi}] must be an object")
        gid = str(g_in.get("id") or f"group{gi + 1}")
        kind = str(g_in.get("kind") or "dock")
        items_in = g_in.get("items")
        if not isinstance(items_in, list) or not items_in:
            raise ManifestError(f"group {gid}: items must be a non-empty array")
        group = {
            "id": gid,
            "title": str(g_in.get("title") or gid),
            "badge": g_in.get("badge"),
            "kind": kind,
            "solo": g_in.get("solo", True),
            "items": [],
        }
        for ii, item_in in enumerate(items_in):
            if not isinstance(item_in, dict):
                raise ManifestError(f"group {gid} item {ii}: must be an object")
            iid = str(item_in.get("id") or "").strip()
            if not iid:
                raise ManifestError(f"group {gid} item {ii}: id is required")
            if iid in seen_ids:
                raise ManifestError(f"duplicate item id {iid!r}")
            seen_ids.add(iid)
            where = f"item {iid}"
            key, abs_path = _resolve_glb(base_dir, item_in.get("glb"), where)
            if key not in glbs:
                with open(abs_path, "rb") as f:
                    glbs[key] = base64.b64encode(f.read()).decode("ascii")
            nodes_in = item_in.get("nodes")
            if nodes_in is None and item_in.get("node") is not None:
                nodes_in = [item_in["node"]]
            if nodes_in is None:
                nodes_in = []
            if isinstance(nodes_in, str):
                nodes_in = [nodes_in]
            if not isinstance(nodes_in, list) or not all(isinstance(n, str) and n for n in nodes_in):
                raise ManifestError(f"{where}: node/nodes must be a string or array of strings")
            meta = item_in.get("meta") or []
            if isinstance(meta, str):
                meta = [meta]
            if not isinstance(meta, list):
                raise ManifestError(f"{where}: meta must be a string or array")
            default = item_in.get("default")
            if default is None:
                default = kind != "reference"
            item = {
                "id": iid,
                "label": str(item_in.get("label") or iid),
                "tag": item_in.get("tag"),
                "tag_style": item_in.get("tag_style") or "silver",
                "meta": [str(m) for m in meta],
                "dockline": item_in.get("dockline") or "",
                "slug": str(item_in.get("slug") or iid),
                "show_id": item_in.get("show_id", True),
                "glb": key,
                "nodes": nodes_in,
                "default": bool(default),
                "solo": item_in.get("solo", True),
                "solo_anchor": bool(item_in.get("solo_anchor", False)),
                "frame": item_in.get("frame"),
                "row_id": item_in.get("row_id") or (f"row_{iid}" if kind != "reference" else None),
            }
            if item["row_id"] is None:
                item.pop("row_id")
            group["items"].append(item)
        groups.append(group)

    camera_in = config.get("camera") or {}
    if not isinstance(camera_in, dict):
        raise ManifestError("camera must be an object")
    camera = {}
    for k in ("fov", "default_view", "views", "view_order", "frames", "default_frame",
              "zoom_min_m", "zoom_max_m", "padding"):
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
        "page": page,
        "groups": groups,
        "camera": camera,
        "glbs": glbs,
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
    wordmark = _read_text(WORDMARK).strip()
    wordmark = re.sub(r"<svg\b", '<svg class="wordmark"', wordmark, count=1)
    with open(FAVICON, "rb") as f:
        favicon_b64 = base64.b64encode(f.read()).decode("ascii")
    payload = json.dumps(data, separators=(",", ":"), ensure_ascii=False).replace("</", "<\\/")
    title = html.escape(str(data["page"]["title"]))
    out_html = (
        template.replace("__APP_CSS__", css)
        .replace("__APP_JS__", js)
        .replace("__WORDMARK_SVG__", wordmark)
        .replace("__FAVICON_B64__", favicon_b64)
        .replace("__TITLE__", title)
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
