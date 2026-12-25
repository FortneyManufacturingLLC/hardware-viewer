/* SPDX-License-Identifier: GPL-3.0-only */
/* Copyright (c) 2026 Fortney Manufacturing LLC */
(function () {
  "use strict";

  const V = window.FORTNEY_VIEWER_DATA;
  if (!V) throw new Error("missing FORTNEY_VIEWER_DATA");
  const page = V.page || {};
  const groups = V.groups || [];
  const uiControls = V.controls || [];
  const uiIdentifiers = V.identifiers || [];
  const sceneLayers = V.layers || [];
  const downloadDefs = V.downloads || [];
  const downloadBundles = V.download_bundles || {};
  const attachments = V.attachments || {};
  const glbData = V.glbs || {};
  const camera = V.camera || {};
  const presets = V.presets || [];
  const constraints = V.constraints || [];
  const autoSelects = V.auto_select || [];
  const canvasControls = V.canvas_controls || [];
  const explodeCfg = V.explode && V.explode.enabled ? V.explode : null;
  const slideCfg = V.slide && V.slide.enabled ? V.slide : null;
  const inspectorDefs = V.inspector || {};
  const urlParams = new URLSearchParams(window.location.search);
  const labels = Object.assign({
    show_all: "Show all",
    hide_all: "Hide all",
    reset: "Reset",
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
  $("explodeLabel").textContent = explodeCfg ? (explodeCfg.label || "Explode") : "Explode";
  if (slideCfg) {
    $("slideLabel").textContent = slideCfg.label || "Slide";
    $("slideRange").setAttribute("aria-label", slideCfg.label || "Slide");
  }

  const hints = page.hints || ["Drag to orbit", "Scroll to zoom"];
  $("hud").innerHTML = hints.map((h) => `<span class="hint">${h}</span>`).join("");

  // ---------------------------------------------------------------- manifest / UI state
  const specs = page.specs || [];
  const specsEl = $("specs");
  if (specs.length) {
    specsEl.style.gridTemplateColumns = `repeat(${specs.length}, minmax(0, 1fr))`;
    specsEl.innerHTML = specs.map((s) => `<div><span class="spec-k">${s.label || ""}</span><span class="spec-v">${s.value || ""}</span></div>`).join("");
  } else {
    specsEl.style.display = "none";
  }

  const controlValues = {};
  const controlEls = {};
  const identifierValues = {};
  const canvasControlIds = new Set(canvasControls.map((cc) => cc.control));
  const sections = [];
  let identifiersReady = false;
  let stateReady = false;
  let explodePercent = 0;
  let explodeMm = 0;
  let slideMm = 0;
  let slideAnim = null;
  let selectedInspectorKey = null;
  let selectedHit = null;
  let activeView = camera.default_view || null;
  let cachedScene = null;

  function evalWhen(when) {
    if (!when) return true;
    return Object.entries(when).every(([k, expected]) => {
      const actual = controlValues[k];
      return Array.isArray(expected)
        ? expected.some((v) => String(actual) === String(v) || actual === v)
        : (actual === expected || String(actual) === String(expected));
    });
  }
  function controlCode(c) {
    const val = controlValues[c.id];
    if (c.type === "checkbox") {
      return val ? (c.true_code !== undefined ? String(c.true_code) : "true")
                 : (c.false_code !== undefined ? String(c.false_code) : "false");
    }
    const opts = c.options || [];
    const matched = opts.find((o) => String(o.value) === String(val));
    if (matched && matched.code !== undefined) return String(matched.code);
    return val === undefined ? "" : String(val);
  }
  function computeIdentifierValues() {
    const codes = {};
    uiControls.forEach((c) => { codes[c.id] = controlCode(c); });
    uiIdentifiers.forEach((ident) => {
      identifierValues[ident.id] = String(ident.template || "").replace(/\{([A-Za-z0-9_]+)\}/g, (_, k) => {
        if (Object.prototype.hasOwnProperty.call(codes, k)) return codes[k];
        const raw = controlValues[k];
        return raw === undefined ? "" : String(raw);
      });
    });
    return identifierValues;
  }
  function updateIdentifierDisplay() {
    computeIdentifierValues();
    uiIdentifiers.forEach((ident) => {
      const el = document.getElementById(`idcode_${ident.id}`);
      if (el) el.textContent = identifierValues[ident.id] || "";
    });
    if (uiIdentifiers.length) {
      const primary = uiIdentifiers[uiIdentifiers.length - 1];
      const codeEl = $("dockCodeText");
      const labelEl = $("dockIdLabel");
      if (codeEl) codeEl.textContent = identifierValues[primary.id] || "";
      if (labelEl) labelEl.textContent = primary.label || primary.id;
    }
  }
  function updateCanvasToggles() {
    document.querySelectorAll(".layer-chip").forEach((btn) => {
      const id = btn.dataset.control;
      const on = !!controlValues[id];
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-checked", on ? "true" : "false");
    });
  }
  function shortestOptionLabel(text) {
    return String(text || "").replace(/\s*\([^)]*\)\s*/g, " ").replace(/\s+/g, " ").trim();
  }
  function updateSectionSummaries() {
    sections.forEach((sec) => {
      const bits = [];
      let changed = false;
      sec.controls.forEach((c) => {
        if (canvasControlIds.has(c.id)) return;
        if (String(controlValues[c.id]) !== String(c.default) || (typeof controlValues[c.id] === "boolean" && controlValues[c.id] !== !!c.default)) changed = true;
        if (c.type === "checkbox") {
          if (controlValues[c.id]) bits.push(c.label);
        } else {
          const opt = (c.options || []).find((o) => String(o.value) === String(controlValues[c.id]));
          if (opt) bits.push(shortestOptionLabel(opt.label));
        }
      });
      const summary = bits.length ? bits.join(" · ") : "default";
      sec.summaryEl.textContent = summary;
      sec.summaryEl.title = bits.join(" · ");
      sec.panel.classList.toggle("changed", changed);
    });
  }
  function updatePresetButtons() {
    document.querySelectorAll(".preset-btn").forEach((btn) => {
      const preset = presets.find((p) => p.id === btn.dataset.preset);
      if (!preset) return;
      const match = Object.entries(preset.controls || {}).every(([k, v]) => String(controlValues[k]) === String(v));
      btn.classList.toggle("active", match);
      btn.setAttribute("aria-pressed", match ? "true" : "false");
    });
  }
  function renderConstraints() {
    const host = $("statusBox");
    if (!constraints.length) { host.innerHTML = ""; return; }
    const active = constraints.filter((c) => evalWhen(c.when));
    host.innerHTML = "";
    const box = document.createElement("div");
    box.className = "status-box";
    if (!active.length) {
      const ok = document.createElement("div");
      ok.className = "constraint ok";
      ok.innerHTML = '<span class="ci">&#10003;</span><span>Selected options are compatible.</span>';
      box.appendChild(ok);
    } else {
      active.forEach((c) => {
        const row = document.createElement("div");
        row.className = `constraint ${c.level}`;
        const icon = c.level === "error" ? "!" : c.level === "warn" ? "!" : "i";
        const ic = document.createElement("span"); ic.className = "ci"; ic.textContent = icon;
        const msg = document.createElement("span"); msg.textContent = c.message;
        row.append(ic, msg); box.appendChild(row);
      });
    }
    host.appendChild(box);
  }
  function syncControlsUI() {
    cachedScene = null;
    updateCanvasToggles();
    updateSectionSummaries();
    updatePresetButtons();
    renderConstraints();
  }
  function applyRawControlValue(id, value) {
    const c = uiControls.find((x) => x.id === id);
    if (!c) return false;
    const el = controlEls[id];
    const before = controlValues[id];
    if (c.type === "checkbox") {
      const bv = typeof value === "string" ? !(value === "0" || value === "false") : !!value;
      controlValues[id] = bv;
      if (el) el.checked = bv;
      if (c.id === "show_carrier" || c.id === "show_board") { /* no-op: visibility is derived from controlValues */ }
    } else {
      const matched = (c.options || []).find((o) => String(o.value) === String(value));
      const v = matched ? matched.value : value;
      controlValues[id] = v;
      if (el) el.value = String(v);
    }
    return String(before) !== String(controlValues[id]);
  }
  function applyAutoSelect(triggerIds) {
    if (!autoSelects.length) return;
    const changed = new Set(triggerIds);
    for (let pass = 0; pass < 8; pass++) {
      let passChanged = false;
      autoSelects.forEach((rule) => {
        if (rule.on && rule.on.length && !rule.on.some((id) => changed.has(id))) return;
        if (!evalWhen(rule.when)) return;
        Object.entries(rule.set || {}).forEach(([id, value]) => {
          if (applyRawControlValue(id, value)) {
            changed.add(id);
            passChanged = true;
          }
        });
      });
      if (!passChanged) break;
    }
  }
  function setControlValue(id, value, fire) {
    applyRawControlValue(id, value);
    if (fire) {
      applyAutoSelect([id]);
      onControlsChanged();
    }
  }
  function onControlsChanged() {
    if (identifiersReady) updateIdentifierDisplay();
    syncControlsUI();
    if (slideCfg) refreshSlide();
    if (hasFrames) fitFraming(true);
    else if (camera.auto_fit_controls) { fitVisible(true); return; }
    draw();
    updateUrlState();
  }
  function applyPreset(preset) {
    const triggered = [];
    Object.entries(preset.controls || {}).forEach(([id, val]) => {
      applyRawControlValue(id, val);
      triggered.push(id);
    });
    applyAutoSelect(triggered);
    updateIdentifierDisplay();
    syncControlsUI();
    if (preset.view && views[preset.view]) {
      applyView(preset.view);
    } else {
      onControlsChanged();
    }
  }
  function renderPresets() {
    const host = $("presetsBox");
    if (!presets.length) return;
    const box = document.createElement("div"); box.className = "presets-box";
    const label = document.createElement("div"); label.className = "box-label"; label.textContent = "Quick presets";
    const list = document.createElement("div"); list.className = "preset-list";
    presets.forEach((p) => {
      const b = document.createElement("button"); b.type = "button"; b.className = "preset-btn";
      b.dataset.preset = p.id; b.textContent = p.label; b.title = p.description || p.label;
      b.setAttribute("aria-pressed", "false");
      b.addEventListener("click", () => applyPreset(p));
      list.appendChild(b);
    });
    box.append(label, list); host.appendChild(box);
  }
  function renderCanvasToggles() {
    const host = $("canvasToggles");
    canvasControls.forEach((cc) => {
      const c = uiControls.find((x) => x.id === cc.control);
      if (!c) return;
      const b = document.createElement("button");
      b.type = "button"; b.className = "layer-chip"; b.dataset.control = cc.control;
      b.setAttribute("role", "switch"); b.setAttribute("aria-checked", controlValues[cc.control] ? "true" : "false");
      b.textContent = cc.label || c.label;
      b.title = `${c.label}: click to toggle visibility`;
      b.addEventListener("click", () => setControlValue(cc.control, !controlValues[cc.control], true));
      host.appendChild(b);
    });
  }
  function renderControls() {
    if (!uiControls.length) return;
    const host = $("controls");
    let currentSection = null, panel = null, grid = null;
    uiControls.forEach((c) => {
      let initial = c.default;
      const raw = urlParams.get(`c_${c.id}`);
      if (raw !== null) {
        if (c.type === "checkbox") initial = (raw === "1" || raw === "true");
        else {
          const matched = (c.options || []).find((o) => String(o.value) === raw);
          if (matched) initial = matched.value;
        }
      }
      if (c.section !== currentSection) {
        currentSection = c.section || "Configure";
        panel = document.createElement("section"); panel.className = "panel config-panel"; panel.dataset.section = currentSection;
        const head = document.createElement("button"); head.type = "button"; head.className = "section-head"; head.setAttribute("aria-expanded", "true");
        const title = document.createElement("span"); title.className = "section-title"; title.textContent = currentSection;
        const summary = document.createElement("span"); summary.className = "section-summary";
        const dot = document.createElement("span"); dot.className = "section-changed"; dot.title = "Changed from default";
        const chev = document.createElement("span"); chev.className = "chev";
        head.append(title, summary, dot, chev);
        const body = document.createElement("div"); body.className = "section-body";
        grid = document.createElement("div"); grid.className = "ctrl-grid"; body.appendChild(grid);
        panel.append(head, body);
        head.addEventListener("click", () => {
          panel.classList.toggle("collapsed");
          head.setAttribute("aria-expanded", String(!panel.classList.contains("collapsed")));
        });
        host.appendChild(panel);
        const sec = { name: currentSection, panel, grid, controls: [], summaryEl: summary };
        sections.push(sec);
      }
      const sec = sections[sections.length - 1];
      sec.controls.push(c);
      const wrap = document.createElement("div");
      wrap.className = "ctrl" + (c.wide ? " wide" : "") + (c.type === "checkbox" ? " check" : "") + (canvasControlIds.has(c.id) ? " canvas-moved" : "");
      if (c.type === "checkbox") {
        const inp = document.createElement("input"); inp.type = "checkbox"; inp.id = `ctl_${c.id}`; inp.checked = !!initial;
        const lab = document.createElement("label"); lab.htmlFor = inp.id; lab.textContent = c.label;
        inp.addEventListener("change", () => { setControlValue(c.id, inp.checked, true); });
        controlValues[c.id] = !!initial; controlEls[c.id] = inp;
        wrap.append(inp, lab);
      } else {
        const lab = document.createElement("label"); lab.htmlFor = `ctl_${c.id}`; lab.textContent = c.label;
        const sel = document.createElement("select"); sel.id = `ctl_${c.id}`;
        (c.options || []).forEach((o) => {
          const opt = document.createElement("option"); opt.value = String(o.value); opt.textContent = o.label; sel.appendChild(opt);
        });
        sel.value = String(initial);
        const matched = (c.options || []).find((o) => String(o.value) === String(initial));
        controlValues[c.id] = matched ? matched.value : initial;
        controlEls[c.id] = sel;
        sel.addEventListener("change", () => {
          setControlValue(c.id, sel.value, true);
        });
        wrap.append(lab, sel);
      }
      if (c.help) { const h = document.createElement("div"); h.className = "ctrl-help"; h.textContent = c.help; wrap.appendChild(h); }
      grid.appendChild(wrap);
    });
    renderPresets();
    renderCanvasToggles();
  }
  renderControls();
  if (!groups.length) {
    $("all").style.display = "none";
    $("none").style.display = "none";
  }

  function controlById(id) { return uiControls.find((c) => c.id === id); }
  function readControlFromUrl(c) {
    const raw = urlParams.get(`c_${c.id}`);
    if (raw === null) return undefined;
    if (c.type === "checkbox") return raw === "1" || raw === "true";
    const m = (c.options || []).find((o) => String(o.value) === raw);
    return m ? m.value : undefined;
  }
  // URL control values were already applied in renderControls(); keep helper for completeness.
  uiControls.forEach((c) => { const v = readControlFromUrl(c); if (v !== undefined) controlValues[c.id] = v; });

  // ---------------------------------------------------------------- scene layer groups / layers popover
  const allItems = [];
  const itemById = new Map();
  groups.forEach((g, gi) => {
    if (!g.id) g.id = `group${gi}`;
    g.items = g.items || [];
    const layerGroup = document.createElement("div");
    layerGroup.className = "layer-group";
    layerGroup.id = `group_${g.id}`;
    layerGroup.dataset.group = g.id;
    const title = document.createElement("div");
    title.className = "layer-group-title";
    title.innerHTML = `<span>${g.title || g.id}</span><span class="count" id="count_${g.id}">${g.badge || ""}</span>`;
    const wrap = document.createElement("div");
    layerGroup.append(title, wrap);
    $("layerList").appendChild(layerGroup);
    g._el = wrap;
    g._countEl = title.querySelector(".count");
    g.items.forEach((it) => {
      it._group = g;
      allItems.push(it);
      itemById.set(it.id, it);
    });
  });
  const controls = allItems.filter((it) => it._group.kind !== "reference");
  const visible = {};
  allItems.forEach((it) => { visible[it.id] = it.default !== false; });
  // Optional URL layer visibility overrides (l_<id>=0|1).
  allItems.forEach((it) => {
    const raw = urlParams.get(`l_${it.id}`);
    if (raw !== null) visible[it.id] = raw !== "0" && raw !== "false";
  });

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
    row.append(cb, lab);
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
    const badge = page.stage_badge || `${on} / ${controls.length} ${labels.count_noun}`;
    if ($("countGlass")) $("countGlass").textContent = badge;
  }
  function applyVisibility() {
    cachedScene = null;
    syncRows(); updateCounts();
    if (hasFrames) fitFraming(true);
    draw();
    updateUrlState();
  }
  function setOne(item, on) {
    cachedScene = null;
    visible[item.id] = !!on;
    const cb = cbOf(item); const row = rowOf(item);
    if (cb) cb.checked = !!visible[item.id];
    if (row) { row.classList.toggle("on", !!visible[item.id]); row.classList.toggle("off", !visible[item.id]); }
    updateCounts();
    if (item.frame) fitFraming(true);
    draw();
    updateUrlState();
  }
  function soloItem(item) {
    const isAnchor = !!item.solo_anchor;
    controls.forEach((it) => {
      visible[it.id] = (it.id === item.id) || (!isAnchor && it.solo_anchor === true);
    });
    applyVisibility();
  }
  function itemActive(item) { return !!visible[item.id] && evalWhen(item.when); }
  function layerActive(layer) { return layer.default !== false && evalWhen(layer.when); }

  // layers popover controls
  function setLayersPanel(open) {
    const panel = $("layersPanel");
    if (!panel) return;
    panel.hidden = !open;
    $("layersBtn").setAttribute("aria-expanded", String(open));
    $("layersBtn").classList.toggle("active", open);
    if (open) setTray(false);
  }
  $("layersBtn").addEventListener("click", (ev) => {
    ev.stopPropagation();
    setLayersPanel($("layersPanel").hidden);
  });
  $("layersClose").addEventListener("click", () => setLayersPanel(false));
  $("layersBtn").hidden = !groups.length;
  $("layersPanel").addEventListener("pointerdown", (ev) => ev.stopPropagation());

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
  function readVec2(g, bin, idx) {
    const acc = g.accessors[idx]; if (!acc) return null;
    const bv = g.bufferViews[acc.bufferView];
    const base = (bv.byteOffset || 0) + (acc.byteOffset || 0);
    const stride = bv.byteStride || 8;
    const out = new Float32Array(acc.count * 2);
    const dv = new DataView(bin);
    for (let i = 0; i < acc.count; i++) {
      const o = base + i * stride;
      out[i * 2] = dv.getFloat32(o, true);
      out[i * 2 + 1] = dv.getFloat32(o + 4, true);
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
  function localBounds(pos) {
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < pos.length; i += 3) {
      const x = pos[i], y = pos[i + 1], z = pos[i + 2];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
    return [minX, minY, minZ, maxX, maxY, maxZ];
  }

  const loadedGlbs = {};
  function loadGlb(key, b64) {
    const parsed = parseGLB(b64ToArrayBuffer(b64));
    const g = parsed.json, bin = parsed.bin;
    const primCache = new Map();
    const imageCache = new Map();
    function getImage(imgIdx) {
      if (imageCache.has(imgIdx)) return imageCache.get(imgIdx);
      const img = g.images && g.images[imgIdx];
      let rec = null;
      if (img) {
        let bytes = null, mime = img.mimeType || "image/png";
        if (img.bufferView !== undefined) {
          const bv = g.bufferViews[img.bufferView];
          const start = (bv.byteOffset || 0) + (img.byteOffset || 0);
          bytes = new Uint8Array(bin.slice(start, start + bv.byteLength));
        } else if (typeof img.uri === "string" && img.uri.startsWith("data:")) {
          const comma = img.uri.indexOf(",");
          if (comma > 0) {
            const meta = img.uri.slice(5, comma);
            mime = meta.split(";")[0] || mime;
            const raw = atob(img.uri.slice(comma + 1));
            bytes = new Uint8Array(raw.length);
            for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
          }
        }
        if (bytes && bytes.length) {
          rec = { bytes, mimeType: mime, loaded: false, image: null, texture: null, uvScale: [1, 1] };
          const blob = new Blob([bytes], { type: mime });
          const url = URL.createObjectURL(blob);
          const image = new Image();
          image.onload = () => {
            rec.image = image; rec.loaded = true;
            if (gl) uploadGlbTexture(rec);
            draw();
            URL.revokeObjectURL(url);
          };
          image.onerror = () => { URL.revokeObjectURL(url); };
          image.src = url;
        }
      }
      imageCache.set(imgIdx, rec);
      return rec;
    }
    function getPrim(meshIdx, primIdx) {
      const ck = `${meshIdx}:${primIdx}`;
      if (primCache.has(ck)) return primCache.get(ck);
      const pr = g.meshes[meshIdx].primitives[primIdx];
      if ((pr.mode !== undefined && pr.mode !== 4) || !pr.attributes || pr.attributes.POSITION === undefined) {
        primCache.set(ck, null); return null;
      }
      const pos = readVec3(g, bin, pr.attributes.POSITION);
      const norm = pr.attributes.NORMAL !== undefined ? readVec3(g, bin, pr.attributes.NORMAL) : null;
      const uv = pr.attributes.TEXCOORD_0 !== undefined ? readVec2(g, bin, pr.attributes.TEXCOORD_0) : null;
      const indices = pr.indices !== undefined ? readIndices(g, bin, pr.indices) : null;
      const mat = (pr.material !== undefined && g.materials[pr.material]) || { pbrMetallicRoughness: { baseColorFactor: [0.8, 0.8, 0.8, 1] } };
      const pbr = mat.pbrMetallicRoughness || {};
      const alphaMode = mat.alphaMode || "OPAQUE";
      const alphaTest = alphaMode === "MASK" ? (mat.alphaCutoff === undefined ? 0.5 : mat.alphaCutoff) : 0;
      let tex = null;
      if (uv && pbr.baseColorTexture && pbr.baseColorTexture.index !== undefined) {
        const gt = g.textures && g.textures[pbr.baseColorTexture.index];
        if (gt && gt.source !== undefined) tex = getImage(gt.source);
      }
      const prim = {
        pos, norm, uv, tex, indices,
        color: pbr.baseColorFactor || [0.8, 0.8, 0.8, 1],
        metal: pbr.metallicFactor === undefined ? 0.2 : pbr.metallicFactor,
        rough: pbr.roughnessFactor === undefined ? 0.6 : pbr.roughnessFactor,
        alphaTest,
        count: indices ? indices.length : pos.length / 3,
        indexType: indices instanceof Uint32Array ? 5125 : 5123,
        bounds: localBounds(pos)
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
    function collect(idx, parent, out, names) {
      const node = g.nodes[idx];
      const m = mat4Mul(parent, nodeMatrix(node));
      const pathNames = node.name ? new Set([...(names || []), node.name]) : (names || new Set());
      if (node.mesh !== undefined) {
        const mesh = g.meshes[node.mesh];
        for (let pi = 0; pi < (mesh.primitives || []).length; pi++) {
          const prim = getPrim(node.mesh, pi);
          if (prim) out.push({ prim, model: m, normal: normalMatrix(m), names: pathNames, explode: 0 });
        }
      }
      for (const ch of node.children || []) collect(ch, m, out, pathNames);
    }
    const whole = [];
    roots.forEach((r) => collect(r, IDENTITY, whole, new Set()));
    const named = new Map();
    for (const idx of transforms.keys()) {
      const node = g.nodes[idx];
      if (!node.name) continue;
      const out = [];
      collect(idx, parents.get(idx), out, new Set());
      if (out.length) {
        if (!named.has(node.name)) named.set(node.name, []);
        named.get(node.name).push(...out);
      }
    }
    const prims = [...primCache.values()].filter(Boolean);
    const textures = [...imageCache.values()].filter(Boolean);
    return { whole, named, prims, textures };
  }
  Object.keys(glbData).forEach((key) => { loadedGlbs[key] = loadGlb(key, glbData[key]); });

  function partsForItem(item) {
    const glb = loadedGlbs[item.glb];
    if (!glb) return [];
    let parts;
    if (!item.nodes || !item.nodes.length) {
      parts = glb.whole;
    } else {
      parts = [];
      item.nodes.forEach((n) => { const p = glb.named.get(n); if (p) parts.push(...p); });
    }
    if (item.exclude_nodes && item.exclude_nodes.length) {
      parts = parts.filter((p) => !p.names || !item.exclude_nodes.some((n) => p.names.has(n)));
    }
    let tm = null;
    if (item.translation && (item.translation[0] || item.translation[1] || item.translation[2])) {
      tm = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, item.translation[0], item.translation[1], item.translation[2], 1]);
    }
    const ex = item.explode || 0;
    const sl = item.slide || 0;
    return parts.map((p) => ({
      prim: p.prim,
      model: tm ? mat4Mul(tm, p.model) : p.model,
      normal: p.normal,
      names: p.names,
      explode: ex,
      slide: sl
    }));
  }
  function modelForPart(part) {
    const y = part.explode && explodeMm ? explodeMm * 0.001 * part.explode : 0;
    let sx = 0, sy = 0, sz = 0;
    if (part.slide && slideMm && slideCfg) {
      const d = slideMm * 0.001 * part.slide * (slideCfg.direction < 0 ? -1 : 1);
      if (slideCfg.axis === "y") sy = d;
      else if (slideCfg.axis === "z") sz = d;
      else sx = d;
    }
    if (!y && !sx && !sy && !sz) return part.model;
    const tm = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, sx, y + sy, sz, 1]);
    return mat4Mul(tm, part.model);
  }
  function partWorldBounds(part) {
    const b = part.prim.bounds, m = modelForPart(part);
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let ci = 0; ci < 8; ci++) {
      const x = ci & 1 ? b[3] : b[0], y = ci & 2 ? b[4] : b[1], z = ci & 4 ? b[5] : b[2];
      const wx = m[0] * x + m[4] * y + m[8] * z + m[12];
      const wy = m[1] * x + m[5] * y + m[9] * z + m[13];
      const wz = m[2] * x + m[6] * y + m[10] * z + m[14];
      if (wx < minX) minX = wx; if (wx > maxX) maxX = wx;
      if (wy < minY) minY = wy; if (wy > maxY) maxY = wy;
      if (wz < minZ) minZ = wz; if (wz > maxZ) maxZ = wz;
    }
    return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
  }
  function boundsForParts(parts) {
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const part of parts) {
      const b = partWorldBounds(part);
      if (b.min[0] < minX) minX = b.min[0]; if (b.max[0] > maxX) maxX = b.max[0];
      if (b.min[1] < minY) minY = b.min[1]; if (b.max[1] > maxY) maxY = b.max[1];
      if (b.min[2] < minZ) minZ = b.min[2]; if (b.max[2] > maxZ) maxZ = b.max[2];
    }
    if (!Number.isFinite(minX)) return null;
    return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
  }
  function itemMissing(item) {
    const glb = loadedGlbs[item.glb]; if (!glb) return true;
    if (!item.nodes || !item.nodes.length) return !glb.whole.length;
    return item.nodes.some((n) => !glb.named.has(n));
  }

  // ---------------------------------------------------------------- WebGL
  const canvas = $("canvas");
  const shadowCanvas = $("shadowCanvas");
  const sctx = shadowCanvas ? shadowCanvas.getContext("2d") : null;
  const gl = canvas.getContext("webgl", { antialias: true, alpha: true, premultipliedAlpha: true });
  function fail(msg) { const e = $("err"); e.style.display = "flex"; e.textContent = msg; }
  if (!gl) fail("WebGL is not available in this browser.");
  else if (gl.getExtension) gl.getExtension("OES_element_index_uint");
  const anisoExt = gl && gl.getExtension ? (gl.getExtension("EXT_texture_filter_anisotropic") || gl.getExtension("WEBKIT_EXT_texture_filter_anisotropic") || gl.getExtension("MOZ_EXT_texture_filter_anisotropic")) : null;
  const maxAniso = anisoExt ? Math.min(8, gl.getParameter(anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT) || 1) : 1;
  function nextPow2(n) { let p = 1; while (p < n) p *= 2; return p; }
  function uploadGlbTexture(rec) {
    if (!gl || !rec || !rec.image || rec.texture) return;
    const img = rec.image;
    const ow = img.naturalWidth || img.width || 1, oh = img.naturalHeight || img.height || 1;
    const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096;
    const pw = nextPow2(ow), ph = nextPow2(oh);
    let source = img, uvScale = [1, 1], canMipmap = false;
    if (pw <= maxTex && ph <= maxTex) {
      if (pw !== ow || ph !== oh) {
        const c = document.createElement("canvas"); c.width = pw; c.height = ph;
        const cctx = c.getContext("2d"); if (cctx) { cctx.drawImage(img, 0, 0, ow, oh); source = c; uvScale = [ow / pw, oh / ph]; canMipmap = true; }
      } else canMipmap = true;
    }
    rec.uvScale = uvScale;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, canMipmap ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    if (canMipmap) gl.generateMipmap(gl.TEXTURE_2D);
    if (anisoExt && maxAniso > 1) gl.texParameterf(gl.TEXTURE_2D, anisoExt.TEXTURE_MAX_ANISOTROPY_EXT, maxAniso);
    rec.texture = tex;
  }
  const VS = `attribute vec3 aPos; attribute vec3 aNorm; attribute vec2 aUV; uniform mat4 uViewProj; uniform mat4 uModel; uniform mat3 uNormalMat; varying vec3 vNorm; varying vec2 vUV;
void main() { vNorm = normalize(uNormalMat * aNorm); vUV = aUV; gl_Position = uViewProj * uModel * vec4(aPos, 1.0); }`;
  const FS = `precision highp float; varying vec3 vNorm; varying vec2 vUV; uniform sampler2D uTex; uniform float uUseTex; uniform vec2 uUVScale; uniform float uAlphaTest; uniform vec3 uColor; uniform float uMetal; uniform float uRough;
void main() {
  vec3 n = normalize(vNorm); if (!gl_FrontFacing) n = -n;
  vec3 l1 = normalize(vec3(-0.45, 0.85, 0.55)); vec3 l2 = normalize(vec3(0.7, 0.25, 0.35));
  vec3 l3 = normalize(vec3(-0.35, -0.72, 0.58));
  float d1 = max(dot(n, l1), 0.0); float d2 = max(dot(n, l2), 0.0); float d3 = max(dot(n, l3), 0.0);
  vec3 v = normalize(vec3(0.25, 0.55, 0.8));
  vec3 h = normalize(l1 + v); float spec = pow(max(dot(n, h), 0.0), mix(90.0, 14.0, uRough)) * mix(0.18, 0.65, uMetal);
  vec3 base = uColor;
  if (uUseTex > 0.5) {
    vec4 tex = texture2D(uTex, vUV * uUVScale);
    if (uAlphaTest > 0.0 && tex.a < uAlphaTest) discard;
    base *= pow(max(tex.rgb, 0.0), vec3(2.2));
  }
  vec3 c = base * (0.32 + 0.66 * d1 + 0.22 * d2 + 0.38 * d3) + vec3(spec) * mix(0.5, 1.0, uMetal);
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
      aPos: gl.getAttribLocation(prog, "aPos"), aNorm: gl.getAttribLocation(prog, "aNorm"), aUV: gl.getAttribLocation(prog, "aUV"),
      uVP: gl.getUniformLocation(prog, "uViewProj"), uModel: gl.getUniformLocation(prog, "uModel"),
      uNormal: gl.getUniformLocation(prog, "uNormalMat"), uColor: gl.getUniformLocation(prog, "uColor"),
      uMetal: gl.getUniformLocation(prog, "uMetal"), uRough: gl.getUniformLocation(prog, "uRough"),
      uTex: gl.getUniformLocation(prog, "uTex"), uUseTex: gl.getUniformLocation(prog, "uUseTex"),
      uUVScale: gl.getUniformLocation(prog, "uUVScale"), uAlphaTest: gl.getUniformLocation(prog, "uAlphaTest")
    };
    gl.uniform1i(loc.uTex, 0);
    gl.uniform2f(loc.uUVScale, 1, 1);
    for (const glb of Object.values(loadedGlbs)) {
      for (const p of glb.prims) {
        p.vboPos = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, p.vboPos); gl.bufferData(gl.ARRAY_BUFFER, p.pos, gl.STATIC_DRAW);
        p.vboNorm = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, p.vboNorm); gl.bufferData(gl.ARRAY_BUFFER, p.norm || new Float32Array(p.pos.length), gl.STATIC_DRAW);
        if (p.uv) { p.vboUV = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, p.vboUV); gl.bufferData(gl.ARRAY_BUFFER, p.uv, gl.STATIC_DRAW); }
        if (p.indices) { p.vboIdx = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, p.vboIdx); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, p.indices, gl.STATIC_DRAW); }
      }
      for (const rec of glb.textures) uploadGlbTexture(rec);
    }
  }

  // ---------------------------------------------------------------- camera
  const DEFAULT_VIEWS = {
    iso: { label: "3/4 Top", theta: 0.42, phi: 0.68, zoom: 1.0 },
    bottom: { label: "3/4 Bottom", theta: 0.42, phi: -0.68, zoom: 1.0 },
    top: { label: "Top", theta: 0.0, phi: 1.34, zoom: 1.04 },
    front: { label: "Front", theta: 0.0, phi: 0.15, zoom: 1.0 },
    side: { label: "Side", theta: 1.57, phi: 0.26, zoom: 1.02 }
  };
  const views = {};
  const viewConfig = camera.views || {};
  Object.keys(DEFAULT_VIEWS).forEach((k) => { views[k] = Object.assign({}, DEFAULT_VIEWS[k], viewConfig[k] || {}); });
  Object.keys(viewConfig).forEach((k) => { if (!views[k]) views[k] = Object.assign({ label: k, theta: 0.42, phi: k.toLowerCase().includes("bottom") ? -0.58 : 0.58, zoom: 1.0 }, viewConfig[k]); });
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
    return { target: center, distance: Math.max(0.01, radius / Math.sin(effectiveHalfFov()) * (camera.padding || 1.12)) };
  }
  function effectiveHalfFov() {
    const cw = Math.max(1, canvas.clientWidth || 1000), ch = Math.max(1, canvas.clientHeight || 700);
    const aspect = Math.max(0.1, cw / ch);
    const vertical = fov / 2;
    const horizontal = Math.atan(Math.tan(vertical) * aspect);
    return Math.min(vertical, horizontal);
  }
  const fitted = hasFrames ? null : autoFrame();

  if (!activeView || !views[activeView]) activeView = viewOrder[0] || Object.keys(views)[0] || "iso";
  const urlView = urlParams.get("v");
  if (urlView && views[urlView]) activeView = urlView;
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
  function fitBoundsToCamera(keepAngles) {
    const b = sceneData().bounds;
    if (!b) return false;
    target[0] = (b.min[0] + b.max[0]) / 2; target[1] = (b.min[1] + b.max[1]) / 2; target[2] = (b.min[2] + b.max[2]) / 2;
    const radius = 0.5 * Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]);
    if (!keepAngles) { const v = views[activeView] || DEFAULT_VIEWS.iso; theta = v.theta; phi = v.phi; }
    dist = Math.max(zoomMin, Math.min(zoomMax, Math.max(0.01, radius / Math.sin(effectiveHalfFov()) * (camera.padding || 1.12))));
    return true;
  }
  function fitVisible(keepAngles) {
    if (!fitBoundsToCamera(keepAngles)) return;
    markActiveView(); draw(); updateUrlState();
  }
  function markActiveView() {
    document.querySelectorAll(".vbtn").forEach((b) => b.classList.toggle("active", b.dataset.view === activeView));
  }
  function applyView(name) {
    activeView = views[name] ? name : (camera.default_view && views[camera.default_view] ? camera.default_view : viewsList[0]);
    if (!hasFrames && camera.auto_fit_controls) { fitVisible(false); return; }
    fitFraming(false); markActiveView(); draw(); updateUrlState();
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
    b.addEventListener("click", () => { applyView(k); fadeHints(); });
    viewbar.appendChild(b);
  });

  // Explode control / layer visibility (requires controls loaded, but no camera dependency)
  function updateExplodeDisplay() {
    $("explodeVal").textContent = `${Math.round(explodePercent)}%`;
    const range = $("explodeRange");
    if (range && String(range.value) !== String(explodePercent)) range.value = String(explodePercent);
    $("explodeRange").disabled = !explodeCfg;
  }
  function setExplode(pct, persist) {
    cachedScene = null;
    explodePercent = Math.max(0, Math.min(100, Number(pct) || 0));
    explodeMm = explodeCfg ? explodeCfg.max_mm * explodePercent / 100 : 0;
    updateExplodeDisplay();
    if (persist) { draw(); updateUrlState(); }
  }
  if (explodeCfg) {
    $("explodeWrap").hidden = false;
    const rawX = parseFloat(urlParams.get("x"));
    if (Number.isFinite(rawX)) explodePercent = Math.max(0, Math.min(100, rawX));
    explodeMm = explodeCfg.max_mm * explodePercent / 100;
    updateExplodeDisplay();
    $("explodeRange").addEventListener("input", (ev) => setExplode(ev.target.value, true));
  } else {
    $("explodeWrap").hidden = true;
  }

  // Slide control with detent snap stops (requires controls loaded)
  function activeSlide() {
    if (!slideCfg) return null;
    const sets = slideCfg.sets || [];
    for (const set of sets) {
      if (evalWhen(set.when)) return set;
    }
    return slideCfg;
  }
  function slideTravel() {
    const cfg = activeSlide();
    return cfg && cfg.travel_mm > 0 ? cfg.travel_mm : 1;
  }
  function slideStops() {
    const cfg = activeSlide();
    return cfg && cfg.stops_mm && cfg.stops_mm.length ? cfg.stops_mm : [0, slideTravel()];
  }
  function nearestSlideStop(mm) {
    const stops = slideStops();
    let index = 0, dist = Infinity;
    for (let i = 0; i < stops.length; i++) {
      const d = Math.abs(stops[i] - mm);
      if (d < dist) { index = i; dist = d; }
    }
    return { index, mm: stops[index], dist };
  }
  function slideReadout(mm) {
    const stops = slideStops();
    const near = nearestSlideStop(mm);
    const mmText = `${mm.toFixed(1)} mm`;
    if (near.dist > 0.05) return mmText;
    let state;
    if (near.index === 0) state = slideCfg.closed_label || "Closed";
    else if (near.index === stops.length - 1) state = slideCfg.open_label || "Open";
    else state = `${slideCfg.stop_label || "Stop"} ${near.index} / ${stops.length - 2}`;
    return `${state} · ${mmText}`;
  }
  function renderSlideTicks() {
    const host = $("slideTicks");
    if (!host) return;
    const stops = slideStops();
    const travel = slideTravel();
    host.innerHTML = stops.map((s, i) => {
      const pct = travel > 0 ? (s / travel) * 100 : 0;
      const edge = i === 0 || i === stops.length - 1;
      return `<i${edge ? ' class="tick-end"' : ""} style="left:${pct.toFixed(3)}%"></i>`;
    }).join("");
  }
  function updateSlideDisplay() {
    const range = $("slideRange");
    if (range) {
      range.max = String(slideTravel());
      if (Math.abs(Number(range.value) - slideMm) > 1e-3) range.value = String(slideMm);
      range.setAttribute("aria-valuetext", slideReadout(slideMm));
    }
    const val = $("slideVal");
    if (val) val.textContent = slideReadout(slideMm);
  }
  function setSlide(mm, opts) {
    const o = opts || {};
    const travel = slideTravel();
    slideMm = Math.max(0, Math.min(travel, Number(mm) || 0));
    cachedScene = null;
    updateSlideDisplay();
    if (o.draw !== false) {
      // With auto_fit_controls the camera tracks the slid geometry, so a lid that
      // travels off the box stays in frame while dragging and after release.
      if (stateReady && camera.auto_fit_controls && !hasFrames) fitBoundsToCamera(true);
      draw();
    }
    if (o.persist) updateUrlState();
  }
  function refreshSlide() {
    if (!slideCfg) return;
    renderSlideTicks();
    const travel = slideTravel();
    if (slideMm > travel) slideMm = travel;
    updateSlideDisplay();
  }
  function cancelSlideAnim() {
    if (slideAnim !== null) { clearTimeout(slideAnim); slideAnim = null; }
  }
  function animateSlideTo(mm) {
    if (!slideCfg) return;
    cancelSlideAnim();
    const from = slideMm;
    const to = Math.max(0, Math.min(slideTravel(), mm));
    if (Math.abs(to - from) < 0.01) { setSlide(to, { persist: true }); return; }
    const dur = Math.min(320, Math.max(110, Math.abs(to - from) * 6));
    const t0 = performance.now();
    const step = () => {
      const t = Math.max(0, Math.min(1, (performance.now() - t0) / dur));
      const e = 1 - Math.pow(1 - t, 3);
      if (t < 1) {
        setSlide(from + (to - from) * e, { draw: true });
        slideAnim = setTimeout(step, 16);
      } else {
        slideAnim = null;
        setSlide(to, { persist: true });
      }
    };
    slideAnim = setTimeout(step, 0);
  }
  if (slideCfg) {
    document.body.classList.add("has-slide");
    $("slideWrap").hidden = false;
    const range = $("slideRange");
    const rawS = parseFloat(urlParams.get("s"));
    if (Number.isFinite(rawS)) slideMm = Math.max(0, Math.min(slideTravel(), rawS));
    renderSlideTicks();
    updateSlideDisplay();
    range.addEventListener("pointerdown", () => { cancelSlideAnim(); });
    range.addEventListener("input", () => {
      const raw = Number(range.value) || 0;
      const near = nearestSlideStop(raw);
      const target = near.dist <= (slideCfg.snap_mm || 3.0) ? near.mm : raw;
      setSlide(target, { draw: true });
    });
    range.addEventListener("change", () => {
      const near = nearestSlideStop(slideMm);
      animateSlideTo(near.mm);
    });
    range.addEventListener("keydown", (ev) => {
      const stops = slideStops();
      const idx = nearestSlideStop(slideMm).index;
      let next = null;
      if (ev.key === "ArrowRight" || ev.key === "ArrowUp") next = idx + 1;
      else if (ev.key === "ArrowLeft" || ev.key === "ArrowDown") next = idx - 1;
      else if (ev.key === "PageUp") next = idx + 5;
      else if (ev.key === "PageDown") next = idx - 5;
      else if (ev.key === "Home") next = 0;
      else if (ev.key === "End") next = stops.length - 1;
      if (next === null) return;
      ev.preventDefault();
      next = Math.max(0, Math.min(stops.length - 1, next));
      animateSlideTo(stops[next]);
    });
  } else {
    $("slideWrap").hidden = true;
  }

  // ---------------------------------------------------------------- interaction
  let dragging = false, lastX = 0, lastY = 0;
  let downX = 0, downY = 0, downTime = 0, moved = false;
  const pointers = new Map();
  let pinchDist = 0;
  function fadeHints() { $("hud").classList.add("faded"); }
  function pointerDistance() {
    const arr = [...pointers.values()]; return arr.length >= 2 ? Math.hypot(arr[0].x - arr[1].x, arr[0].y - arr[1].y) : 0;
  }
  canvas.addEventListener("pointerdown", (e) => {
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
    if (pointers.size === 1) {
      dragging = true; moved = false; lastX = e.clientX; lastY = e.clientY; downX = e.clientX; downY = e.clientY; downTime = performance.now();
      canvas.classList.add("dragging");
    } else if (pointers.size === 2) {
      pinchDist = pointerDistance();
    }
    fadeHints();
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size >= 2) {
      const d = pointerDistance();
      if (pinchDist > 0 && d > 0) {
        dist = Math.max(zoomMin, Math.min(zoomMax, dist * (pinchDist / d)));
        pinchDist = d; moved = true; draw();
      }
      return;
    }
    if (!dragging) return;
    const dx = e.clientX - lastX, dy = e.clientY - lastY;
    if (Math.abs(e.clientX - downX) + Math.abs(e.clientY - downY) > 4) moved = true;
    theta -= dx * 0.008;
    phi = Math.max(-1.42, Math.min(1.42, phi + dy * 0.008));
    lastX = e.clientX; lastY = e.clientY;
    draw();
  });
  function finishPointer(e) {
    const wasSingle = pointers.size === 1;
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinchDist = 0;
    if (pointers.size === 0) { dragging = false; canvas.classList.remove("dragging"); }
    if (wasSingle && e.type === "pointerup" && !moved && performance.now() - downTime < 650) {
      pickAt(e.clientX, e.clientY);
    }
  }
  canvas.addEventListener("pointerup", finishPointer);
  canvas.addEventListener("pointercancel", finishPointer);
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    dist = Math.max(zoomMin, Math.min(zoomMax, dist * Math.exp(e.deltaY * 0.001)));
    fadeHints(); draw();
  }, { passive: false });

  $("all").onclick = () => { controls.forEach((it) => { visible[it.id] = true; }); applyVisibility(); };
  $("none").onclick = () => { controls.forEach((it) => { visible[it.id] = false; }); applyVisibility(); };
  $("reset").onclick = () => { applyView(camera.default_view || viewOrder[0] || "iso"); fadeHints(); };
  $("fitBtn").onclick = () => { fitVisible(true); fadeHints(); };
  $("pngBtn").onclick = () => { downloadPng(); };
  $("fullBtn").onclick = () => {
    const stage = $("stage");
    if (!document.fullscreenElement) { if (stage.requestFullscreen) stage.requestFullscreen().catch(() => {}); }
    else if (document.exitFullscreen) document.exitFullscreen();
  };
  document.addEventListener("fullscreenchange", () => { $("fullBtn").textContent = document.fullscreenElement ? "Exit" : "Full"; draw(); });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      setLayersPanel(false); setTray(false); closeDrawer();
    }
  });
  // touch helpers for panel closing on backdrop
  document.addEventListener("pointerdown", (e) => {
    const lp = $("layersPanel");
    if (!lp.hidden && !lp.contains(e.target) && e.target !== $("layersBtn")) setLayersPanel(false);
    const at = $("actionTray");
    if (!at.hidden && !$("actionDock").contains(e.target)) setTray(false);
    if ($("side").classList.contains("open") && !$("side").contains(e.target) && e.target !== $("menuBtn")) closeDrawer();
  });

  // ---------------------------------------------------------------- downloads / export
  function templateVars(tmpl) {
    computeIdentifierValues();
    const merged = Object.assign({}, controlValues, identifierValues);
    return String(tmpl || "").replace(/\{([A-Za-z0-9_]+)\}/g, (_, k) => {
      const v = merged[k];
      return v === undefined ? "" : String(v).replace(/[^A-Za-z0-9._-]+/g, "_");
    });
  }
  async function copyText(text) {
    let ok = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch (_) { ok = false; }
    if (!ok) {
      const ta = document.createElement("textarea");
      ta.value = text; ta.setAttribute("readonly", "");
      ta.style.position = "fixed"; ta.style.top = "-1000px"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      try { ok = document.execCommand("copy"); } catch (_) { ok = false; }
      ta.remove();
    }
    return ok;
  }
  function showToast(msg) {
    const t = $("toast"); if (!t) return;
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => t.classList.remove("show"), 1800);
  }
  async function copyIdentifier(text, btn) {
    const ok = await copyText(text || "");
    if (!ok) { showToast("Could not copy configuration identifier"); return; }
    if (btn) {
      const old = btn.dataset.origText || btn.textContent;
      btn.dataset.origText = old;
      btn.textContent = "Copied"; btn.classList.add("copied");
      clearTimeout(btn._copyTimer);
      btn._copyTimer = setTimeout(() => { btn.textContent = old; btn.classList.remove("copied"); }, 1400);
    }
    showToast("Configuration identifier copied");
  }
  async function copyLink(btn) {
    const ok = await copyText(window.location.href);
    if (!ok) { showToast("Could not copy link"); return; }
    if (btn) {
      const old = btn.dataset.origText || btn.textContent;
      btn.dataset.origText = old;
      btn.textContent = "Copied"; btn.classList.add("copied");
      clearTimeout(btn._copyTimer);
      btn._copyTimer = setTimeout(() => { btn.textContent = old; btn.classList.remove("copied"); }, 1400);
    }
    showToast("Shareable link copied");
  }
  function renderIdentifiers() {
    if (!uiIdentifiers.length) return;
    const host = $("identifiers");
    const sec = document.createElement("div"); sec.className = "section";
    sec.innerHTML = `<span>Configuration identifiers</span><span class="count">copy</span>`;
    host.appendChild(sec);
    const list = document.createElement("div"); list.className = "id-list"; host.appendChild(list);
    uiIdentifiers.forEach((ident) => {
      const row = document.createElement("div"); row.className = "id-row";
      const label = document.createElement("div"); label.className = "id-label"; label.textContent = ident.label || ident.id;
      const line = document.createElement("div"); line.className = "id-line";
      const code = document.createElement("code"); code.className = "id-code"; code.id = `idcode_${ident.id}`;
      const btn = document.createElement("button"); btn.type = "button"; btn.className = "copy-btn"; btn.textContent = "Copy";
      btn.addEventListener("click", () => copyIdentifier(identifierValues[ident.id] || "", btn));
      line.append(code, btn);
      row.append(label, line);
      if (ident.help) { const h = document.createElement("div"); h.className = "id-help"; h.textContent = ident.help; row.appendChild(h); }
      list.appendChild(row);
    });
    identifiersReady = true;
    updateIdentifierDisplay();
  }
  function triggerDownload(filename, data, mime) {
    const blob = data instanceof Blob ? data : new Blob([data], { type: mime || "application/octet-stream" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  function b64ToBytes(b64) {
    const bin = atob(b64); const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  let CRC_TABLE = null;
  function crc32(bytes) {
    if (!CRC_TABLE) {
      CRC_TABLE = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        CRC_TABLE[n] = c >>> 0;
      }
    }
    let c = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }
  function makeZip(files) {
    const enc = new TextEncoder();
    const chunks = []; const central = []; let offset = 0;
    const u16 = (v) => [v & 255, (v >>> 8) & 255];
    const u32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
    for (const f of files) {
      const name = enc.encode(f.name); const data = f.data; const crc = crc32(data);
      const local = new Uint8Array([0x50, 0x4B, 0x03, 0x04, ...u16(20), ...u16(0x0800), ...u16(0),
        ...u16(0), ...u16(0), ...u32(crc), ...u32(data.length), ...u32(data.length),
        ...u16(name.length), ...u16(0)]);
      chunks.push(local, name, data);
      central.push({ name, crc, size: data.length, offset });
      offset += local.length + name.length + data.length;
    }
    const centralChunks = []; let cdOffset = offset, cdSize = 0;
    for (const e of central) {
      const c = new Uint8Array([0x50, 0x4B, 0x01, 0x02, ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0),
        ...u16(0), ...u16(0), ...u32(e.crc), ...u32(e.size), ...u32(e.size), ...u16(e.name.length),
        ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(e.offset)]);
      centralChunks.push(c, e.name);
      cdSize += c.length + e.name.length;
    }
    const end = new Uint8Array([0x50, 0x4B, 0x05, 0x06, ...u16(0), ...u16(0),
      ...u16(central.length), ...u16(central.length), ...u32(cdSize), ...u32(cdOffset), ...u16(0)]);
    const total = offset + cdSize + end.length;
    const out = new Uint8Array(total); let p = 0;
    for (const ch of chunks) { out.set(ch, p); p += ch.length; }
    for (const ch of centralChunks) { out.set(ch, p); p += ch.length; }
    out.set(end, p);
    return out;
  }
  function exportVisibleGLB() {
    const parts = visibleParts();
    if (!parts.length) throw new Error("nothing visible to export");
    const buckets = new Map(); const work = [];
    const texRecords = []; const texIndex = new Map();
    for (const part of parts) {
      const p = part.prim;
      const count = p.indices ? p.indices.length : p.count;
      if (!count) continue;
      let tex = null, texIdx = -1;
      if (p.tex && p.uv) {
        tex = p.tex;
        if (texIndex.has(tex)) texIdx = texIndex.get(tex);
        else { texIdx = texRecords.length; texRecords.push(tex); texIndex.set(tex, texIdx); }
      }
      const alphaTest = p.alphaTest || 0;
      const key = p.color.slice(0, 3).map((v) => v.toFixed(4)).join(",") + "|" + p.metal.toFixed(3) + "|" + p.rough.toFixed(3) + "|" + texIdx + "|" + alphaTest.toFixed(3);
      let b = buckets.get(key);
      if (!b) { b = { color: p.color.slice(0, 3), metal: p.metal, rough: p.rough, tex, texIdx, alphaTest, count: 0, pos: null, norm: null, uv: null, vi: 0 }; buckets.set(key, b); }
      b.count += count; work.push({ part, b, count });
    }
    for (const b of buckets.values()) {
      b.pos = new Float32Array(b.count * 3); b.norm = new Float32Array(b.count * 3);
      if (b.tex) b.uv = new Float32Array(b.count * 2);
    }
    for (const w of work) {
      const p = w.part.prim, b = w.b, m = modelForPart(w.part), n = w.part.normal;
      const pidx = p.indices, ppos = p.pos, pnorm = p.norm, puv = p.uv;
      let vi = b.vi;
      for (let j = 0; j < w.count; j++) {
        const idx = pidx ? pidx[j] : j; const i3 = idx * 3;
        const x = ppos[i3], y = ppos[i3 + 1], z = ppos[i3 + 2];
        b.pos[vi * 3] = m[0] * x + m[4] * y + m[8] * z + m[12];
        b.pos[vi * 3 + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
        b.pos[vi * 3 + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
        if (b.uv) { b.uv[vi * 2] = puv[idx * 2]; b.uv[vi * 2 + 1] = puv[idx * 2 + 1]; }
        let nx = 0, ny = 1, nz = 0;
        if (pnorm) {
          const qx = pnorm[i3], qy = pnorm[i3 + 1], qz = pnorm[i3 + 2];
          nx = n[0] * qx + n[3] * qy + n[6] * qz;
          ny = n[1] * qx + n[4] * qy + n[7] * qz;
          nz = n[2] * qx + n[5] * qy + n[8] * qz;
          const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
        }
        b.norm[vi * 3] = nx; b.norm[vi * 3 + 1] = ny; b.norm[vi * 3 + 2] = nz;
        vi++;
      }
      b.vi = vi;
    }
    const json = { asset: { version: "2.0", generator: "FortneyMFG hardware-viewer" }, scene: 0, scenes: [{ nodes: [0] }],
      nodes: [{ name: "VisibleScene", mesh: 0 }], meshes: [{ name: "VisibleScene", primitives: [] }], materials: [], accessors: [], bufferViews: [], buffers: [] };
    if (texRecords.length) {
      json.images = []; json.textures = [];
      json.samplers = [{ magFilter: 9729, minFilter: 9729, wrapS: 33071, wrapT: 33071 }];
    }
    const binChunks = []; let binLen = 0;
    function pushBytes(bytes, align) {
      if (align && (binLen % align)) { const pad = new Uint8Array(align - (binLen % align)); binChunks.push(pad); binLen += pad.length; }
      const off = binLen; binChunks.push(bytes); binLen += bytes.byteLength; return off;
    }
    function addAccessor(arr, comps, typeName, min, max, target) {
      const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
      const off = pushBytes(bytes, 4);
      const bv = json.bufferViews.length;
      const bvObj = { buffer: 0, byteOffset: off, byteLength: bytes.byteLength };
      if (target !== undefined) bvObj.target = target;
      json.bufferViews.push(bvObj);
      const acc = json.accessors.length;
      const a = { bufferView: bv, componentType: 5126, count: arr.length / comps, type: typeName };
      if (min) { a.min = min; a.max = max; }
      json.accessors.push(a);
      return acc;
    }
    for (const b of buckets.values()) {
      if (!b.count) continue;
      const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < b.count; i++) {
        for (let k = 0; k < 3; k++) { const v = b.pos[i * 3 + k]; if (v < min[k]) min[k] = v; if (v > max[k]) max[k] = v; }
      }
      const attrs = {
        POSITION: addAccessor(b.pos, 3, "VEC3", min, max, 34962),
        NORMAL: addAccessor(b.norm, 3, "VEC3", null, null, 34962)
      };
      if (b.uv) attrs.TEXCOORD_0 = addAccessor(b.uv, 2, "VEC2", null, null, 34962);
      const pbr = { baseColorFactor: [b.color[0], b.color[1], b.color[2], 1], metallicFactor: b.metal, roughnessFactor: b.rough };
      if (b.tex) pbr.baseColorTexture = { index: b.texIdx };
      const matIdx = json.materials.length;
      const matOut = { pbrMetallicRoughness: pbr };
      if (b.alphaTest > 0) { matOut.alphaMode = "MASK"; matOut.alphaCutoff = b.alphaTest; }
      json.materials.push(matOut);
      json.meshes[0].primitives.push({ attributes: attrs, material: matIdx, mode: 4 });
    }
    for (let i = 0; i < texRecords.length; i++) {
      const rec = texRecords[i];
      const off = pushBytes(rec.bytes, 4);
      const bv = json.bufferViews.length;
      json.bufferViews.push({ buffer: 0, byteOffset: off, byteLength: rec.bytes.byteLength });
      json.images.push({ bufferView: bv, mimeType: rec.mimeType || "image/png" });
      json.textures.push({ source: i, sampler: 0 });
    }
    if (binLen % 4) { const pad = new Uint8Array(4 - (binLen % 4)); binChunks.push(pad); binLen += pad.length; }
    json.buffers.push({ byteLength: binLen });
    const enc = new TextEncoder();
    let jsonBytes = enc.encode(JSON.stringify(json));
    const jsonPad = (4 - (jsonBytes.length % 4)) % 4;
    if (jsonPad) { const padded = new Uint8Array(jsonBytes.length + jsonPad); padded.set(jsonBytes); padded.fill(0x20, jsonBytes.length); jsonBytes = padded; }
    const total = 12 + 8 + jsonBytes.length + 8 + binLen;
    const out = new Uint8Array(total); const dv = new DataView(out.buffer); let p = 0;
    dv.setUint32(0, 0x46546C67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true); p = 12;
    dv.setUint32(p, jsonBytes.length, true); dv.setUint32(p + 4, 0x4E4F534A, true); p += 8; out.set(jsonBytes, p); p += jsonBytes.length;
    dv.setUint32(p, binLen, true); dv.setUint32(p + 4, 0x004E4942, true); p += 8;
    for (const ch of binChunks) { out.set(ch, p); p += ch.length; }
    return out;
  }
  function uuid4() {
    if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID();
    return "00000000-0000-4000-8000-" + Math.floor(Math.random() * 1e12).toString(16).padStart(12, "0");
  }
  function wrapFootprintInPcb(footprint, board) {
    let fp = String(footprint || "");
    // Board footprint instances do not carry .kicad_mod file headers.
    fp = fp.replace(/\s*\(version\s+\d+\)/, "")
           .replace(/\s*\(generator\s+"[^"]*"\)/, "")
           .replace(/\s*\(generator_version\s+"[^"]*"\)/, "")
           .replace(/\s*\(descr\s+"(?:[^"\\]|\\.)*"\)/, "")
           .replace(/\s*\(tags\s+"(?:[^"\\]|\\.)*"\)/, "");
    const at = `\n    (at ${board.footprint_x.toFixed(3)} ${board.footprint_y.toFixed(3)})`;
    if (/\(layer\s+"F\.Cu"\)/.test(fp)) fp = fp.replace(/(\(layer\s+"F\.Cu"\))/, `$1${at}`);
    else fp = fp.replace(/(\(footprint\s+"[^"]*")/, `$1${at}`);
    const w = board.width, h = board.height, th = board.thickness || 1.6;
    const cleanName = templateVars("{carrier_config}") || "UM982EB-Carrier";
    return `(kicad_pcb (version 20240108) (generator "fortney_viewer")
  (general (thickness ${th.toFixed(2)}))
  (paper "User" ${Math.ceil(w / 10) * 10} ${Math.ceil(h / 10) * 10})
  (title_block
    (title "${cleanName}")
    (company "Fortney Manufacturing LLC")
    (comment 1 "Starter carrier board generated by the FortneyMFG hardware viewer.")
    (comment 2 "Verify hole positions, mating heights and footprints against physical parts before fabrication.")
  )
  (layers
    (0 "F.Cu" signal)
    (31 "B.Cu" signal)
    (36 "B.SilkS" user "B.Silkscreen")
    (37 "F.SilkS" user "F.Silkscreen")
    (38 "B.Mask" user)
    (39 "F.Mask" user)
    (44 "Edge.Cuts" user)
    (48 "B.Fab" user)
    (49 "F.Fab" user)
  )
  (setup (pad_to_mask_clearance 0.05))
  (net 0 "")
${fp}
  (gr_rect (start 0 0) (end ${w.toFixed(3)} ${h.toFixed(3)}) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts") (uuid "${uuid4()}"))
)
`;
  }
  function runDownload(dl) {
    try { downloadAction(dl); } catch (err) { fail("Download failed: " + err.message); }
  }
  function downloadAction(dl) {
    const filename = templateVars(dl.filename);
    if (dl.kind === "visible_glb") {
      const bytes = exportVisibleGLB();
      triggerDownload(filename, new Blob([bytes], { type: "model/gltf-binary" }));
      return;
    }
    const bundle = downloadBundles[dl.source_key] || {};
    const key = templateVars(dl.key);
    const entry = bundle[key];
    if (!entry) throw new Error(`no prebuilt data for "${key}"`);
    if (dl.kind === "text") {
      const txt = typeof entry === "string" ? entry : entry[dl.field];
      if (typeof txt !== "string") throw new Error(`missing field "${dl.field}" for "${key}"`);
      triggerDownload(filename, txt, "text/plain;charset=utf-8");
      return;
    }
    if (dl.kind === "kicad_pcb") {
      const fp = typeof entry === "string" ? entry : entry[dl.field];
      if (typeof fp !== "string") throw new Error(`missing field "${dl.field}" for "${key}"`);
      const board = dl.board || { width: 100, height: 80, footprint_x: 50, footprint_y: 40, thickness: 1.6 };
      triggerDownload(filename, wrapFootprintInPcb(fp, board), "text/plain;charset=utf-8");
      return;
    }
    if (dl.kind === "zip") {
      const files = [];
      const txt = typeof entry === "string" ? entry : entry[dl.field];
      if (typeof txt === "string") files.push({ name: templateVars(dl.zip_filename), data: new TextEncoder().encode(txt) });
      const assets = (entry[dl.assets_field] || []);
      for (const aid of assets) {
        if (!attachments[aid]) throw new Error(`missing attachment "${aid}"`);
        files.push({ name: dl.asset_prefix + aid, data: b64ToBytes(attachments[aid]) });
      }
      if (dl.readme) files.push({ name: "README.txt", data: new TextEncoder().encode(templateVars(dl.readme)) });
      triggerDownload(filename, new Blob([makeZip(files)], { type: "application/zip" }));
    }
  }
  function renderDownloads() {
    const host = $("downloads");
    if (!downloadDefs.length) { host.hidden = true; return; }
    host.hidden = false;
    const sec = document.createElement("div"); sec.className = "section";
    sec.innerHTML = `<span>Downloads</span><span class="count">current config</span>`;
    host.appendChild(sec);
    const list = document.createElement("div"); list.className = "dl-list"; host.appendChild(list);
    downloadDefs.forEach((dl) => {
      const b = document.createElement("button"); b.type = "button"; b.className = "dl-btn";
      b.title = dl.help || dl.label;
      b.innerHTML = `<span>${dl.label}${dl.help ? `<small>${dl.help}</small>` : ""}</span><span class="dl-arrow">&#8595;</span>`;
      b.addEventListener("click", () => runDownload(dl));
      list.appendChild(b);
    });
  }
  function downloadPng() {
    if (!gl) return;
    draw();
    const out = document.createElement("canvas");
    out.width = canvas.width; out.height = canvas.height;
    const ctx = out.getContext("2d");
    if (!ctx) return;
    const grad = ctx.createLinearGradient(0, 0, out.width, out.height);
    grad.addColorStop(0, "#FAFBFC"); grad.addColorStop(1, "#E5EAF0");
    ctx.fillStyle = grad; ctx.fillRect(0, 0, out.width, out.height);
    if (shadowCanvas && shadowCanvas.width === out.width && shadowCanvas.height === out.height) ctx.drawImage(shadowCanvas, 0, 0);
    ctx.drawImage(canvas, 0, 0);
    const base = (page.title || "hardware-viewer").split("|")[0].trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "hardware-viewer";
    const viewName = (views[activeView] && views[activeView].label ? views[activeView].label : activeView || "view").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    out.toBlob((blob) => {
      if (!blob) { showToast("Could not create PNG"); return; }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a"); a.href = url; a.download = `${base}-${viewName}.png`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      showToast("PNG snapshot saved");
    }, "image/png");
  }

  // ---------------------------------------------------------------- dock / tray / drawer
  function setTray(open) {
    const tray = $("actionTray"), btn = $("dockToggle");
    if (!tray || !btn) return;
    tray.hidden = !open;
    btn.setAttribute("aria-expanded", String(open));
    btn.classList.toggle("active", open);
    if (open) {
      $("layersPanel").hidden = true; $("layersBtn").setAttribute("aria-expanded", "false"); $("layersBtn").classList.remove("active");
    }
  }
  function closeDrawer() {
    $("side").classList.remove("open");
    $("backdrop").classList.remove("show");
  }
  function setupDock() {
    const dock = $("actionDock");
    const hasIds = uiIdentifiers.length > 0, hasDls = downloadDefs.length > 0;
    if (!hasIds && !hasDls) { dock.hidden = true; return; }
    dock.hidden = false;
    if (hasIds) renderIdentifiers(); else $("identifiers").hidden = true;
    renderDownloads();
    $("dockIdRow").hidden = !hasIds;
    $("dockPrimary").hidden = !hasDls;
    if (hasDls) {
      $("dockPrimary").textContent = downloadDefs[0].label;
      $("dockPrimary").title = downloadDefs[0].help || downloadDefs[0].label;
      $("dockPrimary").addEventListener("click", () => runDownload(downloadDefs[0]));
    }
    $("dockCopy").addEventListener("click", () => {
      if (!uiIdentifiers.length) return;
      const primary = uiIdentifiers[uiIdentifiers.length - 1];
      copyIdentifier(identifierValues[primary.id] || "", $("dockCopy"));
    });
    $("dockShare").addEventListener("click", () => copyLink($("dockShare")));
    $("dockToggle").addEventListener("click", (ev) => { ev.stopPropagation(); setTray($("actionTray").hidden); });
    $("actionTray").addEventListener("pointerdown", (ev) => ev.stopPropagation());
  }
  function setupDrawer() {
    $("menuBtn").addEventListener("click", (ev) => {
      ev.stopPropagation();
      $("side").classList.toggle("open");
      $("backdrop").classList.toggle("show", $("side").classList.contains("open"));
    });
    $("backdrop").addEventListener("click", closeDrawer);
  }

  // ---------------------------------------------------------------- inspector / picking
  function projectPoint(p, vp, cssW, cssH) {
    const x = p[0], y = p[1], z = p[2];
    const cx = vp[0] * x + vp[4] * y + vp[8] * z + vp[12];
    const cy = vp[1] * x + vp[5] * y + vp[9] * z + vp[13];
    const cw = vp[3] * x + vp[7] * y + vp[11] * z + vp[15];
    if (cw <= 1e-6) return null;
    return [(cx / cw * 0.5 + 0.5) * cssW, (1 - (cy / cw * 0.5 + 0.5)) * cssH];
  }
  function inspectorKeyForPart(part) {
    if (part._inspKey !== undefined) return part._inspKey;
    let key = null;
    if (part.names) {
      for (const n of part.names) {
        if (Object.prototype.hasOwnProperty.call(inspectorDefs, n)) { key = n; break; }
      }
    }
    part._inspKey = key;
    return key;
  }
  function rayForClient(cx, cy) {
    const rect = canvas.getBoundingClientRect();
    const nx = ((cx - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    const ny = 1 - ((cy - rect.top) / Math.max(1, rect.height)) * 2;
    const eye = cameraEye();
    let fx = target[0] - eye[0], fy = target[1] - eye[1], fz = target[2] - eye[2];
    let fl = Math.hypot(fx, fy, fz) || 1; fx /= fl; fy /= fl; fz /= fl;
    let rx = -fz, ry = 0, rz = fx;
    let rl = Math.hypot(rx, ry, rz) || 1; rx /= rl; rz /= rl;
    const ux = ry * fz - rz * fy, uy = rz * fx - rx * fz, uz = rx * fy - ry * fx;
    const aspect = Math.max(1, rect.width) / Math.max(1, rect.height);
    const th = Math.tan(fov / 2);
    let dx = fx + rx * nx * aspect * th + ux * ny * th;
    let dy = fy + ry * nx * aspect * th + uy * ny * th;
    let dz = fz + rz * nx * aspect * th + uz * ny * th;
    const dl = Math.hypot(dx, dy, dz) || 1;
    return { origin: eye, dir: [dx / dl, dy / dl, dz / dl] };
  }
  function rayAabb(o, d, min, max) {
    let tmin = 0, tmax = Infinity;
    for (let i = 0; i < 3; i++) {
      const oi = i === 0 ? o[0] : i === 1 ? o[1] : o[2];
      const di = i === 0 ? d[0] : i === 1 ? d[1] : d[2];
      const mn = i === 0 ? min[0] : i === 1 ? min[1] : min[2];
      const mx = i === 0 ? max[0] : i === 1 ? max[1] : max[2];
      if (Math.abs(di) < 1e-12) { if (oi < mn || oi > mx) return false; }
      else {
        let t1 = (mn - oi) / di, t2 = (mx - oi) / di;
        if (t1 > t2) { const tt = t1; t1 = t2; t2 = tt; }
        if (t1 > tmin) tmin = t1; if (t2 < tmax) tmax = t2;
        if (tmin > tmax) return false;
      }
    }
    return tmax >= 1e-5;
  }
  function pickPart(part, o, d, bestT) {
    const p = part.prim, pos = p.pos, idx = p.indices, m = modelForPart(part);
    const count = p.indices ? p.indices.length : p.count;
    const v = (i) => {
      const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
      return [
        m[0] * x + m[4] * y + m[8] * z + m[12],
        m[1] * x + m[5] * y + m[9] * z + m[13],
        m[2] * x + m[6] * y + m[10] * z + m[14]
      ];
    };
    let best = null;
    for (let t = 0; t < count; t += 3) {
      const i0 = idx ? idx[t] : t, i1 = idx ? idx[t + 1] : t + 1, i2 = idx ? idx[t + 2] : t + 2;
      const a = v(i0), b = v(i1), c = v(i2);
      const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2];
      const e2x = c[0] - a[0], e2y = c[1] - a[1], e2z = c[2] - a[2];
      const hx = d[1] * e2z - d[2] * e2y, hy = d[2] * e2x - d[0] * e2z, hz = d[0] * e2y - d[1] * e2x;
      const det = e1x * hx + e1y * hy + e1z * hz;
      if (Math.abs(det) < 1e-10) continue;
      const inv = 1 / det;
      const sx = o[0] - a[0], sy = o[1] - a[1], sz = o[2] - a[2];
      const u = inv * (sx * hx + sy * hy + sz * hz);
      if (u < 0 || u > 1) continue;
      const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
      const vv = inv * (d[0] * qx + d[1] * qy + d[2] * qz);
      if (vv < 0 || u + vv > 1) continue;
      const tt = inv * (e2x * qx + e2y * qy + e2z * qz);
      if (tt > 1e-5 && tt < bestT && (!best || tt < best.t)) {
        best = { t: tt, point: [o[0] + d[0] * tt, o[1] + d[1] * tt, o[2] + d[2] * tt] };
      }
    }
    return best;
  }
  function pickAt(cx, cy) {
    if (!Object.keys(inspectorDefs).length) return;
    const ray = rayForClient(cx, cy);
    let best = null;
    for (const part of visibleParts()) {
      const key = inspectorKeyForPart(part);
      if (!key) continue;
      const b = partWorldBounds(part);
      if (!rayAabb(ray.origin, ray.dir, b.min, b.max)) continue;
      const hit = pickPart(part, ray.origin, ray.dir, best ? best.t : Infinity);
      if (hit) best = { t: hit.t, point: hit.point, key };
    }
    if (best) showInspector(best.key, best.point);
    else hideInspector();
  }
  function hideInspector() {
    selectedInspectorKey = null; selectedHit = null;
    $("inspector").hidden = true; $("pickMarker").hidden = true;
  }
  function showInspector(key, point) {
    const info = inspectorDefs[key];
    if (!info) return;
    selectedInspectorKey = key; selectedHit = point ? [point[0], point[1], point[2]] : null;
    const host = $("inspector");
    host.innerHTML = "";
    const head = document.createElement("div"); head.className = "insp-head";
    const titleBox = document.createElement("div");
    const h = document.createElement("h3"); h.className = "insp-title"; h.textContent = info.title || key;
    titleBox.appendChild(h);
    if (info.subtitle) { const s = document.createElement("div"); s.className = "insp-sub"; s.textContent = info.subtitle; titleBox.appendChild(s); }
    const close = document.createElement("button"); close.type = "button"; close.className = "mini-btn"; close.textContent = "Close";
    close.addEventListener("click", hideInspector);
    head.append(titleBox, close); host.appendChild(head);
    if (info.badge) { const badge = document.createElement("span"); badge.className = "insp-badge"; badge.textContent = info.badge; host.appendChild(badge); }
    if (info.description) { const p = document.createElement("p"); p.className = "insp-desc"; p.textContent = info.description; host.appendChild(p); }
    if (info.fields && info.fields.length) {
      const dl = document.createElement("dl"); dl.className = "insp-fields";
      info.fields.forEach((f) => {
        if (!f.label && !f.value) return;
        const dt = document.createElement("dt"); dt.textContent = f.label;
        const dd = document.createElement("dd");
        if (f.url) { const a = document.createElement("a"); a.href = f.url; a.target = "_blank"; a.rel = "noopener"; a.textContent = f.value; dd.appendChild(a); }
        else dd.textContent = f.value;
        dl.append(dt, dd);
      });
      host.appendChild(dl);
    }
    if (info.link && info.link.url) {
      const a = document.createElement("a"); a.className = "insp-link"; a.href = info.link.url; a.target = "_blank"; a.rel = "noopener";
      a.textContent = info.link.label || "Open link"; a.insertAdjacentText("beforeend", " ↗"); host.appendChild(a);
    }
    host.hidden = false;
    draw();
  }

  // ---------------------------------------------------------------- draw
  const missingItems = allItems.concat(sceneLayers).filter(itemMissing);
  if (missingItems.length) fail("GLB node missing for: " + missingItems.map((it) => it.id).join(", "));

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = Math.max(1, canvas.clientWidth), cssH = Math.max(1, canvas.clientHeight);
    const w = Math.max(1, Math.floor(cssW * dpr)), h = Math.max(1, Math.floor(cssH * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    if (shadowCanvas && (shadowCanvas.width !== w || shadowCanvas.height !== h)) { shadowCanvas.width = w; shadowCanvas.height = h; }
    return [w, h, cssW, cssH, dpr];
  }
  function mat4Perspective(fovy, aspect, near, far) {
    const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
    return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
  }
  function mat4LookAt(eye, center, up) {
    let zx = eye[0] - center[0], zy = eye[1] - center[1], zz = eye[2] - center[2];
    let l = Math.hypot(zx, zy, zz); zx /= l; zy /= l; zz /= l;
    let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
    l = Math.hypot(xx, xy, xz) || 1; xx /= l; xy /= l; xz /= l;
    const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
    return new Float32Array([
      xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0,
      -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
      -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
      -(zx * eye[0] + zy * eye[1] + zz * eye[2]), 1
    ]);
  }
  function drawShadow(bounds, vp, cssW, cssH) {
    if (!sctx || !shadowCanvas) return;
    sctx.save();
    sctx.setTransform(1, 0, 0, 1, 0, 0);
    sctx.clearRect(0, 0, shadowCanvas.width, shadowCanvas.height);
    if (bounds) {
      const pad = 0.0012;
      const x0 = bounds.min[0] - pad, x1 = bounds.max[0] + pad;
      const z0 = bounds.min[2] - pad, z1 = bounds.max[2] + pad;
      const gy = bounds.min[1] - 0.0008;
      const corners = [[x0, gy, z0], [x1, gy, z0], [x1, gy, z1], [x0, gy, z1]];
      const pts = [];
      let ok = true;
      for (const c of corners) {
        const p = projectPoint(c, vp, cssW, cssH);
        if (!p) { ok = false; break; }
        pts.push(p);
      }
      if (ok) {
        const dpr = shadowCanvas.width / Math.max(1, cssW);
        sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const path = () => {
          sctx.beginPath(); sctx.moveTo(pts[0][0], pts[0][1]);
          for (let i = 1; i < 4; i++) sctx.lineTo(pts[i][0], pts[i][1]);
          sctx.closePath();
        };
        try { sctx.filter = "blur(18px)"; } catch (_) {}
        sctx.fillStyle = "rgba(22, 42, 68, 0.16)";
        path(); sctx.fill();
        try { sctx.filter = "blur(7px)"; } catch (_) {}
        const cx = (pts[0][0] + pts[1][0] + pts[2][0] + pts[3][0]) / 4;
        const cy = (pts[0][1] + pts[1][1] + pts[2][1] + pts[3][1]) / 4;
        sctx.fillStyle = "rgba(22, 42, 68, 0.09)";
        sctx.beginPath();
        pts.forEach((p, i) => {
          const x = cx + (p[0] - cx) * 0.82, y = cy + (p[1] - cy) * 0.82;
          if (i === 0) sctx.moveTo(x, y); else sctx.lineTo(x, y);
        });
        sctx.closePath(); sctx.fill();
      }
    }
    sctx.restore();
  }
  function draw() {
    if (!gl) return;
    const [w, h, cssW, cssH] = resize();
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK);
    const proj = mat4Perspective(fov, w / h, 0.002, 20.0);
    const view = mat4LookAt(cameraEye(), target, [0, 1, 0]);
    const vp = mat4Mul(proj, view);
    gl.uniformMatrix4fv(loc.uVP, false, vp);
    const scene = sceneData();
    const parts = scene.parts;
    const drawParts = (list) => {
      for (const part of list) {
        const p = part.prim;
        if (p.tex && p.uv && !p.tex.texture) continue;
        const model = modelForPart(part);
        gl.uniformMatrix4fv(loc.uModel, false, model);
        gl.uniformMatrix3fv(loc.uNormal, false, part.normal);
        gl.uniform3f(loc.uColor, p.color[0], p.color[1], p.color[2]);
        gl.uniform1f(loc.uMetal, p.metal); gl.uniform1f(loc.uRough, p.rough);
        const useTex = !!(p.tex && p.uv && p.tex.texture);
        gl.uniform1f(loc.uAlphaTest, useTex ? (p.alphaTest || 0) : 0);
        if (useTex) {
          gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, p.tex.texture);
          gl.uniform1f(loc.uUseTex, 1);
          const sc = p.tex.uvScale || [1, 1];
          gl.uniform2f(loc.uUVScale, sc[0], sc[1]);
          if (loc.aUV >= 0) {
            gl.bindBuffer(gl.ARRAY_BUFFER, p.vboUV);
            gl.enableVertexAttribArray(loc.aUV); gl.vertexAttribPointer(loc.aUV, 2, gl.FLOAT, false, 0, 0);
          }
        } else {
          gl.uniform1f(loc.uUseTex, 0);
          gl.uniform2f(loc.uUVScale, 1, 1);
          if (loc.aUV >= 0) { gl.disableVertexAttribArray(loc.aUV); gl.vertexAttrib2f(loc.aUV, 0, 0); }
        }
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
    drawParts(parts);
    drawShadow(scene.bounds, vp, cssW, cssH);
    if (selectedHit && !$("inspector").hidden) {
      const s = projectPoint(selectedHit, vp, cssW, cssH);
      const marker = $("pickMarker");
      if (s && s[0] >= 0 && s[1] >= 0 && s[0] <= cssW && s[1] <= cssH) {
        marker.style.left = `${s[0]}px`; marker.style.top = `${s[1]}px`; marker.hidden = false;
      } else marker.hidden = true;
    } else if ($("pickMarker")) $("pickMarker").hidden = true;
  }

  function sceneData() {
    if (cachedScene) return cachedScene;
    const out = [];
    sceneLayers.forEach((layer) => { if (layerActive(layer)) out.push(...partsForItem(layer)); });
    allItems.forEach((it) => { if (itemActive(it)) out.push(...partsForItem(it)); });
    cachedScene = { parts: out, bounds: boundsForParts(out) };
    return cachedScene;
  }
  function visibleParts() { return sceneData().parts; }

  // ---------------------------------------------------------------- URL state / init
  function updateUrlState() {
    if (!stateReady) return;
    try {
      const p = new URLSearchParams(window.location.search);
      [...p.keys()].forEach((k) => {
        if (k.startsWith("c_") || k.startsWith("l_") || k === "v" || k === "x" || k === "s") p.delete(k);
      });
      uiControls.forEach((c) => {
        const v = controlValues[c.id];
        const def = c.default;
        const same = c.type === "checkbox" ? !!v === !!def : String(v) === String(def);
        if (!same) p.set(`c_${c.id}`, c.type === "checkbox" ? (v ? "1" : "0") : String(v));
      });
      allItems.forEach((it) => {
        const def = it.default !== false;
        if (!!visible[it.id] !== def) p.set(`l_${it.id}`, visible[it.id] ? "1" : "0");
      });
      if (activeView && activeView !== camera.default_view) p.set("v", activeView);
      if (explodePercent > 0.001) p.set("x", String(Math.round(explodePercent * 100) / 100));
      if (slideCfg && slideMm > 0.001) p.set("s", String(Math.round(slideMm * 1000) / 1000));
      const qs = p.toString();
      const next = window.location.pathname + (qs ? `?${qs}` : "") + window.location.hash;
      window.history.replaceState(null, "", next);
    } catch (_) { /* file:// or sandboxed browsers may deny history updates */ }
  }

  let userNavigated = false;
  ["pointerdown", "wheel"].forEach((ev) => canvas.addEventListener(ev, () => { userNavigated = true; }, { passive: true }));
  window.addEventListener("resize", () => {
    if (!hasFrames && !userNavigated) { if (camera.auto_fit_controls) fitVisible(false); else fitFraming(false); }
    draw();
  });
  setupDock();
  setupDrawer();
  syncControlsUI();
  updateIdentifierDisplay();
  syncRows();
  updateCounts();
  markActiveView();
  if (!hasFrames && camera.auto_fit_controls) fitVisible(false);
  else fitFraming(false);
  stateReady = true;
  draw();

  window.FortneyViewer = {
    exportVisibleGLB,
    controlValues,
    state: () => ({
      controls: Object.assign({}, controlValues),
      identifiers: Object.assign({}, identifierValues),
      visible: Object.assign({}, visible),
      view: activeView,
      explode: explodePercent,
      slide: slideMm,
      slideStops: slideCfg ? slideStops() : [],
      selection: selectedInspectorKey
    }),
    setControl: (id, value) => setControlValue(id, value, true),
    setView: (name) => applyView(name),
    setSlide: (mm, opts) => setSlide(mm, opts || { persist: true }),
    fit: () => fitVisible(true),
    pick: (x, y) => pickAt(x, y)
  };
})();
