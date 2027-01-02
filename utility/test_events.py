import os
import tempfile
import unittest
from unittest.mock import Mock, patch

import events


class EventPlaylistTests(unittest.TestCase):
    def test_fetch_entries_merges_sources_and_deduplicates_urls(self):
        first = Mock(
            text=(
                "#EXTM3U\n"
                '#EXTINF:-1 group-title="Sports",One\n'
                "https://one.example/live.m3u8\n"
            )
        )
        second = Mock(
            text=(
                "#EXTM3U\n"
                '#EXTINF:-1 group-title="Sports",One duplicate\n'
                "https://one.example/live.m3u8\n"
                '#EXTINF:-1 group-title="Sports",Two\n'
                "http://two.example/live.m3u8\n"
            )
        )
        with (
            patch.object(events, "M3U_SOURCE_URLS", ("first", "second")),
            patch.object(events.requests, "get", side_effect=(first, second)),
        ):
            entries = events.fetch_entries()

        self.assertEqual(
            [entry[2] for entry in entries],
            ["https://one.example/live.m3u8", "http://two.example/live.m3u8"],
        )

    def test_https_playlist_excludes_non_https_streams(self):
        entries = [
            ('#EXTINF:-1,Secure', (), "https://secure.example/live.m3u8"),
            ('#EXTINF:-1,Insecure', (), "http://insecure.example/live.m3u8"),
            ('#EXTINF:-1,Relative', (), "/relative/live.m3u8"),
        ]

        playlist = events.build_playlist(entries, "2027-01-01 12:00:00", https_only=True)

        self.assertIn("# Streams Count: 1", playlist)
        self.assertIn("https://secure.example/live.m3u8", playlist)
        self.assertNotIn("http://insecure.example/live.m3u8", playlist)
        self.assertNotIn("/relative/live.m3u8", playlist)

    def test_domain_filters_match_subdomains_and_blacklist_wins(self):
        entries = [
            ('#EXTINF:-1,Allowed', (), "https://streams.example.com/live.m3u8"),
            ('#EXTINF:-1,Blocked subdomain', (), "https://ads.example.com/live.m3u8"),
            ('#EXTINF:-1,Blocked exact host', (), "https://blocked.test/live.m3u8"),
            ('#EXTINF:-1,Lookalike host', (), "https://notexample.com/live.m3u8"),
        ]
        with (
            patch.object(events, "BLACKLISTED_DOMAIN", ("ads.example.com", "blocked.test")),
            patch.object(events, "WHITELISTED_DOMAIN", ("example.com",)),
        ):
            filtered = events.filter_entries(entries)

        self.assertEqual(
            [entry[2] for entry in filtered],
            ["https://streams.example.com/live.m3u8"],
        )

    def test_empty_whitelist_allows_hosts_except_blacklisted_domains(self):
        entries = [
            ('#EXTINF:-1,Allowed', (), "https://anywhere.test/live.m3u8"),
            ('#EXTINF:-1,Blocked', (), "https://sub.blocked.test/live.m3u8"),
            ('#EXTINF:-1,No host', (), "/relative/live.m3u8"),
        ]
        with (
            patch.object(events, "BLACKLISTED_DOMAIN", ("blocked.test",)),
            patch.object(events, "WHITELISTED_DOMAIN", ()),
        ):
            filtered = events.filter_entries(entries)

        self.assertEqual(
            [entry[2] for entry in filtered],
            ["https://anywhere.test/live.m3u8", "/relative/live.m3u8"],
        )

    def test_update_writes_both_outputs_and_creates_parent_directories(self):
        entries = [
            ('#EXTINF:-1,Secure', (), "https://secure.example/live.m3u8"),
            ('#EXTINF:-1,Insecure', (), "http://insecure.example/live.m3u8"),
        ]
        with tempfile.TemporaryDirectory() as output_dir:
            full_path = os.path.join(output_dir, "nested", "dbase_events.m3u")
            https_path = os.path.join(output_dir, "nested", "dbase_https_events.m3u")
            archive_path = os.path.join(
                output_dir, "nested", "dbase_https_events_archive.m3u"
            )
            with (
                patch.object(events, "M3U_OUTPUT_FILE", full_path),
                patch.object(events, "M3U_HTTPS_OUTPUT_FILE", https_path),
                patch.object(events, "M3U_HTTPS_ARCHIVE_FILE", archive_path),
                patch.object(events, "BLACKLISTED_DOMAIN", ()),
                patch.object(events, "WHITELISTED_DOMAIN", ()),
                patch.object(events, "fetch_entries", return_value=entries),
            ):
                events.update_events()
                events.update_events()

            with open(full_path, encoding="utf-8") as playlist_file:
                full_playlist = playlist_file.read()
            with open(https_path, encoding="utf-8") as playlist_file:
                https_playlist = playlist_file.read()
            with open(archive_path, encoding="utf-8") as archive_file:
                archive = archive_file.read()

        self.assertIn("# Streams Count: 2", full_playlist)
        self.assertIn("# Streams Count: 1", https_playlist)
        self.assertNotIn("http://insecure.example/live.m3u8", https_playlist)
        self.assertEqual(archive.count("# ARCHIVE SNAPSHOT START:"), 2)
        self.assertEqual(archive.count("https://secure.example/live.m3u8"), 2)
        self.assertNotIn("http://insecure.example/live.m3u8", archive)

    def test_failed_sources_raise_instead_of_overwriting_outputs(self):
        with (
            patch.object(events, "M3U_SOURCE_URLS", ("first", "second")),
            patch.object(
                events.requests,
                "get",
                side_effect=events.requests.RequestException("offline"),
            ),
        ):
            with self.assertRaises(RuntimeError):
                events.fetch_entries()


if __name__ == "__main__":
    unittest.main()
