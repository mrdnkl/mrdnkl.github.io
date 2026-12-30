"use strict";
(function () {

// Initialize WEBTV App
  initApp();
});

// ==========================================
// WEBTV CONFIGURATION & STATE
// ==========================================
const playlists = {
  abcd_123: {
    name: "Sports database",
    url: "https://raw.githubusercontent.com/mrdnkl/mrdnkl.github.io/refs/heads/main/webapps/mrdnkl-webtv/src/live/dbase_https_sports.m3u",
    channels: null
  },
  efgh_123: {
    name: "Sport events database",
    url: "https://raw.githubusercontent.com/sm-monirulislam/Upcoming-and-Live-Sports-Data/refs/heads/main/Sports_data.m3u",
    channels: null
  },
  ijkl_123: {
    name: "Soon",
    url: "",
    channels: null
  },
  mnop_123: {
    name: "Soon",
    url: "",
    channels: null
  }
};

let activePlaylistId = "abcd_123";
let allChannels = [];
let filteredChannels = [];
let activeGroupFilter = "";
let activeNameFilter = "";
let activeSortFilter = "default";
let currentView = "grid";
let player = null;
let playlistLoading = false;

const TAB_ACTIVE_CLASSES = [
  "bg-gradient-to-r", "from-cyan-500", "to-blue-500", "text-white", "border-transparent", "shadow-md"
];
const TAB_INACTIVE_CLASSES = [
  "bg-white/70", "dark:bg-gray-800/70", "text-gray-700", "dark:text-gray-300", "border-gray-400/40", "dark:border-gray-700", "hover:border-cyan-400"
];

const VIEW_ACTIVE_CLASSES = [
  "bg-gradient-to-r", "from-cyan-500", "to-blue-500", "text-white", "border-transparent", "shadow-sm"
];
const VIEW_INACTIVE_CLASSES = [
  "bg-white/70", "dark:bg-gray-800/70", "text-gray-700", "dark:text-gray-300", "border-gray-400/40", "dark:border-gray-700", "hover:border-cyan-400"
];

// ==========================================
// INITIALIZATION
// ==========================================
async function initApp() {
  setupViewButtons();

  const searchInput = document.getElementById("search-input");
  if (searchInput) {
    searchInput.addEventListener("input", handleSearch);
  }

  const closeBtn = document.getElementById("close-button");
  if (closeBtn) {
    closeBtn.addEventListener("click", closePlayer);
  }

  setupPlaylistTabs();
  await loadPlaylist(activePlaylistId);
}

// ==========================================
// M3U PARSING UTILITY
// ==========================================
function parseM3U(m3uContent) {
  const channels = [];
  const lines = m3uContent.split("\n").map((l) => l.trim());
  let currentChannel = {};
  let licenseKey = "";
  let licenseType = "";

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith("#EXTINF:")) {
      const nameMatch = line.match(/,(.+)$/);
      const idMatch = line.match(/tvg-id="([^"]+)"/);
      const logoMatch = line.match(/tvg-logo="([^"]+)"/);
      const groupMatch = line.match(/group-title="([^"]+)"/);

      currentChannel = {
        name: nameMatch ? nameMatch[1] : "Unknown Channel",
        id: idMatch ? idMatch[1] : nameMatch ? nameMatch[1] : "Unknown Channel",
        logo: logoMatch ? logoMatch[1] : "",
        group: groupMatch ? groupMatch[1] : "General"
      };
    } else if (line.startsWith("#KODIPROP:inputstream.adaptive.license_type=")) {
      licenseType = line.split("=")[1] || "";
    } else if (line.startsWith("#KODIPROP:inputstream.adaptive.license_key=")) {
      licenseKey = line.split("=")[1] || "";
    } else if (line.startsWith("http://") || line.startsWith("https://")) {
      currentChannel.streamUrl = line;
      currentChannel.licenseKey = licenseKey;
      currentChannel.licenseType = licenseType;
      channels.push({ ...currentChannel });
      currentChannel = {};
      licenseKey = "";
      licenseType = "";
    }
  }

  return channels;
}

// ==========================================
// PLAYLIST MANAGEMENT & RENDERING
// ==========================================
function updateActivePlaylistTab() {
  document.querySelectorAll(".playlist-tab").forEach((tab) => {
    const isActive = tab.dataset.playlistId === activePlaylistId;
    tab.classList.toggle("active", isActive);
    tab.setAttribute("aria-selected", String(isActive));

    if (isActive) {
      tab.classList.remove(...TAB_INACTIVE_CLASSES);
      tab.classList.add(...TAB_ACTIVE_CLASSES);
    } else {
      tab.classList.remove(...TAB_ACTIVE_CLASSES);
      tab.classList.add(...TAB_INACTIVE_CLASSES);
    }
  });
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

async function loadPlaylist(playlistId) {
  const playlist = playlists[playlistId];

  if (!playlist) {
    showError("Playlist was not found.");
    return;
  }

  activePlaylistId = playlistId;
  updateActivePlaylistTab();

  const searchInput = document.getElementById("search-input");
  const channelList = document.getElementById("channels-grid");

  searchInput.value = "";
  activeGroupFilter = "";
  activeNameFilter = "";
  activeSortFilter = "default";

  if (document.getElementById("group-select")) {
    document.getElementById("group-select").value = "";
  }
  if (document.getElementById("sort-select")) {
    document.getElementById("sort-select").value = "default";
  }

  if (!playlist.channels) {
    channelList.innerHTML = `
      <div class="col-span-full text-center py-20 px-4 text-sm text-gray-600 dark:text-gray-400">
        Loading ${escapeHtml(playlist.name)} playlist...
      </div>
    `;

    try {
      const targetUrl = playlist.url;
      if (!targetUrl) {
        throw new Error("Playlist URL is not configured yet.");
      }

      const response = await fetch(targetUrl, {
        method: "GET",
        cache: "no-store"
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const m3uText = await response.text();
      if (!m3uText.trim()) {
        throw new Error("The playlist response is empty.");
      }

      playlist.channels = parseM3U(m3uText);
      if (playlist.channels.length === 0) {
        throw new Error("No channels were found in this playlist.");
      }
    } catch (error) {
      console.error(`Failed to load ${playlist.name}:`, error);
      channelList.innerHTML = `
        <div class="col-span-full text-center py-20 px-4">
          <h3 class="text-lg font-bold text-gray-900 dark:text-gray-100 mb-2">Playlist loading failed</h3>
          <p class="text-sm text-gray-600 dark:text-gray-400">${escapeHtml(error.message)}</p>
        </div>
      `;
      return;
    }
  }

  allChannels = playlist.channels;
  filteredChannels = [...allChannels];

  populateGroupSelector();
  renderChannels(filteredChannels);
}

function setupPlaylistTabs() {
  document.querySelectorAll(".playlist-tab").forEach((tab) => {
    tab.addEventListener("click", async () => {
      if (playlistLoading) return;
      playlistLoading = true;
      try {
        await loadPlaylist(tab.dataset.playlistId);
      } finally {
        playlistLoading = false;
      }
    });
  });
}

// ==========================================
// DYNAMIC GROUP & NAME FILTERING
// ==========================================
function populateGroupSelector() {
  const sel = document.getElementById("group-select");
  const groups = [...new Set(allChannels.map((c) => c.group || "General"))].sort();

  sel.innerHTML =
    `<option value="">All Groups</option>` +
    groups
      .map((g) => `<option value="${escapeHtml(g)}">${escapeHtml(g)}</option>`)
      .join("");
}

function applyGroupFilter(val) {
  activeGroupFilter = val || "";
  filterChannels();
}

function applySortFilter(val) {
  activeSortFilter = val || "default";
  filterChannels();
}

function applyNameFilter() {
  const searchInput = document.getElementById("search-input");
  activeNameFilter = searchInput ? searchInput.value.trim().toLowerCase() : "";
  filterChannels();
}

function filterChannels() {
  filteredChannels = allChannels.filter((channel) => {
    const name = String(channel.name || "").toLowerCase();
    const group = String(channel.group || "").toLowerCase();

    const matchesGroup =
      !activeGroupFilter || group === activeGroupFilter.toLowerCase();

    const matchesName =
      !activeNameFilter ||
      name.includes(activeNameFilter) ||
      group.includes(activeNameFilter);

    return matchesGroup && matchesName;
  });

  if (activeSortFilter === "name") {
    filteredChannels.sort((a, b) => (a.name || "").localeCompare(b.name || ""));
  } else if (activeSortFilter === "group") {
    filteredChannels.sort((a, b) => (a.group || "").localeCompare(b.group || ""));
  }

  renderChannels(filteredChannels);
}

function handleSearch() {
  applyNameFilter();
}

function renderChannels(channels) {
  const grid = document.getElementById("channels-grid");
  if (channels.length === 0) {
    grid.innerHTML = `<div class="col-span-full text-center py-20 px-4 text-sm text-gray-600 dark:text-gray-400">No channels found.</div>`;
    return;
  }

  const isList = currentView === "list";

  grid.innerHTML = channels
    .map((ch, idx) => {
      const safeName = escapeHtml(ch.name);
      const safeGroup = escapeHtml(ch.group);
      const safeLogo = escapeHtml(ch.logo || "");

      if (isList) {
        return `
          <div
            onclick="playChannel(${idx})"
            tabindex="0"
            role="button"
            class="group relative flex items-center gap-3 sm:gap-4 min-h-[64px] px-3 sm:px-4 py-2.5 rounded-lg bg-white/80 dark:bg-gray-800/70 backdrop-blur-sm border border-gray-400/40 dark:border-gray-700/70 hover:border-cyan-400 dark:hover:border-cyan-400 hover:bg-white dark:hover:bg-gray-800 hover:translate-x-1 transition-all duration-200 cursor-pointer shadow-sm"
          >
            <div class="w-14 h-12 sm:w-16 sm:h-12 shrink-0 rounded-md bg-gray-200/80 dark:bg-gray-900/80 flex items-center justify-center overflow-hidden p-1.5">
              <img
                src="${safeLogo}"
                loading="lazy"
                alt="${safeName}"
                class="w-full h-full object-contain ${safeLogo ? "block" : "hidden"}"
                onerror="this.style.display='none'; this.nextElementSibling.style.display='flex';"
              />
              <i class="fa-solid fa-tv text-xl text-gray-400 dark:text-gray-500 ${safeLogo ? "hidden" : "flex"} items-center justify-center"></i>
            </div>
            <div class="flex-1 min-w-0 text-left text-xs sm:text-sm font-semibold text-cyan-600 dark:text-cyan-400 truncate">
              ${safeName}
            </div>
            <span class="hidden sm:inline-flex shrink-0 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-gray-200 dark:bg-gray-900/90 text-gray-700 dark:text-gray-300 border border-gray-300 dark:border-gray-700">
              ${safeGroup}
            </span>
          </div>
        `;
      }

      return `
        <div
          onclick="playChannel(${idx})"
          tabindex="0"
          role="button"
          class="group relative flex flex-col p-3 sm:p-4 rounded-lg bg-white/80 dark:bg-gray-800/70 backdrop-blur-sm border border-gray-400/40 dark:border-gray-700/70 hover:border-cyan-400 dark:hover:border-cyan-400 hover:bg-white dark:hover:bg-gray-800 hover:-translate-y-1 transition-all duration-200 cursor-pointer shadow-sm"
        >
          <span class="absolute left-2 top-2 z-10 max-w-[calc(100%-16px)] truncate px-2 py-0.5 rounded-full bg-gray-900/80 text-gray-100 border border-white/15 text-[10px] font-medium">
            ${safeGroup}
          </span>
          <div class="w-full h-24 sm:h-28 mb-2.5 rounded-md bg-gray-200/80 dark:bg-gray-900/80 flex items-center justify-center overflow-hidden p-3">
            <img
              src="${safeLogo}"
              loading="lazy"
              alt="${safeName}"
              class="w-4/5 h-4/5 object-contain group-hover:scale-105 transition-transform duration-200 ${safeLogo ? "block" : "hidden"}"
              onerror="this.style.display='none'; this.nextElementSibling.style.display='flex';"
            />
            <i class="fa-solid fa-tv text-3xl text-gray-400 dark:text-gray-500 ${safeLogo ? "hidden" : "flex"} items-center justify-center"></i>
          </div>
          <div class="text-center text-xs sm:text-sm font-semibold text-cyan-600 dark:text-cyan-400 line-clamp-2 leading-snug">
            ${safeName}
          </div>
        </div>
      `;
    })
    .join("");
}

function setChannelView(view) {
  const channelsGrid = document.getElementById("channels-grid");
  const viewButtons = document.querySelectorAll(".view-button");

  if (!channelsGrid) return;

  currentView = view === "list" ? "list" : "grid";
  const isListView = currentView === "list";

  if (isListView) {
    channelsGrid.className = "flex-1 min-h-0 flex flex-col gap-2 overflow-y-auto overflow-x-hidden px-1 pt-1 pb-16 sm:pb-8 channels-scrollbar";
  } else {
    channelsGrid.className = "flex-1 min-h-0 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 content-start gap-2.5 sm:gap-3 overflow-y-auto overflow-x-hidden px-1 pt-1 pb-16 sm:pb-8 channels-scrollbar";
  }

  viewButtons.forEach((button) => {
    const isActive = button.dataset.view === currentView;
    button.classList.toggle("active", isActive);
    button.setAttribute("aria-pressed", String(isActive));

    if (isActive) {
      button.classList.remove(...VIEW_INACTIVE_CLASSES);
      button.classList.add(...VIEW_ACTIVE_CLASSES);
    } else {
      button.classList.remove(...VIEW_ACTIVE_CLASSES);
      button.classList.add(...VIEW_INACTIVE_CLASSES);
    }
  });

  localStorage.setItem("channel-view", currentView);
  if (filteredChannels.length > 0) {
    renderChannels(filteredChannels);
  }
}

function setupViewButtons() {
  const savedView = localStorage.getItem("channel-view") || "grid";
  setChannelView(savedView);

  document.querySelectorAll(".view-button").forEach((button) => {
    button.addEventListener("click", () => {
      setChannelView(button.dataset.view);
    });
  });
}

// ==========================================
// OPLAYER INTEGRATION & PLAYBACK
// ==========================================
async function playChannel(index) {
  const channel = filteredChannels[index];
  if (!channel || !channel.streamUrl) return;

  const playerContainer = document.getElementById("player-container");
  playerContainer.classList.remove("hidden");
  playerContainer.classList.add("flex");

  document.getElementById("player-title").textContent = channel.name;

  const logo = document.getElementById("player-logo");
  const fallbackLogo = "//i.ibb.co.com/1GwGK8BR/tv2.png";

  logo.onerror = () => {
    if (!logo.src.endsWith(fallbackLogo)) {
      logo.src = fallbackLogo;
    }
  };

  logo.src = channel.logo || fallbackLogo;
  logo.style.display = "block";
  logo.hidden = false;

  await destroyPlayer();
  await setupOPlayer(channel);
}

async function setupOPlayer(channel) {
  const finalUrl = channel.streamUrl;

  let format = "mpegts";
  const urlLower = channel.streamUrl.toLowerCase();

  if (
    urlLower.includes(".mpd") ||
    urlLower.includes("format=dash") ||
    channel.licenseKey
  ) {
    format = "shaka";
  } else if (urlLower.includes(".m3u8") || urlLower.includes("playlist.m3u8")) {
    format = "hls";
  } else if (urlLower.includes(".ts") || urlLower.includes("type=ts")) {
    format = "mpegts";
  }

  const drmConfig = {
    servers: {},
    clearKeys: {}
  };

  const licenseKey = channel.licenseKey ? channel.licenseKey.trim() : "";
  const licenseType = channel.licenseType
    ? channel.licenseType.toLowerCase()
    : "";

  if (licenseKey) {
    if (licenseKey.startsWith("http://") || licenseKey.startsWith("https://")) {
      if (licenseType.includes("widevine")) {
        drmConfig.servers["com.widevine.alpha"] = licenseKey;
      } else if (licenseType.includes("playready")) {
        drmConfig.servers["com.microsoft.playready"] = licenseKey;
      } else if (licenseType.includes("clearkey")) {
        drmConfig.servers["org.w3.clearkey"] = licenseKey;
      } else {
        drmConfig.servers["com.widevine.alpha"] = licenseKey;
        drmConfig.servers["com.microsoft.playready"] = licenseKey;
      }
    } else if (licenseKey.startsWith("{")) {
      try {
        const parsedJson = JSON.parse(licenseKey);
        if (parsedJson.keys && Array.isArray(parsedJson.keys)) {
          parsedJson.keys.forEach((keyObj) => {
            if (keyObj.kid && keyObj.k) {
              drmConfig.clearKeys[keyObj.kid] = keyObj.k;
            }
          });
        }
      } catch (err) {
        console.error("Failed to parse ClearKey JSON format:", err);
      }
    } else if (licenseKey.includes(":")) {
      const [keyId, key] = licenseKey.split(":");
      if (keyId && key) {
        drmConfig.clearKeys[keyId.trim()] = key.trim();
      }
    }
  }

  try {
    player = OPlayer.make("#player", {
      isLive: true,
      autoplay: true,
      source: {
        src: finalUrl,
        format: format,
        poster: channel.logo || ""
      }
    })
      .use([
        OUI({
          pictureInPicture: true,
          theme: {
            primaryColor: "#06b6d4",
            progress: { position: "top", mini: true },
            controller: { slideToSeek: "never", display: "always", time: false }
          }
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
              stallEnabled: true
            },
            manifest: {
              dash: {
                ignoreMinBufferTime: true
              }
            }
          }
        }),
        window.OHls({
          config: {
            maxBufferLength: 30,
            maxMaxBufferLength: 60,
            backBufferLength: 0,
            liveSyncDurationCount: 3
          }
        }),
        window.OMpegts({
          config: {
            isLive: true,
            autoplay: true,
            autoCleanupSourceBuffer: true
          }
        }),
        new OPlugin.AirPlay(),
        new OPlugin.Chromecast()
      ])
      .create();

    player.on("canPlay", () => {
      player.play().catch(() => {
        player.muted = true;
        player.play();
      });
    });

    player.on("error", (err) => {
      console.error("OPlayer Playback Error Event:", err);
    });
  } catch (error) {
    console.error("OPlayer Initialization Error:", error);
    alert("Playback Error: Could not load the media stream.");
  }
}

async function destroyPlayer() {
  if (player) {
    try {
      await player.destroy();
    } catch (e) {
      console.warn("Error destroying player:", e);
    }
    player = null;
  }
}

async function closePlayer() {
  await destroyPlayer();
  const playerContainer = document.getElementById("player-container");
  playerContainer.classList.add("hidden");
  playerContainer.classList.remove("flex");
}

function showError(message) {
  document.getElementById("channels-grid").innerHTML = `
    <div class="col-span-full text-center py-20 px-4">
      <h3 class="text-lg font-bold text-gray-900 dark:text-gray-100 mb-2">Error</h3>
      <p class="text-sm text-gray-600 dark:text-gray-400">${escapeHtml(message)}</p>
    </div>
  `;
}
})();
