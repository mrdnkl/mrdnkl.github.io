"use strict";
(function(){
/* ---------- state ---------- */
let records = []; // source of truth
let uid = 0;
let dragId = null;
const $ = (s) => document.querySelector(s);

/* ---------- parsing ---------- */
function stripBOM(t) {
  return t && t.charCodeAt(0) === 0xfeff ? t.slice(1) : t;
}

function detectFormat(text) {
  const head = (text || "").replace(/^\s+/, "").slice(0, 200).toLowerCase();
  if (head.startsWith("[playlist]")) return "pls";
  return "m3u"; // #EXTM3U, or a bare list of URLs
}

// Split an EXTINF payload at the first comma that is NOT inside quotes.
function splitOnUnquotedComma(s) {
  let q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"') q = !q;
    else if (c === "," && !q) return [s.slice(0, i), s.slice(i + 1)];
  }
  return [s, ""];
}

function parseExtinf(line) {
  const payload = line.slice(line.indexOf(":") + 1);
  const [left, title] = splitOnUnquotedComma(payload);
  const durMatch = left.match(/^\s*(-?\d+(?:\.\d+)?)/);
  const duration = durMatch ? Number(durMatch[1]) : -1;
  const attrs = {};
  const re = /([A-Za-z0-9_-]+)="([^"]*)"/g;
  let m;
  while ((m = re.exec(left)) !== null) attrs[m[1]] = m[2];
  return { duration, attrs, title: title.trim() };
}

function parseM3U(text, source) {
  const out = [];
  const lines = (text || "").split(/\r?\n/);
  let pending = { duration: -1, attrs: {}, title: "", trailer: [] };
  const reset = () => (pending = { duration: -1, attrs: {}, title: "", trailer: [] });
  for (const raw of lines) {
    const t = raw.trim();
    if (t === "") continue;
    if (/^#EXTM3U/i.test(t)) continue;
    if (/^#EXTINF:/i.test(t)) {
      const p = parseExtinf(t);
      pending.duration = p.duration;
      pending.attrs = p.attrs;
      pending.title = p.title;
      continue;
    }
    if (t.startsWith("#")) {
      pending.trailer.push(raw);
      continue;
    }
    // a non-comment, non-empty line is a URL / path -> close a record
    out.push({
      id: ++uid,
      url: t,
      title: pending.title,
      duration: pending.duration,
      attrs: pending.attrs,
      trailer: pending.trailer,
      source,
    });
    reset();
  }
  return out;
}

function parsePLS(text, source) {
  const lines = (text || "").split(/\r?\n/);
  const byN = {}; // n -> {url,title,duration}
  for (const raw of lines) {
    const line = raw.trim();
    const m = line.match(/^(File|Title|Length)(\d+)\s*=\s*(.*)$/i);
    if (!m) continue;
    const key = m[1].toLowerCase(),
      n = m[2],
      val = m[3];
    byN[n] ||= { url: "", title: "", duration: -1 };
    if (key === "file") byN[n].url = val;
    else if (key === "title") byN[n].title = val;
    else if (key === "length") byN[n].duration = Number(val) || -1;
  }
  return Object.keys(byN)
    .sort((a, b) => a - b)
    .filter((n) => byN[n].url)
    .map((n) => ({
      id: ++uid,
      url: byN[n].url,
      title: byN[n].title,
      duration: byN[n].duration,
      attrs: {},
      trailer: [],
      source,
    }));
}

function parseAny(text, source) {
  text = stripBOM(text || "");
  return detectFormat(text) === "pls" ? parsePLS(text, source) : parseM3U(text, source);
}

/* ---------- serializing ---------- */
function extinfLine(r) {
  const attrs = Object.entries(r.attrs)
    .map(([k, v]) => ` ${k}="${v}"`)
    .join("");
  const dur = Number.isFinite(r.duration) ? r.duration : -1;
  return `#EXTINF:${dur}${attrs},${r.title}`;
}

function hasMeta(r) {
  return (
    r.title || (Number.isFinite(r.duration) && r.duration !== -1) || Object.keys(r.attrs).length || r.trailer.length
  );
}

function toM3U(recs) {
  let out = `#EXTM3U\n# PLAYLIST CHECK BY MURID NAKAL ${new Date().toLocaleDateString("en-GB").replace(/\//g, "/")}\n\n`;
  for (const r of recs) {
    if (hasMeta(r)) {
      out += extinfLine(r) + "\n";
      for (const tl of r.trailer) out += tl + "\n";
    }
    out += r.url + "\n\n";
  }
  return out;
}

function toPLS(recs) {
  let out = "[playlist]\n";
  recs.forEach((r, i) => {
    const n = i + 1;
    out += `File${n}=${r.url}\n`;
    out += `Title${n}=${r.title}\n`;
    out += `Length${n}=${Number.isFinite(r.duration) ? r.duration : -1}\n`;
  });
  out += `NumberOfEntries=${recs.length}\nVersion=2\n`;
  return out;
}

function download(filename, text) {
  // Blob from a JS string is UTF-8 with no BOM — exactly what we want.
  const blob = new Blob([text], { type: "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ---------- notices ---------- */
function notify(msg, kind = "info") {
  $("#notice").innerHTML = `<div class="${kind}">${msg}</div>`;
}
function clearNotice() {
  $("#notice").innerHTML = "";
}

/* ---------- filtering helper ---------- */
function currentFilter() {
  return $("#groupFilter").value;
}
function isFiltered() {
  return currentFilter() !== "__all__";
}
function groupOf(r) {
  return r.attrs["group-title"] || "";
}
function visibleRecords() {
  if (!isFiltered()) return records;
  const g = currentFilter();
  return records.filter((r) => groupOf(r) === g);
}

/* ---------- render ---------- */

function render() {
  const main = $("#main");
  const empty = $("#empty");
  const hasRecs = records.length > 0;
  empty.style.display = hasRecs ? "none" : "";

  // leave URL controls usable regardless
  $("#btnDedupe").disabled =
    $("#btnGroupSort").disabled =
    $("#btnTitleSort").disabled =
    $("#btnM3U").disabled =
    $("#btnPLS").disabled =
    $("#btnClear").disabled =
      !hasRecs;

  refreshGroupFilter();
  updateStats();

  if (!hasRecs) {
    main.querySelectorAll(".table-responsive, table").forEach((el) => el.remove());
    return;
  }

  const rows = visibleRecords();
  const filtered = isFiltered();
  const table = document.createElement("table");

  table.innerHTML = `
    <thead><tr>
      <th class="col-h"></th>
      <th class="col-n">#</th>
      <th>source</th>
      <th>group</th>
      <th>title</th>
      <th class="dur">dur</th>
      <th class="col-status">info</th>
      <th>logo</th>
      <th>url</th>
      <th class="col-x"></th>
    </tr></thead><tbody></tbody>`;

  const tbody = table.querySelector("tbody");
  rows.forEach((r, i) => {
    const tr = document.createElement("tr");
    tr.dataset.id = r.id;
    const handleTitle = filtered ? "Reordering is off while a group filter is active" : "Drag to reorder";

    tr.innerHTML = `
      <td class="col-h" title="${handleTitle}" ${filtered ? "" : 'draggable="true"'}>⠿</td>
      <td class="col-n">${i + 1}</td>
      <td><span class="src" title="${esc(r.source)}" style="border-color:${srcColor(r.source)};color:${srcColor(r.source)}">${esc(r.source)}</span></td>
      <td><input class="cell grp" value="${esc(groupOf(r))}" data-f="group" placeholder="—"></td>
      <td><input class="cell ttl" value="${esc(r.title)}" data-f="title" placeholder="—"></td>
      <td><input class="cell dur" value="${Number.isFinite(r.duration) ? r.duration : -1}" data-f="duration"></td>
      <td class="col-status" data-status-id="${r.id}">${r._lastPing ? escStatusText(r._lastPing) : ""}</td>
      <td><input class="cell logo" value="${esc(r.attrs["tvg-logo"] || "")}" data-f="tvg-logo" placeholder="—"></td>
      <td><input class="cell url" value="${esc(r.url)}" data-f="url" spellcheck="false"></td>
      <td class="col-x"><button class="del" title="Delete record" data-del="1">✕</button></td>`;

    // edits
    tr.querySelectorAll("input.cell").forEach((inp) => {
      inp.addEventListener("change", () => applyEdit(r.id, inp.dataset.f, inp.value));
    });

    tr.querySelector("[data-del]").addEventListener("click", () => deleteRecord(r.id));

    // drag reorder (handle only, whole-list order)
    if (!filtered) {
      const h = tr.querySelector(".col-h");
      h.addEventListener("dragstart", (e) => {
        dragId = r.id;
        tr.classList.add("dragging-row");
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", String(r.id));
      });
      h.addEventListener("dragend", () => {
        tr.classList.remove("dragging-row");
        clearDropMarks();
        dragId = null;
      });
      tr.addEventListener("dragover", (e) => {
        if (dragId == null) return;
        e.preventDefault();
        const rect = tr.getBoundingClientRect();
        const below = e.clientY - rect.top > rect.height / 2;
        clearDropMarks();
        tr.classList.add(below ? "drop-below" : "drop-above");
      });
      tr.addEventListener("drop", (e) => {
        e.preventDefault();
        if (dragId == null) return;
        const rect = tr.getBoundingClientRect();
        const below = e.clientY - rect.top > rect.height / 2;
        moveRecord(dragId, r.id, below);
      });
    }

    tbody.appendChild(tr);
  });

  // Create responsive container and append table to it
  const tableWrapper = document.createElement("div");
  tableWrapper.className = "table-responsive";
  tableWrapper.appendChild(table);

  // Clear old wrappers/tables and append the new responsive wrapper
  main.querySelectorAll(".table-responsive, table").forEach((el) => el.remove());
  main.appendChild(tableWrapper);
}

function clearDropMarks() {
  document.querySelectorAll(".drop-above,.drop-below").forEach((el) => el.classList.remove("drop-above", "drop-below"));
}

function esc(s) {
  return String(s || "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
}

/* stable-ish color per source name */
function srcColor(name) {
  let h = 0;
  for (const ch of String(name || "")) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const hue = h % 360;
  return `hsl(${hue} 45% 68%)`;
}

/* ---------- mutations ---------- */
function applyEdit(id, field, value) {
  const r = records.find((x) => x.id === id);
  if (!r) return;
  if (field === "group") {
    if (value.trim()) r.attrs["group-title"] = value;
    else delete r.attrs["group-title"];
    render(); // group change can affect the filter list
    return;
  }
  if (field === "tvg-logo") {
    if (value.trim()) r.attrs["tvg-logo"] = value;
    else delete r.attrs["tvg-logo"];
    return;
  }
  if (field === "duration") {
    const n = Number(value);
    r.duration = Number.isFinite(n) ? n : -1;
    return;
  }
  if (field === "url") {
    r.url = value;
    delete r._lastPing;
    return;
  } // clear last ping when URL changes
  r[field] = value; // title edit (no full re-render needed)
}

function deleteRecord(id) {
  records = records.filter((r) => r.id !== id);
  render();
}

function moveRecord(fromId, toId, below) {
  if (fromId === toId) return;
  const from = records.findIndex((r) => r.id === fromId);
  let to = records.findIndex((r) => r.id === toId);
  if (from < 0 || to < 0) return;
  const [moved] = records.splice(from, 1);
  to = records.findIndex((r) => r.id === toId); // re-find after splice
  const insertAt = below ? to + 1 : to;
  records.splice(insertAt, 0, moved);
  render();
}

function dedupe() {
  const seen = new Set();
  const kept = [];
  let removed = 0;
  for (const r of records) {
    const key = r.url.trim().toLowerCase();
    if (seen.has(key)) {
      removed++;
      continue;
    }
    seen.add(key);
    kept.push(r);
  }
  records = kept;
  render();
  notify(
    removed
      ? `Removed ${removed} duplicate ${removed === 1 ? "record" : "records"} (matched by URL).`
      : "No duplicate URLs found.",
    removed ? "ok" : "info"
  );
}

function groupSort() {
  // stable sort: group order = first appearance; ungrouped last
  const order = new Map();
  let seq = 0;
  for (const r of records) {
    const g = groupOf(r);
    if (!order.has(g)) order.set(g, g === "" ? 1e9 : seq++);
  }
  records = records
    .map((r, i) => ({ r, i }))
    .sort((a, b) => order.get(groupOf(a.r)) - order.get(groupOf(b.r)) || a.i - b.i)
    .map((x) => x.r);
  render();
  notify("Records grouped by group-title (first-seen order, ungrouped last).", "info");
}

function titleSort() {
  records = records
    .map((r, i) => ({ r, i }))
    .sort((a, b) => {
      const aTitle = String(a.r.title || "")
        .trim()
        .toLowerCase();
      const bTitle = String(b.r.title || "")
        .trim()
        .toLowerCase();
      if (aTitle === "" && bTitle === "") return a.i - b.i;
      if (aTitle === "") return 1;
      if (bTitle === "") return -1;
      return aTitle.localeCompare(bTitle) || a.i - b.i;
    })
    .map((x) => x.r);
  render();
  notify("Records sorted by title (alphabetically, empty titles last).", "info");
}

/* ---------- group filter ---------- */
function refreshGroupFilter() {
  const sel = $("#groupFilter");
  const prev = sel.value;
  const groups = [...new Set(records.map(groupOf).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  sel.innerHTML =
    `<option value="__all__">All groups (${records.length})</option>` +
    groups
      .map((g) => `<option value="${esc(g)}">${esc(g)} (${records.filter((r) => groupOf(r) === g).length})</option>`)
      .join("");
  sel.value = [...sel.options].some((o) => o.value === prev) ? prev : "__all__";
}

/* ---------- stats ---------- */
function updateStats() {
  if (!records.length) {
    $("#stats").textContent = "No records loaded!";
    return;
  }
  const sources = new Set(records.map((r) => r.source)).size;
  const urls = records.map((r) => r.url.trim().toLowerCase());
  const dupes = urls.length - new Set(urls).size;
  const groups = new Set(records.map(groupOf).filter(Boolean)).size;
  $("#stats").innerHTML =
    `Status: <b>${records.length}</b> Channels · <b>${sources}</b> ${sources === 1 ? "File" : "files"} · ` +
    `<span class="amber">${groups}</span> Groups` +
    (dupes ? ` · <span class="warn">${dupes} Dup URL${dupes === 1 ? "" : "s"}</span>` : "");
}

/* ---------- load ---------- */
function loadFiles(fileList) {
  const files = [...fileList];
  if (!files.length) return;
  let done = 0,
    added = 0;
  const summary = [];
  files.forEach((file) => {
    const reader = new FileReader();
    reader.onload = () => {
      const recs = parseAny(String(reader.result || ""), file.name);
      records.push(...recs);
      added += recs.length;
      summary.push(`${file.name}: ${recs.length}`);
      if (++done === files.length) {
        render();
        // ping the newly added records (per-file)
        if (added) pingRecords(records.slice(-added));
        notify(`Loaded ${added} Channel${added === 1 ? "" : "s"} — ${summary.join(" · ")}`, "ok");
      } else {
        // partial: still render intermediate progress and ping this file's records
        render();
        if (recs.length) pingRecords(recs);
        notify(`Loaded ${recs.length} Channel${recs.length === 1 ? "" : "s"} from ${file.name}`, "ok");
      }
    };
    reader.onerror = () => {
      if (++done === files.length) render();
      notify(`Could not read ${file.name}.`, "warn");
    };
    reader.readAsText(file); // UTF-8
  });
}

// Load from a URL (CORS required)
function loadFromURL() {
  const urlStr = $("#urlInput").value.trim();
  if (!urlStr) {
    notify("Please enter a URL.", "warn");
    return;
  }

  // try to extract filename from URL
  let filename = "playlist";
  try {
    const u = new URL(urlStr);
    const path = u.pathname;
    const lastSlash = path.lastIndexOf("/");
    const fname = lastSlash >= 0 ? path.slice(lastSlash + 1) : path;
    if (fname && fname.length > 1) filename = fname;
  } catch (e) {}

  notify("Loading from URL...", "info");
  $("#btnLoadURL").disabled = true;
  fetch(urlStr, {
    method: "GET",
    headers: { Accept: "*/*" },
    mode: "cors",
  })
    .then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.text();
    })
    .then((text) => {
      const recs = parseAny(text, filename);
      records.push(...recs);
      render();
      if (recs.length) pingRecords(recs);
      notify(`Loaded ${recs.length} Channel${recs.length === 1 ? "" : "s"} from ${filename}`, "ok");
      
      //$("#urlInput").value = ""; // clear after success
    })
    .catch((err) => {
      notify(`Failed to load URL: ${err.message}`, "warn");
    })
    .finally(() => {
      $("#btnLoadURL").disabled = false;
    });

  /* ---------- exports ---------- */
}
function exportM3U() {
  const name = ($("#fname").value.trim() || "combined").replace(/\.(m3u8?|pls)$/i, "");
  download(name + `_${new Date().toLocaleDateString("en-GB").replace(/\//g, "-")}.m3u`, toM3U(records));
}
function exportPLS() {
  const lossy = records.some((r) => Object.keys(r.attrs).length || r.trailer.length);
  const name = ($("#fname").value.trim() || "combined").replace(/\.(m3u8?|pls)$/i, "");
  download(name + `_${new Date().toLocaleDateString("en-GB").replace(/\//g, "-")}.pls`, toPLS(records));
  if (lossy)
    notify(
      "Exported .pls — group / logo / tvg attributes and extra directives were dropped (PLS can't hold them). Your working set here is unchanged; export .m3u8 for a lossless copy.",
      "warn"
    );
  else notify("Exported .pls.", "ok");
}

/* ---------- ping URL (HEAD then Range GET) ---------- */
/*
async function pingURL(url, timeout = 5000) {
  const start = performance.now();
  const ac = new AbortController();
  const id = setTimeout(()=>ac.abort(), timeout);

  async function tryFetch(opts) {
    try {
      const res = await fetch(url, Object.assign({
        method: opts.method,
        cache: 'no-cache',
        mode: 'cors',
        signal: ac.signal,
      }, opts.extra || {}));
      const time = Math.round(performance.now() - start);
      return { res, time };
    } catch (err) {
      throw err;
    }
  }

  try {
    // Try HEAD first
    try {
      const attempt = await tryFetch({ method: 'HEAD' });
      const { res, time } = attempt;
      if (res.ok) return { alive: true, ok: true, status: res.status, time, error: null, corsBlocked: false };
      if (res.status === 405 || res.status === 501) {
        // fall through to GET
      } else {
        return { alive: false, ok: false, status: res.status, time, error: `HTTP ${res.status}`, corsBlocked: false };
      }
    } catch (err) {
      if (err.name === 'AbortError') return { alive: false, ok: false, status: null, time: null, error: 'timeout', corsBlocked: false };
      // fall through to GET on network/CORS error
    }

    // Try a minimal GET with Range
    try {
      const attempt2 = await tryFetch({ method: 'GET', extra: { headers: { 'Range': 'bytes=0-0' } } });
      const { res, time } = attempt2;
      if (res.ok || res.status === 206) return { alive: true, ok: res.ok, status: res.status, time, error: null, corsBlocked: false };
      return { alive: false, ok: false, status: res.status, time, error: `HTTP ${res.status}`, corsBlocked: false };
    } catch (err2) {
      if (err2.name === 'AbortError') return { alive: false, ok: false, status: null, time: null, error: 'timeout', corsBlocked: false };
      return { alive: false, ok: false, status: null, time: null, error: String(err2.message || err2), corsBlocked: true };
    }
  } finally {
    clearTimeout(id);
  }
}
*/

/* ---------- per-row status helpers ---------- */

/*
function escStatusText(p){
  if(!p) return '';
  if(p.corsBlocked) return `<span class="row-badge row-cors">CORS</span>`;
  if(p.error) return `<span class="row-badge row-off">✕</span>`;
  if(p.alive) return `<span class="row-badge row-ok">● <span class="time">${String(p.time||'')}ms</span></span>`;
  return `<span class="row-badge row-warn">⚠ ${p.status||''}</span>`;
}

function updateRowStatus(r){
  const td = document.querySelector(`[data-status-id="${r.id}"]`);
  if(!td) return;
  const p = r._lastPing;
  if(!p){
    td.innerHTML = '';
    return;
  }
  if(p.pending){
    td.innerHTML = `<span class="spinner" aria-hidden="true"></span><span class="time"> checking</span>`;
    return;
  }
  td.innerHTML = escStatusText(p);
}
*/

/* ---------- improved pingURL (distinguish CORS / mixed / timeout / network) ---------- */
async function pingURL(url, timeout = 5000) {
  // Mixed content: page is HTTPS but URL is HTTP -> blocked by browser
  try {
    if (location.protocol === "https:" && url.trim().toLowerCase().startsWith("http:")) {
      return { alive: false, mixed: true, error: "mixed-content (https page -> http resource)" };
    }
  } catch (e) {}

  const start = performance.now();
  const ac = new AbortController();
  const id = setTimeout(() => ac.abort(), timeout);

  async function tryFetch(opts) {
    return await fetch(
      url,
      Object.assign(
        {
          cache: "no-cache",
          signal: ac.signal,
        },
        opts || {}
      )
    );
  }

  try {
    // 1) Try HEAD (cors)
    try {
      const res = await tryFetch({ method: "HEAD", mode: "cors" });
      const time = Math.round(performance.now() - start);
      if (res.ok) return { alive: true, ok: true, status: res.status, time };
      if (res.status === 405 || res.status === 501) {
        // HEAD not supported - fall through to GET
      } else {
        return { alive: false, ok: false, status: res.status, time, error: `HTTP ${res.status}` };
      }
    } catch (err) {
      if (err.name === "AbortError") return { alive: false, timeout: true, error: "timeout" };
      // Could be CORS or network - fall through to GET
    }

    // 2) Try GET with Range (cors)
    try {
      const res = await tryFetch({ method: "GET", mode: "cors", headers: { Range: "bytes=0-0" } });
      const time = Math.round(performance.now() - start);
      if (res.ok || res.status === 206) return { alive: true, ok: res.ok, status: res.status, time };
      return { alive: false, ok: false, status: res.status, time, error: `HTTP ${res.status}` };
    } catch (err) {
      if (err.name === "AbortError") return { alive: false, timeout: true, error: "timeout" };
      // If fetch threw here, it might be CORS or network. Try no-cors GET as heuristic.
    }

    // 3) Try GET mode:no-cors as a heuristic
    try {
      const res = await tryFetch({ method: "GET", mode: "no-cors" });
      const time = Math.round(performance.now() - start);
      // If this resolves, the browser couldn't give us CORS-accessible response but server likely responded.
      // Response will be opaque and unreadable, but its success indicates the server is reachable -> CORS.
      return { alive: true, corsBlocked: true, time };
    } catch (err) {
      if (err.name === "AbortError") return { alive: false, timeout: true, error: "timeout" };
      // If no-cors also rejects, it's more likely a network/server problem.
      return { alive: false, error: String(err && err.message ? err.message : err) };
    }
  } finally {
    clearTimeout(id);
  }
}

/* ---------- per-row status helpers ---------- */

function escStatusText(p) {
  if (!p) return "";
  if (p.mixed) return `<span class="row-badge row-cors">Mixed</span>`;
  if (p.corsBlocked) return `<span class="row-badge row-cors">CORS</span>`;
  if (p.timeout) return `<span class="row-badge row-warn">T/O</span>`;
  if (p.error && !p.status) return `<span class="row-badge row-off">✕</span>`;
  if (p.alive) return `<span class="row-badge row-ok">● <span class="time">${String(p.time || "")}ms</span></span>`;
  return `<span class="row-badge row-warn">⚠ ${p.status || ""}</span>`;
}

function updateRowStatus(r) {
  const td = document.querySelector(`[data-status-id="${r.id}"]`);
  if (!td) return;
  const p = r._lastPing;
  if (!p) {
    td.innerHTML = "";
    td.title = "";
    return;
  }
  if (p.pending) {
    td.innerHTML = `<span class="spinner" aria-hidden="true"></span><span class="time"> checking</span>`;
    td.title = "Checking...";
    return;
  }
  td.innerHTML = escStatusText(p);
  // set helpful tooltip/title
  const parts = [];
  if (p.mixed) parts.push("Blocked: mixed content (HTTPS page cannot load HTTP resource).");
  if (p.corsBlocked) parts.push("Blocked by CORS (server responded but did not allow cross-origin access).");
  if (p.timeout) parts.push("Request timed out.");
  if (p.status) parts.push(`HTTP ${p.status}${p.time ? " · " + p.time + "ms" : ""}`);
  if (p.error) parts.push(`Error: ${p.error}`);
  if (p.time && p.alive) parts.push(`RTT ${p.time} ms`);
  td.title = parts.join(" ");
}

/* ---------- ping multiple records (concurrent) ---------- */
// Ping an array of records (only checks record.url) with concurrency and timeout.
// Each record gets record._lastPing set to the result; and updateRowStatus is called.
async function pingRecords(recs, { concurrency = 6, timeout = 4000 } = {}) {
  if (!recs || !recs.length) return;
  const queue = recs.slice(); // copy
  const workers = [];

  function nextTask() {
    if (queue.length === 0) return null;
    const r = queue.shift();
    return async () => {
      r._lastPing = { pending: true };
      updateRowStatus(r);

      try {
        const res = await pingURL(r.url, timeout);
        r._lastPing = res;
      } catch (e) {
        r._lastPing = { alive: false, error: String(e && e.message ? e.message : e), corsBlocked: false };
      }
      updateRowStatus(r);
    };
  }

  for (let i = 0; i < Math.min(concurrency, queue.length); i++) {
    const worker = (async function run() {
      while (true) {
        const task = nextTask();
        if (!task) break;
        await task();
      }
    })();
    workers.push(worker);
  }
  await Promise.all(workers);
}

/* ---------- wire up ---------- */
$("#fileInput").addEventListener("change", (e) => {
  loadFiles(e.target.files);
  e.target.value = "";
});
$("#btnDedupe").addEventListener("click", dedupe);
$("#btnGroupSort").addEventListener("click", groupSort);
$("#btnTitleSort").addEventListener("click", titleSort);
$("#btnM3U").addEventListener("click", exportM3U);
$("#btnPLS").addEventListener("click", exportPLS);
$("#btnClear").addEventListener("click", () => {
  records = [];
  clearNotice();
  render();
});
$("#groupFilter").addEventListener("change", render);

// URL load
$("#btnLoadURL").addEventListener("click", loadFromURL);
$("#urlInput").addEventListener("keypress", (e) => {
  if (e.key === "Enter") loadFromURL();
});

/* drag-drop files anywhere */
["dragenter", "dragover"].forEach((ev) =>
  document.addEventListener(ev, (e) => {
    if (e.dataTransfer && [...e.dataTransfer.types].includes("Files")) {
      e.preventDefault();
      document.body.classList.add("dragging");
    }
  })
);
["dragleave", "drop"].forEach((ev) =>
  document.addEventListener(ev, (e) => {
    if (ev === "drop") e.preventDefault();
    if (ev === "dragleave" && e.relatedTarget) return;
    document.body.classList.remove("dragging");
  })
);
document.addEventListener("drop", (e) => {
  if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
    e.preventDefault();
    loadFiles(e.dataTransfer.files);
  }
});

render();
})();
