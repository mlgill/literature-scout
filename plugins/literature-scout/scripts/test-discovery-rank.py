#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""Synthetic tests only: never treated as discovery evidence."""

from datetime import date
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("ranker", Path(__file__).with_name("discovery-rank.py"))
ranker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ranker)


def candidate(title="Autonomous chemistry agents evaluate hypotheses", **changes):
    observation = {
        "title": title,
        "abstract": "Scientific agents for autonomous research and enzyme kinetics.",
        "doi": None,
        "arxiv_id": None,
        "date": "2026-01-03",
        "date_kind": "first_posted",
        "source": "test",
        "url": None,
    }
    observation.update(changes)
    return observation


class RankingTests(unittest.TestCase):
    def run_rank(self, candidates, extra_papers=(), runs=()):
        library = {
            "complete": True,
            "observationTime": "2026-10-03T00:00:00Z",
            "papers": [
                {
                    "id": "seed",
                    "title": "Scientific agents for autonomous research",
                    "list_ids": ["list"],
                    "ext_ids": {},
                }
            ]
            + list(extra_papers),
        }
        with patch.object(ranker, "validate_window") as validate:
            result = ranker.rank(
                library,
                [{"source_runs": list(runs), "candidates": candidates}],
                [("Agents", "list")],
                date(2024, 10, 3),
                date(2026, 10, 3),
                15,
            )
            validate.assert_called_once_with(date(2024, 10, 3), date(2026, 10, 3))
            return result

    def test_old_missing_updated_dates(self):
        result = self.run_rank(
            [
                candidate("Old agents", date="2024-01-01"),
                candidate("Missing agents", date=None),
                candidate("Updated agents", date_kind="updated"),
            ]
        )
        self.assertEqual(result["shortlist"], [])
        self.assertEqual(
            set(result["counts"]), {"outside_window_old", "quarantine_missing_date", "quarantine_date_kind"}
        )

    def test_arxiv_doi_and_revision_identity(self):
        paper = {
            "id": "known",
            "title": "A different registered title",
            "list_ids": [],
            "ext_ids": {"arxiv": "2601.12345v1"},
        }
        result = self.run_rank([candidate(doi="https://doi.org/10.48550/arXiv.2601.12345")], [paper])
        self.assertEqual(result["counts"], {"already_in_library": 1})

    def test_normalized_title_duplicates(self):
        paper = {
            "id": "known",
            "title": "AUTONOMOUS chemistry agents: evaluate hypotheses!",
            "list_ids": [],
            "ext_ids": {},
        }
        result = self.run_rank([candidate()], [paper])
        self.assertEqual(result["counts"], {"already_in_library": 1})

    def test_distinct_version_dois_not_merged(self):
        result = self.run_rank([candidate(doi="10.1000/old"), candidate(doi="10.1000/new")])
        self.assertEqual(result["candidate_count"], 2)
        self.assertTrue(all(c["related_candidates"] for c in result["scored"]))

    def test_same_doi_provenance_and_earliest_date(self):
        result = self.run_rank(
            [
                candidate(doi="10.1000/x", source="arxiv", date="2024-01-01"),
                candidate(doi="10.1000/x", source="dimensions"),
            ]
        )
        self.assertEqual(result["candidate_count"], 1)
        self.assertEqual(len(result["scored"][0]["observations"]), 2)
        self.assertEqual(result["counts"], {"outside_window_old": 1})

    def test_fuzzy_library_version_needs_review(self):
        paper = {
            "id": "known",
            "title": "Autonomous chemistry agents evaluate scientific hypotheses",
            "list_ids": [],
            "ext_ids": {"doi": "10.1000/old"},
        }
        result = self.run_rank([candidate(doi="10.1000/new")], [paper])
        self.assertEqual(result["counts"], {"review_related_library_version": 1})
        self.assertEqual(result["shortlist"], [])

    def test_source_failure_preserved(self):
        failure = {"source": "arxiv", "status": "failed", "detail": "HTTP 503"}
        result = self.run_rank([], runs=[failure, {"source": "biorxiv", "status": "complete"}])
        self.assertEqual(result["source_failures"], [failure])

    def test_published_version_library_link(self):
        paper = {
            "id": "published",
            "title": "Renamed published research",
            "list_ids": [],
            "ext_ids": {"doi": "10.1000/published"},
        }
        result = self.run_rank([candidate(doi="10.1101/preprint", published_doi="10.1000/published")], [paper])
        self.assertEqual(result["counts"], {"review_related_library_version": 1})

    def test_feed_adapter(self):
        observation = candidate()
        observation["first_posted"] = observation.pop("date")
        observation.pop("date_kind")
        adapted = ranker.adapt_batch({"observations": [observation], "coverage": []})
        self.assertEqual(adapted["candidates"][0]["date_kind"], "first_posted")


if __name__ == "__main__":
    unittest.main()
