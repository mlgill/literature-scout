#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""Read-only lexical discovery pilot. No network calls, model calls or library writes.

Inputs are a complete current library snapshot and candidate batches with explicit
source_runs and candidates arrays. Every candidate must supply title, abstract,
doi, arxiv_id, date, date_kind, source and url (unknown values use null).
Output is a new JSON file; existing files are never overwritten.
"""

import argparse
from collections import Counter
from datetime import date
from difflib import SequenceMatcher
import json
import math
import os
from pathlib import Path
import re
import unicodedata
import subprocess


STOP = set(
    "a an the and or of in on to for from with by as is are we our this that using based via at into toward towards new study method methods approach approaches".split()
)
REQUIRED = {"title", "abstract", "doi", "arxiv_id", "date", "date_kind", "source", "url"}
WINDOW_HELPER = Path(__file__).resolve().parents[1] / "skills/readcube-discovery-intake/scripts/discovery-window.mjs"


def validate_window(start, end):
    """Use the same explicit central settings and calendar math as collection/planning."""
    result = subprocess.run(["node", str(WINDOW_HELPER), end.isoformat()], check=True, capture_output=True, text=True)
    window = json.loads(result.stdout)
    if window != {"start": start.isoformat(), "end": end.isoformat()}:
        raise ValueError("discovery_window_conflicts_with_settings")
    return window


def normalize_title(value):
    if value is None:
        return ""
    return " ".join(re.findall(r"\w+", unicodedata.normalize("NFKC", value).casefold()))


def normalize_doi(value):
    if value is None:
        return None
    return re.sub(r"^(?:https?://(?:dx\.)?doi\.org/|doi:\s*)", "", value.strip(), flags=re.I).lower()


def normalize_arxiv(value):
    if value is None:
        return None
    value = re.sub(r"^(?:https?://arxiv\.org/abs/|arxiv:)", "", value.strip(), flags=re.I)
    return re.sub(r"v\d+$", "", value, flags=re.I).lower()


def identities(doi, arxiv):
    result = set()
    if doi:
        normalized = normalize_doi(doi)
        result.add(("doi", normalized))
        if normalized.startswith("10.48550/arxiv."):
            result.add(("arxiv", normalize_arxiv(normalized[len("10.48550/arxiv.") :])))
    if arxiv:
        result.add(("arxiv", normalize_arxiv(arxiv)))
    return result


def library_identity(paper):
    ext = paper["ext_ids"]
    return identities(ext["doi"] if "doi" in ext else None, ext["arxiv"] if "arxiv" in ext else None)


def tokens(value):
    return [t for t in normalize_title(value).split() if len(t) > 2 and t not in STOP]


def vector(value, idf):
    counts = Counter(tokens(value))
    weighted = {t: (1 + math.log(n)) * idf[t] for t, n in counts.items() if t in idf}
    norm = math.sqrt(sum(v * v for v in weighted.values()))
    return {t: v / norm for t, v in weighted.items()} if norm else {}


def score_profiles(observation, profiles, idf):
    text = observation["title"] + " " + observation["title"]
    if observation["abstract"] is not None:
        text += " " + observation["abstract"]
    candidate = vector(text, idf)
    results = []
    for name, profile in profiles.items():
        matches = []
        for seed in profile["seeds"]:
            seed_vector = vector(seed["title"], idf)
            shared = sorted(set(seed_vector) & set(candidate))
            cosine = sum(seed_vector[t] * candidate[t] for t in shared)
            if cosine > 0:
                matches.append(
                    {"id": seed["id"], "title": seed["title"], "score": round(cosine, 6), "shared_terms": shared}
                )
        matches.sort(key=lambda p: (-p["score"], p["id"]))
        top = matches[:3]
        score = sum(m["score"] for m in top) / len(top) if top else 0
        results.append({"profile": name, "list_id": profile["list_id"], "score": round(score, 6), "seed_evidence": top})
    return sorted(results, key=lambda p: (-p["score"], p["profile"]))


def date_gate(observation, start, end):
    if observation["date_kind"] not in ("first_posted", "published"):
        return "quarantine_date_kind"
    if observation["date"] is None:
        return "quarantine_missing_date"
    try:
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", observation["date"]):
            return "quarantine_invalid_date"
        observed = date.fromisoformat(observation["date"])
    except (ValueError, TypeError):
        return "quarantine_invalid_date"
    if observed < start:
        return "outside_window_old"
    if observed > end:
        return "outside_window_future"
    return "eligible"


def adapt_batch(batch):
    """Accept the companion feed collector's explicit observation schema."""
    if "observations" not in batch:
        return batch
    candidates = []
    for observation in batch["observations"]:
        candidate = dict(observation)
        candidate["date"] = observation["first_posted"]
        candidate["date_kind"] = "first_posted" if observation["first_posted"] is not None else "unknown"
        candidates.append(candidate)
    return {"source_runs": batch["coverage"], "candidates": candidates}


def rank(library, batches, selections, start, end, limit):
    validate_window(start, end)
    if library["complete"] is not True:
        raise ValueError("Complete library snapshot required for absence claims")
    papers = library["papers"]
    profiles = {}
    for name, list_id in selections:
        seeds = [
            {"id": p["id"], "title": p["title"]}
            for p in papers
            if list_id in p["list_ids"] and "title" in p and p["title"]
        ]
        if not seeds:
            raise ValueError("No titled current members in selected list: " + name)
        profiles[name] = {"list_id": list_id, "seeds": seeds}
    seed_texts = {s["id"]: s["title"] for p in profiles.values() for s in p["seeds"]}
    df = Counter(t for text in seed_texts.values() for t in set(tokens(text)))
    idf = {t: math.log((1 + len(seed_texts)) / (1 + n)) + 1 for t, n in df.items()}
    observations = []
    source_runs = []
    for batch in batches:
        batch = adapt_batch(batch)
        source_runs.extend(batch["source_runs"])
        for candidate in batch["candidates"]:
            if not REQUIRED <= candidate.keys():
                raise ValueError("Candidate missing explicit fields: " + str(REQUIRED - candidate.keys()))
            if not isinstance(candidate["title"], str) or not candidate["title"].strip():
                raise ValueError("Candidate requires a nonempty title")
            if "fixture" in candidate and candidate["fixture"] is True:
                raise ValueError("Fixture candidate rejected from live pilot")
            observations.append(candidate)
    # Exact identifiers are grouped, while differing DOI records with only the
    # same title remain separate related-version candidates.
    groups = []
    for observation in observations:
        keys = identities(observation["doi"], observation["arxiv_id"])
        title = normalize_title(observation["title"])
        matches = [g for g in groups if keys & g["keys"] or (title in g["titles"] and (not keys or not g["keys"]))]
        if matches:
            group = matches[0]
            for other in matches[1:]:
                group["observations"].extend(other["observations"])
                group["keys"].update(other["keys"])
                group["titles"].update(other["titles"])
                groups.remove(other)
            group["observations"].append(observation)
            group["keys"].update(keys)
            group["titles"].add(title)
        else:
            groups.append({"observations": [observation], "keys": keys, "titles": {title}})
    scored = []
    for group in groups:
        # Earliest evidenced posting/publication date governs age, never updated.
        gates = [date_gate(o, start, end) for o in group["observations"]]
        if "outside_window_old" in gates:
            state = "outside_window_old"
        elif "eligible" in gates:
            state = "eligible"
        else:
            state = gates[0]
        representative = max(
            group["observations"], key=lambda o: len(o["abstract"]) if o["abstract"] is not None else 0
        )
        published_keys = {
            ("doi", normalize_doi(o["published_doi"]))
            for o in group["observations"]
            if "published_doi" in o and o["published_doi"]
        }
        exact = []
        related = []
        for paper in papers:
            title = normalize_title(paper["title"] if "title" in paper else None)
            key_match = sorted(group["keys"] & library_identity(paper))
            if key_match or (title and title in group["titles"]):
                exact.append(
                    {
                        "id": paper["id"],
                        "title": title,
                        "reason": "identifier" if key_match else "normalized_title",
                        "identifiers": key_match,
                    }
                )
            elif published_keys & library_identity(paper):
                related.append(
                    {
                        "id": paper["id"],
                        "title": paper["title"] if "title" in paper else None,
                        "reason": "provider_reported_published_doi",
                        "title_similarity": None,
                    }
                )
            elif title:
                similarity = max(SequenceMatcher(None, title, t).ratio() for t in group["titles"])
                if similarity >= 0.88:
                    related.append(
                        {"id": paper["id"], "title": paper["title"], "title_similarity": round(similarity, 5)}
                    )
        if exact:
            state = "already_in_library"
        elif related and state == "eligible":
            state = "review_related_library_version"
        profile_scores = score_profiles(representative, profiles, idf)
        scored.append(
            {
                "title": representative["title"],
                "status": state,
                "score": profile_scores[0]["score"],
                "profiles": profile_scores,
                "library_matches": exact,
                "related_library_versions": related,
                "observations": group["observations"],
                "date_gates": gates,
                "identifiers": sorted(group["keys"]),
                "related_candidates": [],
            }
        )
    for i, candidate in enumerate(scored):
        for other in scored[i + 1 :]:
            similarity = SequenceMatcher(
                None, normalize_title(candidate["title"]), normalize_title(other["title"])
            ).ratio()
            if similarity >= 0.88:
                candidate["related_candidates"].append(other["title"])
                other["related_candidates"].append(candidate["title"])
    scored.sort(key=lambda c: (-c["score"], c["title"]))
    shortlist = [c for c in scored if c["status"] == "eligible" and c["score"] > 0][:limit]
    return {
        "method": "Title-seed TF-IDF cosine; mean of three strongest matches per list. Candidate title repeated twice plus abstract. Lexical, not embeddings; manual semantic review required.",
        "window": {"start": start.isoformat(), "end": end.isoformat()},
        "library_observation_time": library["observationTime"],
        "library_count": len(papers),
        "source_runs": source_runs,
        "source_failures": [s for s in source_runs if s["status"] in ("error", "failed", "blocked", "denied")],
        "source_coverage_issues": [
            s
            for s in source_runs
            if s["status"] not in ("ok", "complete") or ("coverage_complete" in s and s["coverage_complete"] is False)
        ],
        "profiles": profiles,
        "counts": dict(Counter(c["status"] for c in scored)),
        "observation_count": len(observations),
        "candidate_count": len(scored),
        "shortlist": shortlist,
        "scored": scored,
        "limitations": [
            "A complete input snapshot is caller-attested, not independently reread by this script.",
            "List membership is interest evidence, not proof of liking or reading.",
            "Title similarity flags possible versions, not verified relationships.",
            "Source failures and partial retrievals are not empty results.",
            "No previous suggestion history is loaded in this first-run pilot.",
        ],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--library", type=Path, required=True)
    parser.add_argument("--candidates", type=Path, action="append", required=True)
    parser.add_argument("--profile", action="append", required=True, help="NAME=LIST_ID")
    parser.add_argument("--start", type=date.fromisoformat, required=True)
    parser.add_argument("--end", type=date.fromisoformat, required=True)
    parser.add_argument("--limit", type=int, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if args.start > args.end or args.limit < 1:
        parser.error("Require start <= end and positive shortlist limit")
    selections = [tuple(p.split("=", 1)) for p in args.profile]
    if any(len(p) != 2 or not all(p) for p in selections) or len({p[0] for p in selections}) != len(selections):
        parser.error("Require unique explicit NAME=LIST_ID profiles")
    result = rank(
        json.loads(args.library.read_text()),
        [json.loads(p.read_text()) for p in args.candidates],
        selections,
        args.start,
        args.end,
        args.limit,
    )
    with os.fdopen(os.open(args.output, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as handle:
        json.dump(result, handle, indent=2, ensure_ascii=False)
        handle.write("\n")
    print(json.dumps({"output": str(args.output), "counts": result["counts"], "shortlist": len(result["shortlist"])}))


if __name__ == "__main__":
    main()
