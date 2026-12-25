# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
import importlib.util
import json
from argparse import Namespace
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import MagicMock, patch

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
                biorxiv_profile="Protein Design",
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
                biorxiv_profile="Protein Design",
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

    def test_public_search_refuses_changed_destinations_and_keeps_partial_failures_and_seeds_private(self):
        spec = importlib.util.spec_from_file_location("discovery", Path(__file__).with_name("public-discovery.py"))
        discovery = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(discovery)
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            request = {
                "publicTopic": "orbital models",
                "sources": ["crossref", "openalex", "arxiv", "chemrxiv"],
                "from": "2025-12-01",
                "through": "2026-12-01",
                "limit": 2,
                "maxBytes": 10000,
            }
            (root / "topic").write_text(json.dumps(request))
            seed = {
                "contract": 1,
                "provider": "zotero",
                "connection": "fixture",
                "library": "users/0",
                "complete": True,
                "records": [{"title": "Private orbital seeds", "id": "private-key"}],
            }
            (root / "seed").write_text(json.dumps({**seed, "snapshotId": discovery.fingerprint(seed)}))

            def run(name, *rest):
                discovery.main([str(root / "topic"), "--out", str(root / name), *rest])
                return json.loads((root / name).read_text())

            sent = []
            pages = {}

            def fixture(host, *, timeout):
                conn = MagicMock()
                response = conn.getresponse.return_value.__enter__.return_value
                conn.request.side_effect = lambda method, path, headers: sent.append((host, path, headers))
                response.status = 200
                if timeout != 30:
                    raise RuntimeError("unbounded fixture connection")
                if host in pages and isinstance(pages[host], OSError):
                    response.read.side_effect = pages[host]
                elif host in pages:
                    response.read.return_value = json.dumps(pages[host]).encode()
                elif host == "api.crossref.org":
                    item = {"DOI": "10.1234/a", "title": ["Synthetic"], "published": {"date-parts": [[2026]]}}
                    response.read.return_value = json.dumps(
                        {"status": "ok", "message": {"total-results": 3, "items": [item]}}
                    ).encode()
                elif host == "api.openalex.org":
                    response.status = 429
                    response.getheader.return_value = "30"
                elif host == "export.arxiv.org":
                    response.read.return_value = b'<feed xmlns="http://www.w3.org/2005/Atom" xmlns:o="http://a9.com/-/spec/opensearch/1.1/" xmlns:x="http://arxiv.org/schemas/atom"><o:totalResults>1</o:totalResults><entry><id>https://arxiv.org/abs/2601.12345v2</id><title>Orbital</title><x:doi>10.1234/A</x:doi><published>2026-01-01T00:00:00Z</published></entry></feed>'
                return conn

            with patch.object(
                discovery, "HTTPSConnection", side_effect=RuntimeError("unexpected network")
            ) as transport:
                approval = run("plan")["approval"]
                request["sources"].remove("crossref")
                (root / "topic").write_text(json.dumps(request))
                with self.assertRaises(ValueError):
                    run("changed", "--approve", approval)
                transport.assert_not_called()
            with patch.object(discovery, "HTTPSConnection", side_effect=fixture):
                request["sources"].insert(0, "crossref")
                (root / "topic").write_text(json.dumps(request))
                (root / "bad-seed").write_text(json.dumps({**seed, "snapshotId": "invalid"}))
                with self.assertRaises(ValueError):
                    run("results", "--approve", approval, "--seeds", str(root / "bad-seed"))
                self.assertFalse((root / "results").exists())
                report = run("results", "--approve", approval, "--seeds", str(root / "seed"))
                self.assertEqual(
                    [s["status"] for s in report["source_runs"]], ["partial", "http_error", "complete", "unsupported"]
                )
                self.assertEqual(report["candidates"][0]["source"], "arxiv")
                self.assertEqual(report["candidates"][0]["sameIdentifiers"], [2])
                self.assertEqual(report["candidates"][1]["reportedDateGate"], "quarantine_missing_date")
                self.assertNotIn("private", json.dumps(sent).lower())

                pages["api.openalex.org"] = TimeoutError("synthetic stall")
                stalled = run("stalled", "--approve", approval)
                self.assertEqual(
                    [s["status"] for s in stalled["source_runs"]], ["partial", "failed", "complete", "unsupported"]
                )
                self.assertEqual(stalled["source_runs"][1]["reason"], "socket_timeout")
                self.assertEqual({row["source"] for row in stalled["candidates"]}, {"crossref", "arxiv"})

                self.assertEqual(stalled["source_runs"][1]["dispatch"], "unknown")
                pages["api.openalex.org"] = ConnectionResetError("synthetic connection reset")
                dropped = run("dropped", "--approve", approval)["source_runs"][1]
                self.assertEqual(
                    (dropped["status"], dropped["reason"], dropped["dispatch"]),
                    ("failed", "transport_error", "unknown"),
                )
                del pages["api.openalex.org"]

                items = [{"DOI": doi, "title": ["Synthetic"]} for doi in ("10.1234/a", "10.1234/A")]
                pages["api.crossref.org"] = {"status": "ok", "message": {"total-results": 2, "items": items}}
                pages["api.openalex.org"] = {"meta": {"count": 0}, "results": {}}
                repeat = run("duplicate", "--approve", approval)
                self.assertEqual([s["status"] for s in repeat["source_runs"][:2]], ["partial", "failed"])
                self.assertEqual(repeat["candidates"][0]["sameIdentifiers"], [2, 3])

                pages["api.crossref.org"] = {"status": "ok", "message": {"total-results": 0, "items": ""}}
                pages["api.openalex.org"] = {"meta": {"count": 0, "timed_out": "true"}, "results": []}
                malformed = run("malformed", "--approve", approval)
                self.assertEqual([s["status"] for s in malformed["source_runs"][:2]], ["failed", "failed"])

            with patch.object(discovery, "HTTPSConnection", side_effect=KeyboardInterrupt):
                with self.assertRaises(SystemExit):
                    run("cancelled", "--approve", approval)
                incomplete = json.loads((root / "cancelled").read_text())
                self.assertEqual(
                    [s["status"] for s in incomplete["source_runs"]],
                    ["interrupted", "not_attempted", "not_attempted", "not_attempted"],
                )

    def test_public_search_handles_openalex_200_untitled_records_and_empty_arxiv_doi(self):
        spec = importlib.util.spec_from_file_location("discovery", Path(__file__).with_name("public-discovery.py"))
        discovery = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(discovery)
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            request = {
                "publicTopic": "orbital models",
                "sources": ["crossref", "openalex", "arxiv"],
                "from": "2025-12-01",
                "through": "2026-12-01",
                "limit": 5,
                "maxBytes": 20000,
            }
            (root / "topic").write_text(json.dumps(request))

            def run(name, *rest):
                discovery.main([str(root / "topic"), "--out", str(root / name), *rest])
                return json.loads((root / name).read_text())

            approval = run("plan")["approval"]
            payloads = {}

            def fixture(host, *, timeout):
                conn = MagicMock()
                response = conn.getresponse.return_value.__enter__.return_value
                response.status = 200
                body = payloads[host]
                response.read.return_value = body if isinstance(body, bytes) else json.dumps(body).encode()
                return conn

            with patch.object(discovery, "HTTPSConnection", side_effect=fixture):
                # 1. Clean HTTP 200 across Crossref, OpenAlex (DOI URL + null DOI), and arXiv with empty <x:doi/>.
                payloads["api.crossref.org"] = {
                    "status": "ok",
                    "message": {
                        "total-results": 1,
                        "items": [
                            {
                                "DOI": "10.1234/cr-valid",
                                "title": ["Orbital models for catalysis"],
                                "published": {"date-parts": [[2026, 2, 10]]},
                            }
                        ],
                    },
                }
                payloads["api.openalex.org"] = {
                    "meta": {"count": 2},
                    "results": [
                        {
                            "id": "https://openalex.org/W1001",
                            "doi": "https://doi.org/10.1234/OA-Valid",
                            "title": "Orbital models",
                            "publication_date": "2026-01-15",
                        },
                        {
                            "id": "https://openalex.org/W1002",
                            "doi": None,
                            "title": "Orbital simulations without DOI",
                            "publication_date": None,
                        },
                    ],
                }
                payloads["export.arxiv.org"] = (
                    b'<feed xmlns="http://www.w3.org/2005/Atom" '
                    b'xmlns:o="http://a9.com/-/spec/opensearch/1.1/" '
                    b'xmlns:x="http://arxiv.org/schemas/atom">'
                    b"<o:totalResults>1</o:totalResults>"
                    b"<entry>"
                    b"<id>https://arxiv.org/abs/2601.54321v1</id>"
                    b"<title>Orbital models preprint</title>"
                    b"<x:doi/>"
                    b"<published>2026-01-20T00:00:00Z</published>"
                    b"</entry></feed>"
                )
                clean = run("clean", "--approve", approval)
                self.assertEqual([s["status"] for s in clean["source_runs"]], ["complete", "complete", "complete"])
                self.assertEqual([s["received"] for s in clean["source_runs"]], [1, 2, 1])
                oa_rows = [r for r in clean["candidates"] if r["source"] == "openalex"]
                oa_by_id = {r["source_id"]: r for r in oa_rows}
                self.assertEqual(oa_by_id["https://openalex.org/W1001"]["doi"], "10.1234/oa-valid")
                self.assertEqual(oa_by_id["https://openalex.org/W1001"]["url"], "https://openalex.org/W1001")
                self.assertEqual(oa_by_id["https://openalex.org/W1001"]["reportedDateGate"], "eligible")
                self.assertAlmostEqual(oa_by_id["https://openalex.org/W1001"]["ranking"]["score"], 1.0)
                self.assertIsNone(oa_by_id["https://openalex.org/W1002"]["doi"])
                self.assertEqual(oa_by_id["https://openalex.org/W1002"]["reportedDateGate"], "quarantine_missing_date")
                arxiv_row = next(r for r in clean["candidates"] if r["source"] == "arxiv")
                self.assertIsNone(arxiv_row["doi"])

                # 2. Mixed valid + untitled records in Crossref and OpenAlex preserve valid siblings and mark partial.
                payloads["api.crossref.org"] = {
                    "status": "ok",
                    "message": {
                        "total-results": 4,
                        "items": [
                            {"DOI": "10.1234/cr-empty-list", "title": []},
                            {
                                "DOI": "10.1234/cr-kept?#%20",
                                "type": "journal-article",
                                "author": [{"name": "Research Consortium"}],
                                "abstract": "A synthetic summary.",
                                "title": ["Orbital models benchmark"],
                                "published": {"date-parts": [[2026, 3, 1]]},
                            },
                            {"DOI": "10.1234/cr-missing-key"},
                            {"DOI": "10.1234/cr-blank", "title": ["   "]},
                        ],
                    },
                }
                payloads["api.openalex.org"] = {
                    "meta": {"count": 3},
                    "results": [
                        {
                            "id": "https://openalex.org/W2001",
                            "doi": None,
                            "title": None,
                            "publication_date": "2026-01-10",
                        },
                        {
                            "id": "https://openalex.org/W2002",
                            "doi": "https://doi.org/10.1234/oa-kept",
                            "title": "Orbital models review",
                            "publication_date": "2026-02-05",
                        },
                        {
                            "id": "https://openalex.org/W2003",
                            "doi": None,
                            "title": "   ",
                            "publication_date": "2026-02-06",
                        },
                    ],
                }
                mixed = run("mixed", "--approve", approval)
                cr_run, oa_run, ax_run = mixed["source_runs"]
                self.assertEqual((cr_run["status"], cr_run["received"], cr_run["omitted"]), ("partial", 1, 3))
                self.assertEqual((oa_run["status"], oa_run["received"], oa_run["omitted"]), ("partial", 1, 2))
                self.assertEqual((ax_run["status"], ax_run["received"]), ("complete", 1))
                cr_kept = next(r for r in mixed["candidates"] if r["source"] == "crossref")
                oa_kept = next(r for r in mixed["candidates"] if r["source"] == "openalex")
                self.assertEqual((cr_kept["doi"], cr_kept["sourceRank"]), ("10.1234/cr-kept?#%20", 2))
                self.assertEqual((oa_kept["source_id"], oa_kept["sourceRank"]), ("https://openalex.org/W2002", 2))

                # Carry the surviving observation into review without dropping author or abstract.
                scripts = Path(__file__).resolve().parents[1] / "skills/discovery-intake/scripts"
                (root / "select").write_text(json.dumps({"identifier": cr_kept["doi"]}))
                out = (root / "draft").resolve()
                subprocess.run(["node", scripts / "candidate.mjs", root / "mixed", root / "select", out], check=True)
                action = json.loads(out.read_text())["action"]
                self.assertEqual(action["fields"]["DOI"], cr_kept["doi"])
                self.assertEqual(action["fields"]["creators"][0]["name"], "Research Consortium")
                self.assertEqual(action["fields"]["abstractNote"], "A synthetic summary.")

                # 3. Malformed item field types still fail closed with non-secret reason without dropping sibling sources.
                payloads["api.crossref.org"] = {
                    "status": "ok",
                    "message": {
                        "total-results": 1,
                        "items": [{"DOI": "10.1234/bad-type", "title": "not-a-list"}],
                    },
                }
                payloads["api.openalex.org"] = {
                    "meta": {"count": 1},
                    "results": [
                        {"id": "https://openalex.org/W3001", "doi": None, "title": 123, "publication_date": None}
                    ],
                }
                bad_types = run("bad-types", "--approve", approval)
                self.assertEqual(
                    [(s["status"], s.get("reason")) for s in bad_types["source_runs"]],
                    [("failed", "invalid_response"), ("failed", "invalid_response"), ("complete", None)],
                )
                self.assertEqual([r["source"] for r in bad_types["candidates"]], ["arxiv"])


if __name__ == "__main__":
    unittest.main()
