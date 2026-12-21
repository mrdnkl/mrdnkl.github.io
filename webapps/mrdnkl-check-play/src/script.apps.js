"use strict";
(function(){
// State
let channels = [];
let isChecking = false;
let checkCancelled = false;
let player = null;

// Filters & sort
let activeGroupFilter = "";
let activeNameFilter = "";
let sortMode = null;

// Utilities
function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function safeStringify(obj, depth = 3) {
  const cache = new Set();
  return JSON.stringify(
    obj,
    function (k, v) {
      if (v && typeof v === "object") {
        if (cache.has(v)) return "[Circular]";
        if (this && this !== v && depth <= 0) return "[Object]";
        cache.add(v);
      }
      return v;
    },
    2
  );
}

// M3U parsing
function parseM3U(m3uContent) {
  const parsed = [];
  const lines = m3uContent.split(/\r?\n/).map((l) => l.trim());
  let current = {
    name: "Unknown Channel",
    id: "",
    logo: "",
    group: "General",
  };

  let licenseKey = "";
  let licenseType = "";
  let rawLines = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    if (line.startsWith("#EXTINF:")) {
      rawLines = [line];
      const nameMatch = line.match(/,(.+)$/);
      const idMatch = line.match(/tvg-id="([^"]+)"/);
      const logoMatch = line.match(/tvg-logo="([^"]+)"/);
      const groupMatch = line.match(/group-title="([^"]+)"/);

      current = {
        name: nameMatch ? nameMatch[1] : "Unknown Channel",
        id: idMatch ? idMatch[1] : nameMatch ? nameMatch[1] : "Unknown Channel",
        logo: logoMatch ? logoMatch[1] : "",
        group: groupMatch ? groupMatch[1] : "General",
        status: "pending",
        ping: null,
        licenseKey: "",
        licenseType: "",
        probe: null,
      };
    } else if (line.toUpperCase().includes("LICENSE_TYPE=")) {
      rawLines.push(line);
      licenseType = line.split("=")[1] || "";
    } else if (line.toUpperCase().includes("LICENSE_KEY=")) {
      rawLines.push(line);
      licenseKey = line.split("=")[1] || "";
    } else if (line.startsWith("#")) {
      rawLines.push(line);
    } else if (
      line.startsWith("http://") ||
      line.startsWith("https://") ||
      line.startsWith("rtmp://") ||
      line.startsWith("mms://")
    ) {
      rawLines.push(line);

      current.streamUrl = line;
      current.licenseKey = licenseKey || current.licenseKey || "";
      current.licenseType = licenseType || current.licenseType || "";

      current.rawEntry = rawLines.join("\n");

      parsed.push({ ...current });

      current = {
        name: "Unknown Channel",
        id: "",
        logo: "",
        group: "General",
      };
      licenseKey = "";
      licenseType = "";
      rawLines = [];
    }
  }

  console.log(`Parsed ${parsed.length} channels`);
  return parsed;
}

// Loaders
function loadFromFile(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = function (e) {
    try {
      const text = e.target.result;
      if (!text || !text.trim()) throw new Error("The uploaded file is empty.");
      processLoadedPlaylist(text);
    } catch (err) {
      console.error(err);
      alert("Playlist processing error: " + err.message);
    }
  };
  reader.onerror = function () {
    alert("Failed to read local file.");
  };
  reader.readAsText(file);
}

async function loadFromUrl() {
  const url = document.getElementById("url-input").value.trim();
  if (!url) {
    alert("Please enter a valid playlist URL.");
    return;
  }
  try {
    const res = await fetch(url, { method: "GET", cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    processLoadedPlaylist(text);
  } catch (err) {
    console.error(err);
    alert("Failed to load playlist URL: " + err.message);
  }
}

function processLoadedPlaylist(text) {
  channels = parseM3U(text);
  if (!channels.length) {
    alert("No playable streams found in playlist.");
    return;
  }
  populateGroupSelector();
  // reset filters
  activeGroupFilter = "";
  activeNameFilter = "";
  document.getElementById("name-filter-input").value = "";

  document.querySelector(".infoStats").style.display = "block";
  
  document.querySelector(".progress-container").style.display = "block";
  document.querySelector(".table-container").style.display = "block";
  renderTable();
  updateStats();
  // Auto-start checking
  startChecking();
}

// Filtering & grouping utilities
function populateGroupSelector() {
  const sel = document.getElementById("group-select");
  const groups = [...new Set(channels.map((c) => c.group || "General"))].sort();
  sel.innerHTML =
    `<option value="">All groups</option>` +
    groups.map((g) => `<option value="${escapeHtml(g)}">${escapeHtml(g)}</option>`).join("");
}

function applyGroupFilter(val) {
  activeGroupFilter = val || "";
  renderTable();
  updateStatsVisible();
}

function applyNameFilter() {
  activeNameFilter = document.getElementById("name-filter-input").value.trim().toLowerCase();
  renderTable();
  updateStatsVisible();
}

function clearFilters() {
  activeGroupFilter = "";
  activeNameFilter = "";
  document.getElementById("group-select").value = "";
  document.getElementById("name-filter-input").value = "";
  renderTable();
  updateStatsVisible();
}

function getVisibleChannels() {
  let list = channels.slice();
  if (activeGroupFilter)
    list = list.filter((c) => (c.group || "").toLowerCase() === (activeGroupFilter || "").toLowerCase());
  if (activeNameFilter) list = list.filter((c) => (c.name || "").toLowerCase().includes(activeNameFilter));
  if (sortMode === "name") list.sort((a, b) => (a.name || "").localeCompare(b.name || ""));
  if (sortMode === "group") list.sort((a, b) => (a.group || "").localeCompare(b.group || ""));
  return list;
}

// Render
function renderTable() {
  const tbody = document.getElementById("channels-table-body");
  const visibles = getVisibleChannels();
  if (!visibles.length) {
    tbody.innerHTML = `<tr><td colspan="6" class="text-center text-gray-500 dark:text-gray-400 py-10">No channels found.</td></tr>`;
  } else {
    tbody.innerHTML = visibles
      .map((ch, idx) => {
        const originalIndex = channels.indexOf(ch);
        return `<tr id="row-${originalIndex}" class="hover:bg-gray-100/70 dark:hover:bg-white/5 transition-colors">
          <td class="py-2.5 px-4">${idx + 1}</td>
          <td class="py-2.5 px-4 font-medium">${escapeHtml(ch.name)} ${ch.licenseKey ? "🔐" : ""}</td>
          <td class="py-2.5 px-4 text-gray-500 dark:text-gray-400">${escapeHtml(ch.group)}</td>
          <td class="py-2.5 px-4"><span class="badge ${ch.status || "pending"}" id="badge-${originalIndex}">${(
          ch.status || "pending"
        ).toUpperCase()}</span></td>
          <td class="py-2.5 px-4 text-gray-500 dark:text-gray-400"><span id="ping-${originalIndex}">${
          ch.ping !== null && ch.ping !== undefined
            ? ch.ping + " ms"
            : ch.probe && ch.probe.error
            ? escapeHtml(ch.probe.error)
            : "-"
        }</span></td>
          <td class="py-2.5 px-4 text-right"><button class="px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-white bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 disabled:cursor-not-allowed rounded transition-colors cursor-pointer" onclick="previewChannel(${originalIndex})" ${
          ch.status !== "live" ? "disabled" : ""
        } id="preview-btn-${originalIndex}"> Play </button></td>
        </tr>`;
      })
      .join("");
  }
  updateStatsVisible();
}

function updateStats(checked = 0, live = 0, dead = 0, avgPing = 0) {
  document.getElementById("stat-total").textContent = channels.length;
  document.getElementById("stat-checked").textContent = checked;
  document.getElementById("stat-live").textContent = live;
  document.getElementById("stat-dead").textContent = dead;
  document.getElementById("stat-visible").textContent = getVisibleChannels().length;
  document.getElementById("stat-ping") && (document.getElementById("stat-ping").textContent = avgPing + " ms");
}

function updateStatsVisible() {
  document.getElementById("stat-visible").textContent = getVisibleChannels().length;
}

// Probe function (distinguish CORS/mixed-content/dead)
async function testStreamProbe(url, opts = {}) {
  const timeoutMs = opts.timeoutMs || 4000;
  try {
    const pageIsHttps = location.protocol === "https:";
    const urlLower = (url || "").toLowerCase();
    if (pageIsHttps && urlLower.startsWith("http://")) {
      return {
        result: "mixed-content",
        status: null,
        error: "Mixed content blocked (HTTPS page requesting HTTP resource).",
      };
    }
  } catch (e) {}

  function fetchWithTimeout(resource, fetchOpts = {}, ms = timeoutMs) {
    const controller = new AbortController();
    const id = setTimeout(() => controller.abort(), ms);
    return fetch(resource, Object.assign({}, fetchOpts, { signal: controller.signal })).finally(() => clearTimeout(id));
  }

  try {
    let res;
    try {
      res = await fetchWithTimeout(url, { method: "HEAD", cache: "no-store", mode: "cors" }, timeoutMs);
    } catch (e) {
      res = await fetchWithTimeout(url, { method: "GET", cache: "no-store", mode: "cors" }, timeoutMs);
    }
    if (res && typeof res.ok === "boolean") {
      if (res.ok || (res.status && res.status < 400)) return { result: "live", status: res.status, error: null };
      return { result: "dead", status: res.status, error: `HTTP ${res.status}` };
    }
  } catch (err) {}

  try {
    const noCorsRes = await fetchWithTimeout(
      url,
      { method: "GET", cache: "no-store", mode: "no-cors" },
      Math.max(2000, timeoutMs)
    );
    if (noCorsRes && noCorsRes.type === "opaque")
      return {
        result: "cors-blocked",
        status: null,
        error: "Response opaque (no CORS headers). Server reachable but CORS blocked.",
      };

    return { result: "cors-blocked", status: null, error: "Likely CORS blocked (no-cors fallback resolved)." };
  } catch (errNoCors) {
    if (errNoCors && errNoCors.name === "AbortError")
      return { result: "timeout", status: null, error: "Request timed out" };
    return {
      result: "dead",
      status: null,
      error: `Network error: ${errNoCors && errNoCors.message ? errNoCors.message : String(errNoCors)}`,
    };
  }
}

// Health engine: auto-started after load
async function startChecking() {
  if (isChecking) return;
  isChecking = true;
  checkCancelled = false;
  let checkedCount = 0,
    liveCount = 0,
    deadCount = 0,
    totalPing = 0,
    pingSamples = 0;
  const concurrency = 6;
  let index = 0;

  async function worker() {
    while (index < channels.length && !checkCancelled) {
      const currentIndex = index++;
      const ch = channels[currentIndex];
      ch.status = "checking";
      ch.ping = null;
      ch.probe = null;
      updateRowUI(currentIndex);

      const startTime = performance.now();
      const probe = await testStreamProbe(ch.streamUrl);
      const endTime = performance.now();
      const latency = Math.round(endTime - startTime);

      if (checkCancelled) break;
      checkedCount++;

      ch.probe = probe;

      if (probe.result === "live") {
        ch.status = "live";
        ch.ping = latency;
        liveCount++;
        totalPing += latency;
        pingSamples++;
      } else if (probe.result === "cors-blocked") {
        ch.status = "cors-blocked";
        ch.ping = null;
        liveCount++;
      } else if (probe.result === "mixed-content") {
        ch.status = "mixed-content";
        ch.ping = null;
        liveCount++;
      } else if (probe.result === "timeout") {
        ch.status = "timeout";
        ch.ping = null;
        deadCount++;
      } else {
        ch.status = "dead";
        ch.ping = null;
        deadCount++;
      }

      updateRowUI(currentIndex);
      updateStats(checkedCount, liveCount, deadCount, pingSamples > 0 ? Math.round(totalPing / pingSamples) : 0);

      const progressBar = document.getElementById("progress-bar");
      if (progressBar) progressBar.style.width = `${(checkedCount / channels.length) * 100}%`;
    }
  }

  const workers = [];
  for (let i = 0; i < concurrency; i++) workers.push(worker());
  await Promise.all(workers);

  isChecking = false;
  const exportBtn = document.getElementById("export-btn");
  if (exportBtn) exportBtn.disabled = liveCount === 0;
}

function updateRowUI(idx) {
  const ch = channels[idx];
  const badge = document.getElementById(`badge-${idx}`);
  const pingCell = document.getElementById(`ping-${idx}`);
  const previewBtn = document.getElementById(`preview-btn-${idx}`);

  if (badge) {
    badge.className = `badge ${ch.status}`;
    badge.textContent = ch.status ? ch.status.toUpperCase() : "PENDING";
    badge.title = ch.probe && ch.probe.error ? ch.probe.error : "";
  }
  if (pingCell) {
    pingCell.textContent =
      ch.ping !== null && ch.ping !== undefined ? ch.ping + " ms" : ch.probe && ch.probe.error ? ch.probe.error : "-";
  }
  if (previewBtn) previewBtn.disabled = ch.status !== "live";
}

function stopChecking() {
  checkCancelled = true;
  isChecking = false;
}

// DRM helpers
function hexToUint8Array(hex) {
  hex = hex.replace(/[^0-9a-fA-F]/g, "");
  if (hex.length % 2) hex = "0" + hex;
  const len = hex.length / 2;
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}

function uint8ArrayToBase64Url(u8) {
  const binary = Array.from(u8)
    .map((b) => String.fromCharCode(b))
    .join("");
  const base64 = btoa(binary);
  return base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function hexToBase64Url(hex) {
  try {
    return uint8ArrayToBase64Url(hexToUint8Array(hex));
  } catch (e) {
    return null;
  }
}

function normalizeKid(rawKid) {
  if (!rawKid) return rawKid;
  rawKid = rawKid.trim();
  if (/^[A-Za-z0-9-_]+=*$/.test(rawKid) && rawKid.length % 4 === 0)
    return rawKid.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  if (/^[0-9a-fA-F\-]+$/.test(rawKid)) return hexToBase64Url(rawKid.replace(/-/g, ""));
  if (/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(rawKid))
    return hexToBase64Url(rawKid.replace(/-/g, ""));
  return rawKid;
}

// Preview with OPlayer + DRM handling
async function previewChannel(idx) {
  const channel = channels[idx];
  if (!channel || !channel.streamUrl) return;

  document.getElementById("player-title").textContent = `${channel.name}`;
  document.getElementById("entry-text").textContent = `${channel.rawEntry}`;

  const playerModal = document.getElementById("player-container");
  playerModal.classList.add("active");

  if (player) {
    try {
      await player.destroy();
    } catch (e) {}
    player = null;
  }

  const StreamUrl = channel.streamUrl;
  let format = "mpegts";
  const urlLower = (channel.streamUrl || "").toLowerCase();
  if (urlLower.includes(".mpd") || urlLower.includes("format=dash") || channel.licenseKey) format = "shaka";
  else if (urlLower.includes(".m3u8") || urlLower.includes("playlist.m3u8")) format = "hls";
  else if (urlLower.includes(".ts") || urlLower.includes("type=ts")) format = "mpegts";

  const drmConfig = { servers: {}, clearKeys: {} };
  const licenseKeyRaw = channel.licenseKey ? channel.licenseKey.trim() : "";
  const licenseTypeRaw = channel.licenseType ? channel.licenseType.toLowerCase() : "";

  if (licenseKeyRaw.startsWith("http://") || licenseKeyRaw.startsWith("https://")) {
    if (licenseTypeRaw.includes("playready")) drmConfig.servers["com.microsoft.playready"] = licenseKeyRaw;
    else drmConfig.servers["com.widevine.alpha"] = licenseKeyRaw;
  } else if (licenseKeyRaw.startsWith("{") || licenseKeyRaw.startsWith("[")) {
    try {
      const parsed = JSON.parse(licenseKeyRaw);
      if (parsed.keys && Array.isArray(parsed.keys))
        parsed.keys.forEach((kobj) => {
          const kid = normalizeKid(kobj.kid || kobj.k || "");
          const key = (kobj.k || kobj.key || "").trim();
          if (kid && key) drmConfig.clearKeys[kid] = key.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
        });
    } catch (e) {
      console.warn("DRM JSON parse failed", e);
    }
  } else if (licenseKeyRaw.includes(":")) {
    const parts = licenseKeyRaw.split(":");
    const kidRaw = parts[0].trim();
    const keyRaw = parts.slice(1).join(":").trim();
    const kid = normalizeKid(kidRaw);
    const key = keyRaw;
    if (kid && key) drmConfig.clearKeys[kid] = key.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  try {
    player = OPlayer.make("#player", {
      isLive: true,
      autoplay: true,
      source: { src: StreamUrl, format: format, poster: "" },
    })
      .use([
        OUI({
          pictureInPicture: true,
          theme: {
            primaryColor: "#ef4444",
            progress: { position: "top", mini: true },
            controller: { slideToSeek: "never", display: "always", time: false },
          },
        }),
        window.OShaka({
          config: {
            drm: drmConfig,
            streaming: {
              lowLatencyMode: true,
              bufferingGoal: 15,
              rebufferingGoal: 2,
              bufferBehind: 15,
              ignoreTextStreamFailures: true,
              stallEnabled: true,
            },
            manifest: { dash: { ignoreMinBufferTime: true } },
          },
        }),
        window.OHls({
          config: {
            maxBufferLength: 30,
            maxMaxBufferLength: 60,
            backBufferLength: 0,
            liveSyncDurationCount: 3,
          },
        }),
        window.OMpegts({ config: { isLive: true, autoCleanupSourceBuffer: true } }),
        new OPlugin.AirPlay(),
        new OPlugin.Chromecast(),
      ])
      .create();

    player.on &&
      player.on("error", (evt) => {
        console.error("OPlayer playback error (full):", evt);
        try {
          console.dir(evt);
        } catch (e) {}
        const payload = evt && (evt.payload || evt.detail || {});
        if (
          payload &&
          (payload.code === 6002 ||
            (payload.data &&
              payload.data[0] &&
              typeof payload.data[0] === "string" &&
              payload.data[0].includes("unique origins")))
        ) {
          alert("Playback blocked: DRM (EME) is not allowed on this page's origin. Use http://localhost or https://.");
        }
      });

    setTimeout(() => attachDetailedLogging(player), 200);
  } catch (err) {
    console.error("OPlayer Initialization Error:", err);
    alert("Playback Error: Could not load the media stream.");
  }
}

function attachDetailedLogging(playerRef) {
  try {
    let shakaInstance = null;
    const candidates = ["shaka", "_shaka", "_player", "player", "getShakaPlayer", "getPlayer"];
    for (const key of candidates) {
      try {
        if (!playerRef) break;
        if (typeof playerRef[key] === "function") {
          shakaInstance = playerRef[key]();
          if (shakaInstance) break;
        } else if (playerRef[key]) {
          shakaInstance = playerRef[key];
          break;
        }
      } catch (e) {}
    }
    if (!shakaInstance && typeof playerRef === "object") {
      for (const k of Object.getOwnPropertyNames(playerRef)) {
        try {
          if (playerRef[k] && playerRef[k].getNetworkingEngine) {
            shakaInstance = playerRef[k];
            break;
          }
        } catch (e) {}
      }
    }
    console.log("Detected shaka instance:", shakaInstance ? shakaInstance : "(not found)");
    if (typeof shaka !== "undefined") {
      try {
        shaka.log && shaka.log.setLevel && shaka.log.setLevel(shaka.log.Level.V2);
      } catch (e) {}
    }
    if (shakaInstance && typeof shakaInstance.getNetworkingEngine === "function") {
      const ne = shakaInstance.getNetworkingEngine();
      if (ne && typeof ne.registerRequestFilter === "function") {
        ne.registerRequestFilter((type, request) => {
          try {
            const isLicense = typeof shaka !== "undefined" && type === shaka.net.NetworkingEngine.RequestType.LICENSE;
            if (isLicense) console.log("=== SHAKA LICENSE REQUEST ===", request);
            console.log(`shaka request type ${type} url:`, request.uris || request.uri || (request.uris && request.uris[0]));
          } catch (e) {
            console.warn(e);
          }
        });
      }
      if (ne && typeof ne.registerResponseFilter === "function") {
        ne.registerResponseFilter((type, response) => {
          try {
            const isLicense = typeof shaka !== "undefined" && type === shaka.net.NetworkingEngine.RequestType.LICENSE;
            if (isLicense)
              console.log("=== SHAKA LICENSE RESPONSE ===", {
                status: response.status,
                headers: response.headers,
                bodySnippet: response.data
                  ? typeof response.data === "string"
                    ? response.data.slice(0, 200)
                    : "[binary]"
                  : null,
              });
          } catch (e) {
            console.warn(e);
          }
        });
      }
    }
  } catch (err) {
    console.warn("attachDetailedLogging error:", err);
  }
}

async function closePlayer() {
  if (player) {
    try {
      await player.destroy();
    } catch (e) {}
    player = null;
  }
  document.getElementById("player-container").classList.remove("active");
}

// Export
function exportLivePlaylist() {
  const liveChannels = channels.filter((c) => c.status === "live");
  if (!liveChannels.length) {
    alert("No live channels to export.");
    return;
  }
  let m3u = "#EXTM3U\n# PLAYLIST CHECK BY MURID NAKAL\n\n";
  liveChannels.forEach((ch) => {
    m3u += `#EXTINF:-1 tvg-id="${ch.id}" group-title="${ch.group}" tvg-logo="${ch.logo || ""}",${ch.name}\n`;
    if (ch.licenseType) m3u += `#KODIPROP:inputstream.adaptive.license_type=${ch.licenseType}\n`;
    if (ch.licenseKey) m3u += `#KODIPROP:inputstream.adaptive.license_key=${ch.licenseKey}\n`;
    m3u += `${ch.streamUrl}\n`;
  });
  const blob = new Blob([m3u], { type: "audio/x-mpegurl" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `playlist_live_${new Date().toLocaleDateString("en-GB").replace(/\//g, "-")}.m3u`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// Reset
async function resetChecker() {
  stopChecking();
  if (player) {
    try {
      await player.destroy();
    } catch (e) {}
    player = null;
  }
  channels = [];
  //document.getElementById("url-input").value = "";
  document.getElementById("file-input").value = "";
  document.getElementById("group-select").innerHTML = `<option value="">All groups</option>`;
  document.getElementById("name-filter-input").value = "";
  activeGroupFilter = "";
  activeNameFilter = "";
  document.getElementById("progress-bar").style.width = "0%";
  document.getElementById("channels-table-body").innerHTML =
    `<tr><td colspan="6" class="text-center text-gray-500 dark:text-gray-400 py-10">No playlist loaded yet.</td></tr>`;
  document.getElementById("stat-total").textContent = 0;
  document.getElementById("stat-checked").textContent = 0;
  document.getElementById("stat-live").textContent = 0;
  document.getElementById("stat-dead").textContent = 0;
  document.getElementById("stat-visible").textContent = 0;
  document.getElementById("export-btn").disabled = true;

  document.querySelector(".infoStats").style.display = "none";
  document.querySelector(".progress-container").style.display = "none";
  document.querySelector(".table-container").style.display = "none";
}
  
  Object.assign(window, {
  loadFromFile,
  loadFromUrl,
  applyGroupFilter,
  applyNameFilter,
  clearFilters,
  exportLivePlaylist,
  resetChecker,
  previewChannel,
  closePlayer,
});
})();
