from datetime import datetime, timedelta, timezone
import os
import tempfile
from urllib.parse import urlsplit

import requests

M3U_SOURCE_URLS = (
    "https://raw.githubusercontent.com/sm-monirulislam/Upcoming-and-Live-Sports-Data/refs/heads/main/Sports_data.m3u",
  # "https://iptv-org.github.io/iptv/categories/sports.m3u",
)
M3U_OUTPUT_FILE = "webapps/mrdnkl-webtv/src/live2/dbase_events.m3u"
M3U_HTTPS_OUTPUT_FILE = "webapps/mrdnkl-webtv/src/live2/dbase_https_events.m3u"
M3U_HTTPS_ARCHIVE_FILE = "webapps/mrdnkl-webtv/src/live2/dbase_https_events_archive.m3u"
REQUEST_TIMEOUT = 25

# Entries matching these hostnames (or their subdomains) are always excluded.
BLACKLISTED_DOMAIN = ()
# When non-empty, only these hostnames (or their subdomains) are included.
WHITELISTED_DOMAIN = ("aiv-cdn.net","akamaihd.net","pv-cdn.net","fastly-edge.com","atnicdn.com","starzplayarabia.com","playco.com","brightcove.com","antik.sk","p7s1video.net","zapitv.com","peacocktv.com","telia.lt","helio.lv","cgates.lt","bhtelecom.ba",)

HEADERS = {
    "User-Agent": "Mozilla/5.0",
    "Cache-Control": "no-cache",
}

PlaylistEntry = tuple[str, tuple[str, ...], str]


def parse_m3u(text: str) -> list[PlaylistEntry]:
    entries = []
    current_extinf = None
    extra_props = []

    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        if line.startswith("#EXTINF:"):
            current_extinf = line
            extra_props = []
        elif line.startswith("#KODIPROP:") or line.startswith("#EXTVLCOPT:"):
            extra_props.append(line)
        elif not line.startswith("#") and current_extinf:
            entries.append((current_extinf, tuple(extra_props), line))
            current_extinf = None
            extra_props = []

    return entries


def fetch_entries() -> list[PlaylistEntry]:
    entries = []
    seen_urls = set()
    successful_sources = 0

    for source_url in M3U_SOURCE_URLS:
        try:
            response = requests.get(
                source_url,
                headers=HEADERS,
                timeout=REQUEST_TIMEOUT,
            )
            response.raise_for_status()
        except requests.RequestException as error:
            print(f"Warning: failed to fetch {source_url}: {error}")
            continue

        successful_sources += 1
        for entry in parse_m3u(response.text):
            if entry[2] not in seen_urls:
                entries.append(entry)
                seen_urls.add(entry[2])

    if successful_sources == 0:
        raise RuntimeError("Failed to fetch every sports playlist source.")

    return entries


def _matches_domain(host: str, domains: tuple[str, ...]) -> bool:
    host = host.lower().rstrip(".")
    for domain in domains:
        domain = domain.strip().lower().strip(".")
        if domain and (host == domain or host.endswith("." + domain)):
            return True
    return False


def filter_entries(entries: list[PlaylistEntry]) -> list[PlaylistEntry]:
    filtered_entries = []
    for entry in entries:
        try:
            host = urlsplit(entry[2]).hostname or ""
        except ValueError:
            host = ""

        if _matches_domain(host, BLACKLISTED_DOMAIN):
            continue
        if WHITELISTED_DOMAIN and not _matches_domain(host, WHITELISTED_DOMAIN):
            continue
        filtered_entries.append(entry)

    return filtered_entries


def build_playlist(
    entries: list[PlaylistEntry],
    id_time: str,
    https_only: bool = False,
) -> str:
    if https_only:
        entries = [
            entry for entry in entries
            if urlsplit(entry[2]).scheme.lower() == "https"
        ]

    out_lines = [
        "#EXTM3U",
        "# ==========================================",
        "# Developed by: Murid Nakal",
        f"# Last Updated: {id_time} (ID Time)",
        f"# Streams Count: {len(entries)}",
        "# ==========================================",
        "",
    ]

    for extinf, props, url in entries:
        out_lines.append(extinf)
        out_lines.extend(props)
        out_lines.append(url)
        out_lines.append("")

    return "\n".join(out_lines).strip() + "\n"


def write_playlist(path: str, content: str) -> None:
    directory = os.path.dirname(path) or "."
    os.makedirs(directory, exist_ok=True)
    temporary_path = None

    try:
        with tempfile.NamedTemporaryFile(
            "w",
            encoding="utf-8",
            dir=directory,
            delete=False,
        ) as playlist_file:
            temporary_path = playlist_file.name
            playlist_file.write(content)
        os.replace(temporary_path, path)
    except OSError:
        if temporary_path and os.path.exists(temporary_path):
            os.unlink(temporary_path)
        raise


def append_archive_snapshot(path: str, content: str, id_time: str) -> None:
    directory = os.path.dirname(path) or "."
    os.makedirs(directory, exist_ok=True)
    snapshot = content.removeprefix("#EXTM3U\n")

    with open(path, "a", encoding="utf-8") as archive_file:
        if archive_file.tell() == 0:
            archive_file.write("#EXTM3U\n# HTTPS events playlist snapshots\n\n")
        archive_file.write(f"# ARCHIVE SNAPSHOT START: {id_time} (ID Time)\n")
        archive_file.write(snapshot)
        archive_file.write(f"# ARCHIVE SNAPSHOT END: {id_time} (ID Time)\n\n")


def update_events():
    id_now = datetime.now(timezone(timedelta(hours=7)))
    id_time = id_now.strftime("%Y-%m-%d %H:%M:%S")

    fetched_entries = fetch_entries()
    entries = filter_entries(fetched_entries)
    if fetched_entries:
        write_playlist(M3U_OUTPUT_FILE, build_playlist(entries, id_time))
        print(f"Updated {M3U_OUTPUT_FILE} with {len(entries)} streams at {id_time}")
    else:
        print(f"No sports stream entries found at {id_time}; keeping existing full playlist.")

    https_count = sum(
        urlsplit(entry[2]).scheme.lower() == "https"
        for entry in entries
    )
    https_playlist = build_playlist(entries, id_time, https_only=True)
    write_playlist(M3U_HTTPS_OUTPUT_FILE, https_playlist)
    append_archive_snapshot(M3U_HTTPS_ARCHIVE_FILE, https_playlist, id_time)
    print(
        f"Updated {M3U_HTTPS_OUTPUT_FILE} with "
        f"{https_count} HTTPS streams at {id_time}"
    )
    print(f"Archived {https_count} HTTPS streams to {M3U_HTTPS_ARCHIVE_FILE}")


if __name__ == "__main__":
    update_events()
