# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
import importlib.util
import json
from argparse import Namespace
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("feeds", Path(__file__).with_name("discovery-feeds.py"))
feeds = importlib.util.module_from_spec(spec)
spec.loader.exec_module(feeds)


class FeedTests(unittest.TestCase):
    def test_arxiv_initial_date_not_revision(self):
        payload = """<feed xmlns="http://www.w3.org/2005/Atom" xmlns:o="http://a9.com/-/spec/opensearch/1.1/"><o:totalResults>1</o:totalResults><entry><id>http://arxiv.org/abs/2510.12345v2</id><title>A   title</title><published>2025-10-01T00:00:00Z</published><updated>2026-09-01T00:00:00Z</updated><summary>Text</summary></entry></feed>"""
        records, total = feeds.parse_arxiv(payload)
        self.assertEqual(total, 1)
        self.assertEqual(records[0]["first_posted"], "2025-10-01")
        self.assertEqual(records[0]["arxiv_id"], "2510.12345")
        self.assertEqual(records[0]["version"], "2")

    def test_arxiv_error_is_not_empty(self):
        with self.assertRaises(ValueError):
            feeds.parse_arxiv(
                '<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>http://arxiv.org/api/errors</id></entry></feed>'
            )

    def test_biorxiv_versions(self):
        records, total = feeds.parse_biorxiv(
            json.dumps(
                {
                    "messages": [{"status": "ok", "total": 2}],
                    "collection": [
                        {"doi": "10.1101/x", "title": "Title", "date": "2026-01-01", "version": "1", "published": "NA"},
                        {"doi": "10.1101/x", "title": "Title", "date": "2026-05-01", "version": "2"},
                    ],
                }
            ),
            "date-range",
        )
        self.assertEqual(total, 2)
        self.assertEqual(records[0]["first_posted"], "2026-01-01")
        self.assertIsNone(records[1]["first_posted"])
        self.assertIsNone(records[0]["published_doi"])

    def test_biorxiv_doi_endpoint_without_total(self):
        self.assertEqual(
            feeds.parse_biorxiv('{"messages":[{"status":"ok","category":"all"}],"collection":[]}', "doi"), ([], 0)
        )

    def test_biorxiv_error_and_schema_fail(self):
        for payload in (
            '{"messages":[{"status":"error","total":0}],"collection":[]}',
            "{}",
            '{"messages":[{"status":"ok","total":0}]}',
        ):
            with self.assertRaises(ValueError):
                feeds.parse_biorxiv(payload, "date-range")

    def test_collection_preserves_failure_not_zero(self):
        with tempfile.TemporaryDirectory() as directory:
            args = Namespace(
                start="2025-10-03",
                end="2026-10-03",
                biorxiv_start="2026-09-20",
                biorxiv_end="2026-10-03",
                output_dir=str(Path(directory) / "output"),
                sources=["biorxiv"],
                arxiv_query=[],
                biorxiv_profile="Scientific Agents",
                biorxiv_category="bioinformatics",
                max_pages=1,
                max_records=10,
                page_size=10,
                max_response_bytes=10000,
                max_version_checks=1,
                biorxiv_term=["agent"],
            )
            with patch.object(feeds, "fetch", side_effect=OSError("unavailable")):
                result, output = feeds.collect(args)
            self.assertEqual(result["coverage"][0]["status"], "error")
            self.assertIsNone(result["coverage"][0]["total_reported"])
            self.assertFalse(result["coverage"][0]["coverage_complete"])
            self.assertEqual(output.stat().st_mode & 0o777, 0o600)

    def test_collection_budget_is_partial(self):
        with tempfile.TemporaryDirectory() as directory:
            args = Namespace(
                start="2025-10-03",
                end="2026-10-03",
                biorxiv_start="2026-09-20",
                biorxiv_end="2026-10-03",
                output_dir=str(Path(directory) / "output"),
                sources=["biorxiv"],
                arxiv_query=[],
                biorxiv_profile="Scientific Agents",
                biorxiv_category="bioinformatics",
                max_pages=1,
                max_records=10,
                page_size=10,
                max_response_bytes=10000,
                max_version_checks=1,
                biorxiv_term=["agent"],
            )
            response = json.dumps(
                {
                    "messages": [{"status": "ok", "total": 2}],
                    "collection": [{"doi": "10.1101/x", "title": "Agent", "date": "2026-09-22", "version": "1"}],
                }
            )
            with patch.object(feeds, "fetch", return_value=response):
                result, output = feeds.collect(args)
            self.assertEqual(result["coverage"][0]["status"], "budget_limited")
            self.assertFalse(result["coverage"][0]["coverage_complete"])
            self.assertTrue(result["observations"][0]["within_one_year"])


if __name__ == "__main__":
    unittest.main()
