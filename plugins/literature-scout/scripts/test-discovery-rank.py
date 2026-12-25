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
        old, new = candidate(doi="10.48550/arxiv.2601.12345"), candidate(doi="10.1000/new", arxiv_id="2601.12345")
        known = {"id": "known", "title": old["title"], "list_ids": [], "ext_ids": {"doi": old["doi"]}}
        preprint = candidate(arxiv_id="2601.12345", date="2020-01-01")
        grouped = self.run_rank([new, preprint, old])
        self.assertEqual(grouped["counts"], {"eligible": 1, "outside_window_old": 1})
        self.assertEqual(grouped["shortlist"][0]["observations"], [new])
        for observations in ([old, new, candidate()], [candidate(), old, new]):
            result = self.run_rank(observations, [known])
            self.assertEqual(result["candidate_count"], 3)
            self.assertEqual(result["counts"]["review_related_library_version"], 2)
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

    def test_on_topic_titles_outrank_single_term_matches_regardless_of_abstract_length(self):
        extra_seeds = [
            {"id": "s1", "title": "Enzyme design", "list_ids": ["enz"], "ext_ids": {}},
            {"id": "s2", "title": "Catalytic protein design for de novo esterases", "list_ids": ["enz"], "ext_ids": {}},
            {
                "id": "s3",
                "title": "Directed evolution of catalytic esterase enzymes for biotransformation",
                "list_ids": ["enz"],
                "ext_ids": {},
            },
            {
                "id": "s4",
                "title": "Generative protein design for catalytic active sites",
                "list_ids": ["enz"],
                "ext_ids": {},
            },
            {"id": "s5", "title": "Deep learning for enzyme engineering", "list_ids": ["enz"], "ext_ids": {}},
            {"id": "s6", "title": "Deep learning for protein sequence prediction", "list_ids": ["enz"], "ext_ids": {}},
        ]
        off_topic = candidate(
            title="Industrial wastewater treatment of textile dyes using fungal enzyme reactors",
            abstract="Municipal sludge and textile wastewater reactors remove synthetic azo dyes under continuous flow.",
        )
        title = "De novo catalytic protein design of esterase active sites"
        abstract = " ".join(
            f"Comparing substrate binding in scaffold variant{i} across three conditions." for i in range(24)
        )
        # Distinct DOIs keep the same title separate in a single mixed pool.
        variants = [
            candidate(title, doi="10.1000/bare", abstract=None),
            candidate(title, doi="10.1000/short", abstract=" ".join(abstract.split()[:70])),
            candidate(title, doi="10.1000/full", abstract=abstract),
            # A later provider's abstract must not replace the first title used for ranking.
            candidate("An alternative esterase title", doi="10.1000/bare", abstract=abstract, source="second"),
        ]
        distractors = [
            candidate("Deep learning for wastewater plant design", abstract=None),
            candidate("A survey of deep learning", abstract=None),
            candidate("Protein design in the kitchen: sourdough catalytic baking", abstract=None),
        ]
        zero_overlap = candidate(
            title="Quantum entanglement in superconducting cavities",
            abstract="Microwave photon states measured at millikelvin temperatures.",
        )
        library = {
            "complete": True,
            "observationTime": "2026-10-03T00:00:00Z",
            "papers": extra_seeds,
        }
        with patch.object(ranker, "validate_window"):
            result = ranker.rank(
                library,
                [{"source_runs": [], "candidates": [off_topic, *variants, *distractors, zero_overlap]}],
                [("Enzymes", "enz")],
                date(2024, 10, 3),
                date(2026, 10, 3),
                3,
            )
        by_title = {item["title"]: item for item in result["scored"]}
        self.assertEqual([item["title"] for item in result["shortlist"]], [title] * 3)
        self.assertEqual(len({item["score"] for item in result["shortlist"]}), 1)
        self.assertCountEqual([obs for item in result["shortlist"] for obs in item["observations"]], variants)
        self.assertLess(by_title[off_topic["title"]]["score"], 0.1)
        self.assertEqual(by_title[zero_overlap["title"]]["score"], 0)

    def test_top_three_denominator_and_title_only_exact_match(self):
        profiles = {
            "multi": {
                "list_id": "m",
                "seeds": [
                    {"id": "a", "title": "alpha beta"},
                    {"id": "b", "title": "gamma delta"},
                    {"id": "c", "title": "epsilon zeta"},
                ],
            }
        }
        idf = {t: 1.0 for t in ("alpha", "beta", "gamma", "delta", "epsilon", "zeta")}
        one_seed_exact = ranker.score_profiles({"title": "alpha beta", "abstract": None}, profiles, idf)[0]
        three_seed_partial = ranker.score_profiles({"title": "alpha gamma epsilon", "abstract": None}, profiles, idf)[0]
        self.assertAlmostEqual(one_seed_exact["score"], round(1.0 / 3, 6))
        self.assertGreater(three_seed_partial["score"], one_seed_exact["score"])

        repeated_word_profile = {
            "single": {"list_id": "s", "seeds": [{"id": "r", "title": "catalytic catalytic protein"}]}
        }
        repeated_idf = {"catalytic": 1.0, "protein": 1.0}
        exact_title_only = ranker.score_profiles(
            {"title": "catalytic catalytic protein", "abstract": None}, repeated_word_profile, repeated_idf
        )[0]
        exact_blank_abstract = ranker.score_profiles(
            {"title": "catalytic catalytic protein", "abstract": "   "}, repeated_word_profile, repeated_idf
        )[0]
        self.assertAlmostEqual(exact_title_only["score"], 1.0)
        self.assertAlmostEqual(exact_blank_abstract["score"], 1.0)

    def test_normalize_doi_blank_returns_none(self):
        self.assertIsNone(ranker.normalize_doi(""))
        self.assertIsNone(ranker.normalize_doi("   "))
        self.assertEqual(ranker.identities("   ", None), set())


if __name__ == "__main__":
    unittest.main()
