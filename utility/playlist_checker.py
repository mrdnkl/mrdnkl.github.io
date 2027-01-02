"""Merge remote playlists, filter categories, and keep reachable streams."""
import hashlib
import json
import os
import re
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass, replace
from datetime import datetime, timedelta, timezone
from http.client import HTTPException
from html.parser import HTMLParser
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urljoin, urlsplit, urlunsplit
from urllib.request import Request, urlopen


# Add any number of remote M3U, M3U8, or plain-text URL-list sources here.
PLAYLIST_SOURCES = [
 # "https://iptv-org.github.io/iptv/index.m3u",
   "https://iptv-org.github.io/iptv/categories/sports.m3u",
]

CATEGORY_ENABLED = {
    "sports": True,
  # "news": False,
  # "entertainment": False,
  # "movies": False,
  # "music": False,
  # "religious": False,
  # "kids": False,
  # "documentary": False,
  # "education": False,
  # "series": False,
  # "culture": False,
  # "lifestyle": False,
  # "comedy": False,
  # "animation": False,
  # "classic": False,
  # "shop": False,
  # "business": False,
  # "outdoor": False,
  # "travel": False,
  # "cooking": False,
  # "family": False,
  # "auto": False,
  # "public": False,
  # "science": False,
  # "weather": False,
  # "relax": False,
  # "legislative": False,
  # "interactive": False,
  # "undefined": False,
    "general": True,
}

# Match these terms in group-title first, then fall back to the channel name.
CATEGORY_KEYWORDS = {
   "sports": ("sports","sport",) 
  # "sports": ("sports","sport","olahraga","football","deportes","futbol","futebol","fussball","soccer","espn","sky sport","bein sports","premier league","laliga","la liga","copa del rey","bundesliga","eredivise","ligamx","movistar","epl","efl","ucl","uel","fa cup","carabao cup","calcio","serie a","coppa italia","league","ligue","ligue1","champion league","europa league","conmebol","afcon","afc","dazn","tudn","spotv","cazetv","fubo","fubo sports","tsn","tsn sports","tnt sports","fancode","sony ten","starzplay","sportv","supersport","starsport","sportsnet","fifa","uefa","usa network","usa tv","stan sport","nbc sports","cbs sports",),
  # "news": ("news",),
  # "entertainment": ("entertainment",),
  # "movies": ("movies","movie","film",)
}

OUTPUT_DIRECTORY = os.environ.get("PLAYLIST_OUTPUT_DIRECTORY", "webapps/mrdnkl-webtv/src/live")
CHECKPOINT_FILE = os.environ.get("PLAYLIST_CHECKPOINT_FILE")
MAX_SOURCE_BYTES = 16 * 1024 * 1024
CHECKPOINT_SAVE_INTERVAL = max(
    1, int(os.environ.get("PLAYLIST_CHECKPOINT_SAVE_INTERVAL", "10"))
)
CHECKPOINT_MAX_AGE_SECONDS = 7 * 24 * 60 * 60

# Set True for generated all playlist output.
GENERATE_COMBINED_PLAYLIST = False
COMBINED_OUTPUT_FILE = "dbase_combined.m3u"

# Domain hostnames whose streams are excluded from generated playlists.
# Format: ("69.69.69.69","example.com",)
# BLACKLISTED_DOMAINS = ("jmp2.uk","wurl.com","pluto.tv","github.io","githubusercontent.com","rgkkw.live","tvradiozap.eu","tinyurl.com","pages.dev","cinerama.uz",)
BLACKLISTED_DOMAINS = () 
# When non-empty, only these domains and their subdomains are included/checked.
# Leave empty to allow streams from any domain hostname.
# Format: ("69.69.69.69","example.com",)
# ALLOWLISTED_DOMAINS = ("aiv-cdn.net","akamaihd.net","pv-cdn.net","fastly-edge.com","atnicdn.com","starzplayarabia.com","playco.com","brightcove.com","antik.sk","p7s1video.net","zapitv.com","peacocktv.com","telia.lt","helio.lv","cgates.lt","bhtelecom.ba",)
ALLOWLISTED_DOMAINS = ()
REQUEST_TIMEOUT = 25
MAX_WORKERS = min(64, max(1, int(os.environ.get("PLAYLIST_MAX_WORKERS", "24"))))
MAX_ATTEMPTS = 3
RETRY_DELAY_SECONDS = 0.5
MAX_HLS_MANIFEST_BYTES = 1024 * 1024
MAX_EMBED_PAGE_BYTES = 256 * 1024
MAX_EMBED_DEPTH = 2
MAX_EMBED_CANDIDATES = 5
RETRYABLE_HTTP_STATUSES = {408, 429, 500, 502, 503, 504}
HEADERS = {
    "User-Agent": "Mozilla/5.0",
    "Cache-Control": "no-cache",
}

@dataclass(frozen=True)
class PlaylistEntry:
    extinf: str
    directives: tuple
    url: str
    category: str

def _category_for(extinf):
    match = re.search(r'group-title="([^"]*)"', extinf, re.IGNORECASE)
    group = match.group(1).strip().lower() if match else ""
    title = extinf.partition(",")[2].lower()
    for text in (group, title):
        for category, keywords in CATEGORY_KEYWORDS.items():
            if any(
                re.search(rf"(?<!\w){re.escape(keyword)}(?!\w)", text)
                for keyword in keywords
            ):
                return category
    return "general"


def _extract_drm_fallback(drm_str):
    try:
        data = json.loads(drm_str)

        # 1. ClearKey fallback -> always returns (license_type, key)
        if "org.w3.clearkey" in data:
            keyids = data["org.w3.clearkey"].get("keyids", {})
            if isinstance(keyids, dict) and keyids:
                keys = ",".join(f"{kid}:{key}" for kid, key in keyids.items())
                return "org.w3.clearkey", keys

        # 2. Widevine fallback -> returns (license_type, server_url)
        if "com.widevine.alpha" in data:
            wv = data["com.widevine.alpha"]
            server_url = (
                wv.get("license", {}).get("server_url")
                or wv.get("server_url")
            )
            if server_url:
                return "com.widevine.alpha", server_url

    except (json.JSONDecodeError, AttributeError):
        pass

    # Regex fallback for truncated ClearKey JSON -> returns (license_type, key)
    pairs = re.findall(r'"([0-9a-fA-F]{32})"\s*:\s*"([0-9a-fA-F]{32})"', drm_str)
    if pairs:
        return "org.w3.clearkey", ",".join(f"{kid}:{key}" for kid, key in pairs)

    return None, None


def _parse_m3u(text):
    entries = []
    current_extinf = None
    directives = []
    drm_fallback_type = None
    drm_fallback_key = None

    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line:
            continue

        if line.startswith("#EXTINF:"):
            current_extinf = line
            directives = []
            drm_fallback_type = None
            drm_fallback_key = None

        elif line.startswith("#KODIPROP:") and current_extinf:
            directive_name, sep, value = line.partition("=")
            if not sep:
                continue

            clean_value = value.strip()

            if directive_name in (
                "#KODIPROP:inputstream.adaptive.license_type",
                "#KODIPROP:inputstream.adaptive.license_key",
            ):
                if not any(
                    d.startswith(f"{directive_name}=") for d in directives
                ):
                    directives.append(f"{directive_name}={clean_value}")

            elif directive_name == "#KODIPROP:inputstream.adaptive.drm":
                drm_fallback_type, drm_fallback_key = _extract_drm_fallback(clean_value)

        elif not line.startswith("#") and current_extinf:
            has_license_key = any(
                d.startswith("#KODIPROP:inputstream.adaptive.license_key=")
                for d in directives
            )

            # Only inject fallback DRM tags when an actual fallback key/URL was extracted
            if not has_license_key and drm_fallback_key:
                
                if drm_fallback_type and not any(
                    d.startswith("#KODIPROP:inputstream.adaptive.license_type=")
                    for d in directives
                ):
                    directives.append(
                        f"#KODIPROP:inputstream.adaptive.license_type={drm_fallback_type}"
                    )
                
                directives.append(
                    f"#KODIPROP:inputstream.adaptive.license_key={drm_fallback_key}"
                )

            # Enforce license_type -> license_key order even if input M3U was reversed
            directives.sort(
                key=lambda d: (
                    0 if d.startswith("#KODIPROP:inputstream.adaptive.license_type=")
                    else 1 if d.startswith("#KODIPROP:inputstream.adaptive.license_key=")
                    else 2
                )
            )

            entries.append(
                PlaylistEntry(
                    extinf=current_extinf,
                    directives=tuple(directives),
                    url=line,
                    category=_category_for(current_extinf),
                )
            )
            current_extinf = None
            directives = []
            drm_fallback_type = None
            drm_fallback_key = None

    return entries
   
def _parse_text_urls(text):
    entries = []
    for line in text.splitlines():
        url = line.strip()
        if not url or url.startswith("#"):
            continue
        title = os.path.basename(urlsplit(url).path) or url
        extinf = f"#EXTINF:-1,{title}"
        entries.append(
            PlaylistEntry(
                extinf=extinf,
                directives=(),
                url=url,
                category=_category_for(extinf),
            )
        )
    return entries


def parse_playlist(text):
    """Parse M3U content, or treat non-M3U text as one URL per line."""
    if "#EXTINF:" in text:
        return _parse_m3u(text)
    return _parse_text_urls(text)


def _request_url(url):
    parsed = urlsplit(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise ValueError(f"Unsupported URL: {url!r}")

    hostname = parsed.hostname.encode("idna").decode("ascii")
    if ":" in hostname:
        hostname = f"[{hostname}]"

    userinfo = ""
    if parsed.username is not None:
        userinfo = quote(parsed.username, safe="")
        if parsed.password is not None:
            userinfo += f":{quote(parsed.password, safe='')}"
        userinfo += "@"
    port = f":{parsed.port}" if parsed.port is not None else ""
    netloc = f"{userinfo}{hostname}{port}"

    path = quote(parsed.path, safe="/%:@!$&'()*+,;=-._~")
    query = quote(parsed.query, safe="/?@!$&'()*+,;=-._~%")
    fragment = quote(parsed.fragment, safe="/?@!$&'()*+,;=-._~%")
    return urlunsplit((parsed.scheme, netloc, path, query, fragment))


def _fetch_source(source_url):
    request = Request(_request_url(source_url), headers=HEADERS)
    _, _, body, _ = _request_with_retries(request, read_source=True)
    if len(body) > MAX_SOURCE_BYTES:
        raise ValueError(
            f"Playlist source exceeds the {MAX_SOURCE_BYTES}-byte limit: {source_url}"
        )
    text = body.decode("utf-8-sig", errors="replace")
    return parse_playlist(text)


def _request_with_retries(request, *, read_source=False, check_hls=False):
    for attempt in range(MAX_ATTEMPTS):
        try:
            with urlopen(request, timeout=REQUEST_TIMEOUT) as response:
                content_type = response.headers.get("Content-Type", "").lower()
                final_url = response.geturl()
                if not isinstance(final_url, str):
                    final_url = request.full_url
                is_hls = check_hls and (
                    _is_hls_url(final_url) or "mpegurl" in content_type
                )
                if read_source:
                    body = response.read(MAX_SOURCE_BYTES + 1)
                elif is_hls:
                    body = response.read(MAX_HLS_MANIFEST_BYTES)
                elif check_hls:
                    body = response.read(MAX_EMBED_PAGE_BYTES)
                else:
                    body = b""
                return response.status, content_type, body, final_url
        except HTTPError as error:
            if error.code not in RETRYABLE_HTTP_STATUSES or attempt == MAX_ATTEMPTS - 1:
                raise
            error.close()
        except (URLError, TimeoutError, OSError, HTTPException):
            if attempt == MAX_ATTEMPTS - 1:
                raise
        time.sleep(RETRY_DELAY_SECONDS * (attempt + 1))
    raise RuntimeError("Request retry loop ended unexpectedly.")


def _is_hls_url(stream_url):
    return urlsplit(stream_url).path.lower().endswith(".m3u8")


def _is_valid_hls_manifest(content):
    text = content.decode("utf-8-sig", errors="replace")
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    return bool(lines and lines[0] == "#EXTM3U" and any(not line.startswith("#") for line in lines[1:]))


class _EmbedLinkParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.links = []

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        if tag in {"iframe", "frame", "source", "video", "audio", "embed"}:
            link = attributes.get("src") or attributes.get("data")
            if link:
                self.links.append(link.strip())
        elif tag == "a":
            link = attributes.get("href", "").strip()
            if link.lower().split("?", 1)[0].endswith(
                (".m3u8", ".m3u", ".mp4", ".mpd")
            ):
                self.links.append(link)


def _is_html_page(content_type, body):
    if "text/html" in content_type or "application/xhtml+xml" in content_type:
        return True
    prefix = body.lstrip()[:512].lower()
    return prefix.startswith((b"<!doctype html", b"<html", b"<iframe", b"<video"))


def _embed_candidates(page, page_url):
    html = page.decode("utf-8", errors="replace")
    parser = _EmbedLinkParser()
    parser.feed(html)
    candidates = list(parser.links)

    normalized_html = html.replace("\\/", "/")
    candidates.extend(
        re.findall(
            r"""(?:https?:)?//[^"'\\\s<>]+?\.(?:m3u8|mpd|mp4)(?:[?#][^"'\\\s<>]*)?""",
            normalized_html,
            re.IGNORECASE,
        )
    )

    result = []
    seen = set()
    for candidate in candidates:
        absolute_url = urljoin(page_url, candidate)
        try:
            parsed = urlsplit(absolute_url)
        except ValueError:
            continue
        if (
            parsed.scheme not in ("http", "https")
            or not parsed.netloc
            or absolute_url in seen
            or not _is_allowlisted_domain(absolute_url)
        ):
            continue
        seen.add(absolute_url)
        result.append(absolute_url)
        if len(result) >= MAX_EMBED_CANDIDATES:
            break
    return result


def _resolve_media_url(stream_url, depth=0, visited=None):
    if depth > MAX_EMBED_DEPTH:
        return None

    visited = set() if visited is None else visited
    if stream_url in visited:
        return None
    visited.add(stream_url)

    try:
        parsed = urlsplit(stream_url)
    except ValueError:
        return None
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        return None
    if not _is_allowlisted_domain(stream_url):
        return None

    try:
        request = Request(_request_url(stream_url), headers=HEADERS)
        status, content_type, body, final_url = _request_with_retries(
            request, check_hls=True
        )
        if not _is_allowlisted_domain(final_url):
            return None
        if _is_hls_url(final_url) or "mpegurl" in content_type:
            return final_url if _is_valid_hls_manifest(body) else None
        if status >= 400:
            return None
        if _is_html_page(content_type, body):
            for candidate in _embed_candidates(body, final_url):
                media_url = _resolve_media_url(candidate, depth + 1, visited)
                if media_url:
                    return media_url
            return None
        if content_type.startswith(("text/", "application/json", "application/xml")):
            return None
        return final_url
    except HTTPError:
        return None
    except (URLError, TimeoutError, OSError, HTTPException, ValueError):
        return None


def _stream_is_available(stream_url):
    """Return whether a direct stream or an embed-resolved media URL is reachable."""
    return _resolve_media_url(stream_url) is not None


def _is_blacklisted_domain(stream_url):
    try:
        hostname = (urlsplit(stream_url).hostname or "").lower().rstrip(".")
    except ValueError:
        return False
    return any(
        _domain_matches(hostname, domain)
        for domain in BLACKLISTED_DOMAINS
    )


def _domain_matches(hostname, domain):
    domain = domain.lower().strip().strip(".")
    return bool(domain) and (
        hostname == domain or hostname.endswith(f".{domain}")
    )


def _is_allowlisted_domain(stream_url):
    if not ALLOWLISTED_DOMAINS:
        return True
    try:
        hostname = (urlsplit(stream_url).hostname or "").lower().rstrip(".")
    except ValueError:
        return False
    return any(_domain_matches(hostname, domain) for domain in ALLOWLISTED_DOMAINS)


def _is_http_url(stream_url):
    try:
        parsed = urlsplit(stream_url)
    except ValueError:
        return False
    return parsed.scheme in ("http", "https") and bool(parsed.hostname)


def _checkpoint_path():
    return CHECKPOINT_FILE or os.path.join(OUTPUT_DIRECTORY, "checkpoint.json")


def _url_digest(url):
    return hashlib.sha256(url.encode("utf-8")).hexdigest()


def _checkpoint_fingerprint(urls):
    settings = {
        "version": 1,
        "urls": [_url_digest(url) for url in urls],
        "allowlist": sorted(
            domain.lower().strip().strip(".") for domain in ALLOWLISTED_DOMAINS
        ),
        "blacklist": sorted(
            domain.lower().strip().strip(".") for domain in BLACKLISTED_DOMAINS
        ),
        "max_embed_depth": MAX_EMBED_DEPTH,
        "max_embed_candidates": MAX_EMBED_CANDIDATES,
        "max_hls_manifest_bytes": MAX_HLS_MANIFEST_BYTES,
        "max_embed_page_bytes": MAX_EMBED_PAGE_BYTES,
        "request_timeout": REQUEST_TIMEOUT,
        "max_attempts": MAX_ATTEMPTS,
    }
    encoded = json.dumps(settings, sort_keys=True, separators=(",", ":")).encode()
    return hashlib.sha256(encoded).hexdigest()


def _load_checkpoint(fingerprint):
    path = _checkpoint_path()
    try:
        with open(path, encoding="utf-8") as checkpoint_file:
            checkpoint = json.load(checkpoint_file)
    except FileNotFoundError:
        return {}
    except (OSError, json.JSONDecodeError) as error:
        print(f"Warning: could not read checkpoint {path}: {error}; starting fresh.")
        return {}

    if (
        not isinstance(checkpoint, dict)
        or checkpoint.get("version") != 1
        or checkpoint.get("fingerprint") != fingerprint
        or checkpoint.get("complete") is True
        or not isinstance(checkpoint.get("completed"), dict)
    ):
        return {}
    updated_at = checkpoint.get("updated_at")
    if (
        not isinstance(updated_at, (int, float))
        or time.time() - updated_at > CHECKPOINT_MAX_AGE_SECONDS
        or updated_at > time.time() + 300
    ):
        return {}

    return {
        key: value
        for key, value in checkpoint["completed"].items()
        if re.fullmatch(r"[0-9a-f]{64}", key)
        and (value is True or value is False or isinstance(value, str))
    }


def _save_checkpoint(fingerprint, completed, *, complete=False):
    path = _checkpoint_path()
    directory = os.path.dirname(path) or "."
    os.makedirs(directory, exist_ok=True)
    temporary_path = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            dir=directory,
            prefix=".checkpoint-",
            suffix=".tmp",
            delete=False,
        ) as checkpoint_file:
            temporary_path = checkpoint_file.name
            json.dump(
                {
                    "version": 1,
                    "fingerprint": fingerprint,
                    "complete": complete,
                    "updated_at": time.time(),
                    "completed": completed,
                },
                checkpoint_file,
                separators=(",", ":"),
            )
            checkpoint_file.write("\n")
        os.replace(temporary_path, path)
    finally:
        if temporary_path and os.path.exists(temporary_path):
            os.remove(temporary_path)


def _decode_checkpoint_result(value, original_url):
    if value is True:
        return original_url
    if value is False:
        return None
    return value


def _encode_checkpoint_result(resolved_url, original_url):
    if resolved_url is None:
        return False
    return True if resolved_url == original_url else resolved_url


def _render_playlist(entries, checked_at):
    lines = [
        "#EXTM3U",
        f"# Checked By: Murid Nakal", 
        f"# Time Checked: {checked_at} (ID Time)",
        f"# Streams Count: {len(entries)}",
        "",
    ]
    for entry in entries:
        lines.append(entry.extinf)
        lines.extend(entry.directives)
        lines.append(entry.url)
        lines.append("")
    return "\n".join(lines).rstrip() + "\n"

def _is_https_entry(entry):
    return urlsplit(entry.url).scheme.lower() == "https"

def _write_outputs(entries):
    id_now = datetime.now(timezone(timedelta(hours=7)))
    id_time = id_now.strftime("%Y-%m-%d %H:%M:%S")
    output_contents = {}
    for category, enabled in CATEGORY_ENABLED.items():
        if not enabled:
            continue
        category_entries = [
            entry for entry in entries if entry.category == category
        ]
        output_file = os.path.join(OUTPUT_DIRECTORY, f"dbase_{category}.m3u")
        output_contents[output_file] = _render_playlist(category_entries, id_time)
        https_entries = [
            entry for entry in category_entries if _is_https_entry(entry)
        ]
        https_output_file = os.path.join(
            OUTPUT_DIRECTORY, f"dbase_https_{category}.m3u"
        )
        output_contents[https_output_file] = _render_playlist(https_entries, id_time)

    if GENERATE_COMBINED_PLAYLIST:
        combined_file = os.path.join(OUTPUT_DIRECTORY, COMBINED_OUTPUT_FILE)
        output_contents[combined_file] = _render_playlist(entries, id_time)

    os.makedirs(OUTPUT_DIRECTORY, exist_ok=True)
    temporary_files = {}
    try:
        for output_file, content in output_contents.items():
            with tempfile.NamedTemporaryFile(
                mode="w",
                encoding="utf-8",
                dir=OUTPUT_DIRECTORY,
                prefix=".live-playlist-",
                suffix=".tmp",
                delete=False,
            ) as output:
                temporary_files[output_file] = output.name
                output.write(content)

        for output_file, temporary_file in temporary_files.items():
            os.replace(temporary_file, output_file)

        obsolete_files = [
            output_file
            for category, enabled in CATEGORY_ENABLED.items()
            if not enabled
            for output_file in (
                os.path.join(OUTPUT_DIRECTORY, f"dbase_{category}.m3u"),
                os.path.join(OUTPUT_DIRECTORY, f"dbase_https_{category}.m3u"),
            )
        ]
        if not GENERATE_COMBINED_PLAYLIST:
            obsolete_files.append(os.path.join(OUTPUT_DIRECTORY, COMBINED_OUTPUT_FILE))
        for obsolete_file in obsolete_files:
            if os.path.exists(obsolete_file):
                os.remove(obsolete_file)
    finally:
        for temporary_file in temporary_files.values():
            if os.path.exists(temporary_file):
                os.remove(temporary_file)

    for category, enabled in CATEGORY_ENABLED.items():
        if not enabled:
            continue
        output_file = os.path.join(OUTPUT_DIRECTORY, f"dbase_{category}.m3u")
        count = sum(entry.category == category for entry in entries)
        print(f"Wrote {count} streams to {output_file}")
        https_output_file = os.path.join(
            OUTPUT_DIRECTORY, f"dbase_https_{category}.m3u"
        )
        https_count = sum(
            entry.category == category and _is_https_entry(entry)
            for entry in entries
        )
        print(f"Wrote {https_count} HTTPS streams to {https_output_file}")
    if GENERATE_COMBINED_PLAYLIST:
        print(f"Wrote {len(entries)} streams to {combined_file}")
        
def check_playlists():
    candidates = []
    failed_sources = []
    source_results = {}
    with ThreadPoolExecutor(
        max_workers=min(MAX_WORKERS, max(1, len(PLAYLIST_SOURCES)))
    ) as executor:
        futures = {
            executor.submit(_fetch_source, source_url): source_url
            for source_url in PLAYLIST_SOURCES
        }
        for future in as_completed(futures):
            source_url = futures[future]
            try:
                source_results[source_url] = future.result()
            except (HTTPError, URLError, TimeoutError, OSError, ValueError) as error:
                print(f"Warning: could not read {source_url}: {error}")
                failed_sources.append(source_url)

    if failed_sources:
        print("Playlist outputs were left unchanged because one or more sources failed.")
        return 1

    for source_url in PLAYLIST_SOURCES:
        source_entries = source_results[source_url]
        candidates.extend(
            entry
            for entry in source_entries
            if CATEGORY_ENABLED.get(entry.category, False)
        )
        print(f"Read {len(source_entries)} entries from {source_url}")

    blacklisted_candidates = [
        entry for entry in candidates if _is_blacklisted_domain(entry.url)
    ]
    if blacklisted_candidates:
        print(
            f"Excluded {len(blacklisted_candidates)} streams matching "
            "BLACKLISTED_DOMAINS."
        )
    candidates = [
        entry for entry in candidates if not _is_blacklisted_domain(entry.url)
    ]

    if ALLOWLISTED_DOMAINS:
        allowed_candidates = [
            entry
            for entry in candidates
            if _is_allowlisted_domain(entry.url)
        ]
        excluded_count = len(candidates) - len(allowed_candidates)
        if excluded_count:
            print(f"Excluded {excluded_count} streams outside ALLOWLISTED_DOMAINS.")
        candidates = allowed_candidates

    unique_urls = list(dict.fromkeys(entry.url for entry in candidates))
    fingerprint = _checkpoint_fingerprint(unique_urls)
    completed = _load_checkpoint(fingerprint)
    resolved_urls = {}
    pending_urls = []
    for stream_url in unique_urls:
        digest = _url_digest(stream_url)
        cached_result = completed.get(digest)
        if digest in completed and (
            cached_result is True
            or cached_result is False
            or (
                isinstance(cached_result, str)
                and _is_http_url(cached_result)
                and _is_allowlisted_domain(cached_result)
            )
        ):
            resolved_urls[stream_url] = _decode_checkpoint_result(
                cached_result, stream_url
            )
        else:
            pending_urls.append(stream_url)

    if completed:
        print(f"Resuming {len(resolved_urls)} saved stream checks.")

    if pending_urls:
        with ThreadPoolExecutor(
            max_workers=min(MAX_WORKERS, len(pending_urls))
        ) as executor:
            futures = {
                executor.submit(_resolve_media_url, stream_url): stream_url
                for stream_url in pending_urls
            }
            results_since_save = 0
            try:
                for future in as_completed(futures):
                    stream_url = futures[future]
                    resolved_url = future.result()
                    resolved_urls[stream_url] = resolved_url
                    completed[_url_digest(stream_url)] = _encode_checkpoint_result(
                        resolved_url, stream_url
                    )
                    results_since_save += 1
                    if results_since_save >= CHECKPOINT_SAVE_INTERVAL:
                        _save_checkpoint(fingerprint, completed)
                        results_since_save = 0
                if results_since_save:
                    _save_checkpoint(fingerprint, completed)
            except BaseException:
                _save_checkpoint(fingerprint, completed)
                raise

    available = []
    seen_output_urls = set()
    for entry in candidates:
        if resolved_url := resolved_urls[entry.url]:
            if _is_blacklisted_domain(resolved_url):
                print(
                    "Resolved URL matches BLACKLISTED_DOMAINS; skipped: "
                    f"{resolved_url}"
                )
                continue
            if resolved_url in seen_output_urls:
                continue
            seen_output_urls.add(resolved_url)
            available.append(replace(entry, url=resolved_url))
    for stream_url in unique_urls:
        if not resolved_urls[stream_url]:
            print(f"No reachable media found; skipped: {stream_url}")

    if not available:
        print("No enabled, reachable streams found; writing empty playlists to clear stale entries.")

    _write_outputs(available)
    if pending_urls or completed:
        _save_checkpoint(fingerprint, completed, complete=True)
        try:
            os.remove(_checkpoint_path())
        except FileNotFoundError:
            pass
    return len(available)


if __name__ == "__main__":
    check_playlists()
