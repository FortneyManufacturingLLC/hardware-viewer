/* SPDX-License-Identifier: GPL-3.0-only */
/* Copyright (c) 2026 Fortney Manufacturing LLC */
(function () {
  "use strict";

  const V = window.FORTNEY_VIEWER_DATA;
  if (!V) throw new Error("missing FORTNEY_VIEWER_DATA");
  const page = V.page || {};
  const groups = V.groups || [];
  const glbData = V.glbs || {};
  const camera = V.camera || {};
  const labels = Object.assign({
    show_all: "Show all",
    hide_all: "Hide all",
    reset: "Reset view",
    solo: "Solo",
    solo_anchor: "Show only this layer",
    solo_peer: "Show only this layer plus the anchor",
    count_noun: "nodes visible"
  }, page.labels || {});

  const $ = (id) => document.getElementById(id);
  const setHtml = (id, value) => { const el = $(id); if (el) el.innerHTML = value == null ? "" : String(value); };
  document.title = page.title || document.title;
  if (page.eyebrow && page.eyebrow.length) {
    $("mastheadSub").innerHTML = page.eyebrow.map((s) => `<span>${s}</span>`).join("");
  }
  setHtml("kicker", page.kicker);
  setHtml("heading", page.heading_html || page.heading);
  setHtml("lead", page.lead_html || page.lead);
  setHtml("note", page.note_html || page.note);
  setHtml("stageMark", page.mark_html || "");
  $("all").textContent = labels.show_all;
  $("none").textContent = labels.hide_all;
  $("reset").textContent = labels.reset;
  const hints = page.hints || ["Drag to orbit", "Scroll to zoom"];
  $("hud").innerHTML = hints.map((h) => `<span class="hint">${h}</span>`).join("");

  // ---------------------------------------------------------------- manifest / UI
  const specs = page.specs || [];
  const specsEl = $("specs");
  if (specs.length) {
    specsEl.style.gridTemplateColumns = `repeat(${specs.length}, minmax(0, 1fr))`;
    specsEl.innerHTML = specs.map((s) => `<div><span class="spec-k">${s.label || ""}</span><span class="spec-v">${s.value || ""}</span></div>`).join("");
  } else {
    specsEl.style.display = "none";
  }

  const allItems = [];
  const itemById = new Map();
  groups.forEach((g, gi) => {
    if (!g.id) g.id = `group${gi}`;
    g.items = g.items || [];
    const sec = document.createElement("div");
    sec.className = "section";
    sec.innerHTML = `<span>${g.title || g.id}</span><span class="count" id="count_${g.id}">${g.badge || ""}</span>`;
    $("groups").appendChild(sec);
    const wrap = document.createElement("div");
    wrap.className = "group";
    wrap.id = `group_${g.id}`;
    wrap.dataset.group = g.id;
    $("groups").appendChild(wrap);
    g._el = wrap;
    g._countEl = sec.querySelector(".count");
    g.items.forEach((it) => {
      it._group = g;
      allItems.push(it);
      itemById.set(it.id, it);
    });
  });
  const controls = allItems.filter((it) => it._group.kind !== "reference");
  const visible = {};
  allItems.forEach((it) => { visible[it.id] = it.default !== false; });

  function rowOf(item) { return document.getElementById(item.row_id || (item.id === "reference_board" ? "ref_card" : `row_${item.id}`)); }
  function cbOf(item) { return document.getElementById(`cb_${item.id}`); }

  function makeRow(item) {
    const g = item._group;
    const isRef = g.kind === "reference";
    const row = document.createElement("div");
    row.className = "rx" + (isRef ? " ref" : "");
    row.id = item.row_id || (item.id === "reference_board" ? "ref_card" : `row_${item.id}`);
    const cb = document.createElement("input");
    cb.type = "checkbox"; cb.id = `cb_${item.id}`; cb.dataset.item = item.id;
    const lab = document.createElement("label"); lab.htmlFor = cb.id;
    const bits = [];
    if (item.label) bits.push(item.label);
    if (item.tag) bits.push(`<span class="tag ${item.tag_style || "silver"}">${item.tag}</span>`);
    const meta = Array.isArray(item.meta) ? item.meta : (item.meta ? [item.meta] : []);
    lab.innerHTML = `<div class="name">${bits.join(" ")}</div>`
      + meta.filter(Boolean).map((m) => `<div class="meta">${m}</div>`).join("")
      + (item.dockline ? `<div class="dockline">${item.dockline}</div>` : "")
      + (item.show_id === false ? "" : `<div class="slug">${item.slug || item.id}</div>`);
    cb.addEventListener("change", () => setOne(item, cb.checked));
    row.appendChild(cb); row.appendChild(lab);
    if (!isRef && item.solo !== false && g.solo !== false) {
      const solo = document.createElement("button");
      solo.type = "button"; solo.className = "solo"; solo.textContent = labels.solo;
      solo.title = item.solo_anchor ? labels.solo_anchor : labels.solo_peer;
      solo.addEventListener("click", (ev) => { ev.preventDefault(); ev.stopPropagation(); soloItem(item); });
      row.appendChild(solo);
    }
    g._el.appendChild(row);
  }
  groups.forEach((g) => g.items.forEach(makeRow));

  function syncRows() {
    allItems.forEach((it) => {
      const cb = cbOf(it); const row = rowOf(it);
      if (cb) cb.checked = !!visible[it.id];
      if (row) { row.classList.toggle("on", !!visible[it.id]); row.classList.toggle("off", !visible[it.id]); }
    });
  }
  function updateCounts() {
    groups.forEach((g) => {
      if (!g._countEl || g.badge) return;
      const on = g.items.filter((it) => visible[it.id]).length;
      g._countEl.textContent = `${on} / ${g.items.length} visible`;
    });
    const on = controls.filter((it) => visible[it.id]).length;
    $("countGlass").textContent = `${on} / ${controls.length} ${labels.count_noun}`;
  }
  function applyVisibility() {
    syncRows(); updateCounts();
    if (hasFrames) fitFraming(true);
    draw();
  }
  function setOne(item, on) {
    visible[item.id] = !!on;
    const cb = cbOf(item); const row = rowOf(item);
    if (cb) cb.checked = !!visible[item.id];
    if (row) { row.classList.toggle("on", !!visible[item.id]); row.classList.toggle("off", !visible[item.id]); }
    updateCounts();
    if (item.frame) fitFraming(true);
    draw();
  }
  function soloItem(item) {
    const isAnchor = !!item.solo_anchor;
    controls.forEach((it) => {
      visible[it.id] = (it.id === item.id) || (!isAnchor && it.solo_anchor === true);
    });
    applyVisibility();
  }

  // ---------------------------------------------------------------- GLB decoding
  function b64ToArrayBuffer(b64) {
    const bin = atob(b64); const len = bin.length; const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  }
  function parseGLB(buf) {
    const dv = new DataView(buf); const magic = dv.getUint32(0, true);
    if (magic !== 0x46546c67) throw new Error("not a GLB");
    let off = 12; let json = null, bin = null;
    while (off < dv.byteLength) {
      const len = dv.getUint32(off, true); const type = dv.getUint32(off + 4, true); off += 8;
      if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, off, len)));
      else if (type === 0x004e4942) bin = buf.slice(off, off + len);
      off += len;
    }
    return { json, bin };
  }
  function readVec3(g, bin, idx) {
    const acc = g.accessors[idx]; if (!acc) return null;
    const bv = g.bufferViews[acc.bufferView];
    const base = (bv.byteOffset || 0) + (acc.byteOffset || 0);
    const stride = bv.byteStride || 12;
    const out = new Float32Array(acc.count * 3);
    const dv = new DataView(bin);
    for (let i = 0; i < acc.count; i++) {
      const o = base + i * stride;
      out[i * 3] = dv.getFloat32(o, true);
      out[i * 3 + 1] = dv.getFloat32(o + 4, true);
      out[i * 3 + 2] = dv.getFloat32(o + 8, true);
    }
    return out;
  }
  function readIndices(g, bin, idx) {
    const acc = g.accessors[idx]; if (!acc) return null;
    const bv = g.bufferViews[acc.bufferView];
    const base = (bv.byteOffset || 0) + (acc.byteOffset || 0);
    const dv = new DataView(bin);
    const out = new Uint32Array(acc.count);
    let mx = 0;
    for (let i = 0; i < acc.count; i++) {
      let v;
      if (acc.componentType === 5121) v = dv.getUint8(base + i);
      else if (acc.componentType === 5123) v = dv.getUint16(base + i * 2, true);
      else v = dv.getUint32(base + i * 4, true);
      out[i] = v; if (v > mx) mx = v;
    }
    return mx <= 65535 ? new Uint16Array(out) : out;
  }

  const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  function mat4Mul(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
      o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
    return o;
  }
  function nodeMatrix(node) {
    if (node.matrix && node.matrix.length === 16) return new Float32Array(node.matrix);
    const t = node.translation || [0, 0, 0], q = node.rotation || [0, 0, 0, 1], s = node.scale || [1, 1, 1];
    const x = q[0], y = q[1], z = q[2], w = q[3];
    const xx = x * x, yy = y * y, zz = z * z, xy = x * y, xz = x * z, yz = y * z, wx = w * x, wy = w * y, wz = w * z;
    return new Float32Array([
      (1 - 2 * (yy + zz)) * s[0], 2 * (xy + wz) * s[0], 2 * (xz - wy) * s[0], 0,
      2 * (xy - wz) * s[1], (1 - 2 * (xx + zz)) * s[1], 2 * (yz + wx) * s[1], 0,
      2 * (xz + wy) * s[2], 2 * (yz - wx) * s[2], (1 - 2 * (xx + yy)) * s[2], 0,
      t[0], t[1], t[2], 1
    ]);
  }
  function normalMatrix(m) {
    const a00 = m[0], a10 = m[1], a20 = m[2], a01 = m[4], a11 = m[5], a21 = m[6], a02 = m[8], a12 = m[9], a22 = m[10];
    const c00 = a11 * a22 - a12 * a21, c01 = -(a10 * a22 - a12 * a20), c02 = a10 * a21 - a11 * a20;
    const c10 = -(a01 * a22 - a02 * a21), c11 = a00 * a22 - a02 * a20, c12 = -(a00 * a21 - a01 * a20);
    const c20 = a01 * a12 - a02 * a11, c21 = -(a00 * a12 - a02 * a10), c22 = a00 * a11 - a01 * a10;
    let det = a00 * c00 + a01 * c01 + a02 * c02;
    if (Math.abs(det) < 1e-20) return new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
    det = 1 / det;
    return new Float32Array([c00 * det, c10 * det, c20 * det, c01 * det, c11 * det, c21 * det, c02 * det, c12 * det, c22 * det]);
  }

  const loadedGlbs = {};
  function loadGlb(key, b64) {
    const parsed = parseGLB(b64ToArrayBuffer(b64));
    const g = parsed.json, bin = parsed.bin;
    const primCache = new Map();
    function getPrim(meshIdx, primIdx) {
      const ck = `${meshIdx}:${primIdx}`;
      if (primCache.has(ck)) return primCache.get(ck);
      const pr = g.meshes[meshIdx].primitives[primIdx];
      if ((pr.mode !== undefined && pr.mode !== 4) || !pr.attributes || pr.attributes.POSITION === undefined) {
        primCache.set(ck, null); return null;
      }
      const pos = readVec3(g, bin, pr.attributes.POSITION);
      const norm = pr.attributes.NORMAL !== undefined ? readVec3(g, bin, pr.attributes.NORMAL) : null;
      const indices = pr.indices !== undefined ? readIndices(g, bin, pr.indices) : null;
      const mat = (pr.material !== undefined && g.materials[pr.material]) || { pbrMetallicRoughness: { baseColorFactor: [0.8, 0.8, 0.8, 1] } };
      const pbr = mat.pbrMetallicRoughness || {};
      const prim = {
        pos, norm, indices,
        color: pbr.baseColorFactor || [0.8, 0.8, 0.8, 1],
        metal: pbr.metallicFactor === undefined ? 0.2 : pbr.metallicFactor,
        rough: pbr.roughnessFactor === undefined ? 0.6 : pbr.roughnessFactor,
        count: indices ? indices.length : pos.length / 3,
        indexType: indices instanceof Uint32Array ? 5125 : 5123
      };
      primCache.set(ck, prim); return prim;
    }
    const transforms = new Map();
    const parents = new Map();
    const scene = g.scenes ? (g.scenes[g.scene || 0] || g.scenes[0]) : { nodes: [] };
    const roots = scene.nodes || [];
    function walk(idx, parent) {
      const m = mat4Mul(parent, nodeMatrix(g.nodes[idx]));
      transforms.set(idx, m);
      parents.set(idx, parent);
      for (const ch of g.nodes[idx].children || []) walk(ch, m);
    }
    roots.forEach((r) => walk(r, IDENTITY));
    function collect(idx, parent, out) {
      const node = g.nodes[idx];
      const m = mat4Mul(parent, nodeMatrix(node));
      if (node.mesh !== undefined) {
        const mesh = g.meshes[node.mesh];
        for (let pi = 0; pi < (mesh.primitives || []).length; pi++) {
          const prim = getPrim(node.mesh, pi);
          if (prim) out.push({ prim, model: m, normal: normalMatrix(m) });
        }
      }
      for (const ch of node.children || []) collect(ch, m, out);
    }
    const whole = [];
    roots.forEach((r) => collect(r, IDENTITY, whole));
    const named = new Map();
    for (const idx of transforms.keys()) {
      const node = g.nodes[idx];
      if (!node.name) continue;
      const out = [];
      collect(idx, parents.get(idx), out);
      if (out.length) {
        if (!named.has(node.name)) named.set(node.name, []);
        named.get(node.name).push(...out);
      }
    }
    const prims = [...primCache.values()].filter(Boolean);
    return { whole, named, prims };
  }
  Object.keys(glbData).forEach((key) => { loadedGlbs[key] = loadGlb(key, glbData[key]); });

  function partsForItem(item) {
    const glb = loadedGlbs[item.glb];
    if (!glb) return [];
    if (!item.nodes || !item.nodes.length) return glb.whole;
    const out = [];
    item.nodes.forEach((n) => { const p = glb.named.get(n); if (p) out.push(...p); });
    return out;
  }
  function itemMissing(item) {
    const glb = loadedGlbs[item.glb]; if (!glb) return true;
    if (!item.nodes || !item.nodes.length) return !glb.whole.length;
    return item.nodes.some((n) => !glb.named.has(n));
  }

  // ---------------------------------------------------------------- WebGL
  const canvas = $("canvas");
  const gl = canvas.getContext("webgl", { antialias: true, alpha: true, premultipliedAlpha: true });
  function fail(msg) { const e = $("err"); e.style.display = "flex"; e.textContent = msg; }
  if (!gl) fail("WebGL is not available in this browser.");
  else if (gl.getExtension) gl.getExtension("OES_element_index_uint");
  const VS = `attribute vec3 aPos; attribute vec3 aNorm; uniform mat4 uViewProj; uniform mat4 uModel; uniform mat3 uNormalMat; varying vec3 vNorm;
void main() { vNorm = normalize(uNormalMat * aNorm); gl_Position = uViewProj * uModel * vec4(aPos, 1.0); }`;
  const FS = `precision highp float; varying vec3 vNorm; uniform vec3 uColor; uniform float uMetal; uniform float uRough;
void main() {
  vec3 n = normalize(vNorm); if (!gl_FrontFacing) n = -n;
  vec3 l1 = normalize(vec3(-0.45, 0.85, 0.55)); vec3 l2 = normalize(vec3(0.7, 0.25, 0.35));
  float d1 = max(dot(n, l1), 0.0); float d2 = max(dot(n, l2), 0.0);
  vec3 v = normalize(vec3(0.25, 0.55, 0.8));
  vec3 h = normalize(l1 + v); float spec = pow(max(dot(n, h), 0.0), mix(90.0, 14.0, uRough)) * mix(0.18, 0.65, uMetal);
  vec3 c = uColor * (0.34 + 0.62 * d1 + 0.24 * d2) + vec3(spec) * mix(0.5, 1.0, uMetal);
  c = pow(max(c, 0.0), vec3(0.4545));
  gl_FragColor = vec4(c, 1.0);
}`;
  function shader(type, src) {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }
  let loc = {};
  if (gl) {
    const prog = gl.createProgram();
    gl.attachShader(prog, shader(gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) fail(gl.getProgramInfoLog(prog));
    gl.useProgram(prog);
    loc = {
      aPos: gl.getAttribLocation(prog, "aPos"), aNorm: gl.getAttribLocation(prog, "aNorm"),
      uVP: gl.getUniformLocation(prog, "uViewProj"), uModel: gl.getUniformLocation(prog, "uModel"),
      uNormal: gl.getUniformLocation(prog, "uNormalMat"), uColor: gl.getUniformLocation(prog, "uColor"),
      uMetal: gl.getUniformLocation(prog, "uMetal"), uRough: gl.getUniformLocation(prog, "uRough")
    };
    for (const glb of Object.values(loadedGlbs)) {
      for (const p of glb.prims) {
        p.vboPos = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, p.vboPos); gl.bufferData(gl.ARRAY_BUFFER, p.pos, gl.STATIC_DRAW);
        p.vboNorm = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, p.vboNorm); gl.bufferData(gl.ARRAY_BUFFER, p.norm || new Float32Array(p.pos.length), gl.STATIC_DRAW);
        if (p.indices) { p.vboIdx = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, p.vboIdx); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, p.indices, gl.STATIC_DRAW); }
      }
    }
  }

  // ---------------------------------------------------------------- camera
  const DEFAULT_VIEWS = {
    iso: { label: "3/4", theta: 0.42, phi: 0.58, zoom: 1.0 },
    top: { label: "Top", theta: 0.0, phi: 1.34, zoom: 1.04 },
    front: { label: "Front", theta: 0.0, phi: 0.15, zoom: 1.0 },
    side: { label: "Side", theta: 1.57, phi: 0.26, zoom: 1.02 }
  };
  const views = {};
  const viewConfig = camera.views || {};
  Object.keys(DEFAULT_VIEWS).forEach((k) => { views[k] = Object.assign({}, DEFAULT_VIEWS[k], viewConfig[k] || {}); });
  Object.keys(viewConfig).forEach((k) => { if (!views[k]) views[k] = Object.assign({ label: k, theta: 0.42, phi: 0.58, zoom: 1.0 }, viewConfig[k]); });
  const viewOrder = (camera.view_order || Object.keys(views)).filter((k) => views[k]);
  const frames = camera.frames || null;
  const hasFrames = !!(frames && Object.keys(frames).length);
  const fovDeg = camera.fov || 32;
  const fov = fovDeg * Math.PI / 180;
  const zoomMin = camera.zoom_min_m === undefined ? 0.005 : camera.zoom_min_m;
  const zoomMax = camera.zoom_max_m === undefined ? 1.2 : camera.zoom_max_m;

  function autoFrame() {
    let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity], any = false;
    for (const glb of Object.values(loadedGlbs)) for (const part of glb.whole) {
      const p = part.prim.pos, m = part.model;
      for (let i = 0; i < p.length; i += 3) {
        const x = m[0] * p[i] + m[4] * p[i + 1] + m[8] * p[i + 2] + m[12];
        const y = m[1] * p[i] + m[5] * p[i + 1] + m[9] * p[i + 2] + m[13];
        const z = m[2] * p[i] + m[6] * p[i + 1] + m[10] * p[i + 2] + m[14];
        if (x < min[0]) min[0] = x; if (y < min[1]) min[1] = y; if (z < min[2]) min[2] = z;
        if (x > max[0]) max[0] = x; if (y > max[1]) max[1] = y; if (z > max[2]) max[2] = z;
        any = true;
      }
    }
    if (!any) return { target: [0, 0, 0], distance: 0.12 };
    const center = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
    const radius = 0.5 * Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
    return { target: center, distance: Math.max(0.01, radius / Math.sin(fov / 2) * (camera.padding || 1.12)) };
  }
  const fitted = hasFrames ? null : autoFrame();

  let activeView = camera.default_view || viewOrder[0] || "iso";
  if (!views[activeView]) activeView = Object.keys(views)[0] || "iso";
  const viewsList = Object.keys(views);
  let theta = (views[activeView] || DEFAULT_VIEWS.iso).theta;
  let phi = (views[activeView] || DEFAULT_VIEWS.iso).phi;
  let dist = 0.078;
  const target = [0, 0, 0];

  function currentFrame() {
    if (!hasFrames) return fitted;
    let name = camera.default_frame || Object.keys(frames)[0];
    allItems.forEach((it) => { if (visible[it.id] && it.frame && frames[it.frame]) name = it.frame; });
    return frames[name] || frames[Object.keys(frames)[0]];
  }
  function fitFraming(keepAngles) {
    const v = views[activeView] || Object.values(views)[0] || DEFAULT_VIEWS.iso;
    const frame = currentFrame();
    if (!keepAngles) { theta = v.theta; phi = v.phi; }
    target[0] = frame.target[0]; target[1] = frame.target[1]; target[2] = frame.target[2];
    dist = (frame.distance === undefined ? frame.dist : frame.distance) * (v.zoom || 1);
  }
  function markActiveView() {
    document.querySelectorAll(".vbtn").forEach((b) => b.classList.toggle("active", b.dataset.view === activeView));
  }
  function applyView(name) {
    activeView = views[name] ? name : (camera.default_view && views[camera.default_view] ? camera.default_view : viewsList[0]);
    fitFraming(false); markActiveView(); draw();
  }
  function cameraEye() {
    return [
      target[0] + dist * Math.sin(theta) * Math.cos(phi),
      target[1] + dist * Math.sin(phi),
      target[2] + dist * Math.cos(theta) * Math.cos(phi)
    ];
  }

  // View buttons
  const viewbar = $("viewbar");
  viewOrder.forEach((k) => {
    const v = views[k];
    const b = document.createElement("button");
    b.className = "vbtn"; b.type = "button"; b.dataset.view = k; b.textContent = v.label || k;
    b.addEventListener("click", () => applyView(k));
    viewbar.appendChild(b);
  });

  // Interaction
  let dragging = false, lastX = 0, lastY = 0;
  canvas.addEventListener("pointerdown", (e) => { dragging = true; lastX = e.clientX; lastY = e.clientY; canvas.classList.add("dragging"); canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    theta -= (e.clientX - lastX) * 0.008;
    phi = Math.max(0.06, Math.min(1.42, phi + (e.clientY - lastY) * 0.008));
    lastX = e.clientX; lastY = e.clientY; draw();
  });
  const endDrag = () => { dragging = false; canvas.classList.remove("dragging"); };
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    dist = Math.max(zoomMin, Math.min(zoomMax, dist * Math.exp(e.deltaY * 0.001)));
    draw();
  }, { passive: false });

  $("all").onclick = () => { controls.forEach((it) => { visible[it.id] = true; }); applyVisibility(); };
  $("none").onclick = () => { controls.forEach((it) => { visible[it.id] = false; }); applyVisibility(); };
  $("reset").onclick = () => applyView(camera.default_view || viewOrder[0]);

  // ---------------------------------------------------------------- draw
  const missingItems = allItems.filter(itemMissing);
  if (missingItems.length) fail("GLB node missing for: " + missingItems.map((it) => it.id).join(", "));

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor(canvas.clientWidth * dpr)), h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    return [w, h];
  }
  function mat4Perspective(fovy, aspect, near, far) {
    const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
    return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
  }
  function mat4LookAt(eye, center, up) {
    let zx = eye[0] - center[0], zy = eye[1] - center[1], zz = eye[2] - center[2];
    let l = Math.hypot(zx, zy, zz); zx /= l; zy /= l; zz /= l;
    let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
    l = Math.hypot(xx, xy, xz); xx /= l; xy /= l; xz /= l;
    const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
    return new Float32Array([
      xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0,
      -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
      -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
      -(zx * eye[0] + zy * eye[1] + zz * eye[2]), 1
    ]);
  }
  function draw() {
    if (!gl) return;
    const [w, h] = resize();
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK);
    const proj = mat4Perspective(fov, w / h, 0.002, 20.0);
    const view = mat4LookAt(cameraEye(), target, [0, 1, 0]);
    gl.uniformMatrix4fv(loc.uVP, false, mat4Mul(proj, view));
    const drawParts = (parts) => {
      for (const part of parts) {
        const p = part.prim;
        gl.uniformMatrix4fv(loc.uModel, false, part.model);
        gl.uniformMatrix3fv(loc.uNormal, false, part.normal);
        gl.uniform3f(loc.uColor, p.color[0], p.color[1], p.color[2]);
        gl.uniform1f(loc.uMetal, p.metal); gl.uniform1f(loc.uRough, p.rough);
        gl.bindBuffer(gl.ARRAY_BUFFER, p.vboPos); gl.enableVertexAttribArray(loc.aPos); gl.vertexAttribPointer(loc.aPos, 3, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, p.vboNorm); gl.enableVertexAttribArray(loc.aNorm); gl.vertexAttribPointer(loc.aNorm, 3, gl.FLOAT, false, 0, 0);
        if (p.indices) {
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, p.vboIdx);
          gl.drawElements(gl.TRIANGLES, p.count, p.indexType, 0);
        } else {
          gl.drawArrays(gl.TRIANGLES, 0, p.count);
        }
      }
    };
    allItems.forEach((it) => { if (visible[it.id]) drawParts(partsForItem(it)); });
  }

  window.addEventListener("resize", draw);
  fitFraming(false);
  syncRows(); updateCounts(); markActiveView(); draw();
})();
