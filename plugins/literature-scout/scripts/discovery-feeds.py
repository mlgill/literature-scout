#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""Historical experimental collector, NOT part of the active discovery workflow.

Bounded public preprint discovery; no ReadCube access or library mutation.

Every operational setting is explicit. Budgets bound work, never elapsed time.
Output is a new private directory, and API failures are not empty result sets.
"""

import argparse
import datetime as dt
import json
import os
from pathlib import Path
import re
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

ATOM = {
    "a": "http://www.w3.org/2005/Atom",
    "o": "http://a9.com/-/spec/opensearch/1.1/",
    "x": "http://arxiv.org/schemas/atom",
}


def date(value):
    return dt.date.fromisoformat(value)


def in_window(value, start, end):
    return value is not None and start <= date(value[:10]) <= end


def parse_arxiv(payload):
    root = ET.fromstring(payload)
    total = root.findtext("o:totalResults", namespaces=ATOM)
    if total is None:
        raise ValueError("arXiv response lacks totalResults")
    records = []
    for entry in root.findall("a:entry", ATOM):
        identifier = entry.findtext("a:id", namespaces=ATOM)
        if identifier is None or "/api/errors" in identifier:
            raise ValueError("arXiv returned an error entry")
        title = entry.findtext("a:title", namespaces=ATOM)
        published = entry.findtext("a:published", namespaces=ATOM)
        if not title or not published:
            raise ValueError("arXiv entry lacks title or first submitted date")
        arxiv_id = identifier.split("/abs/")[-1]
        records.append(
            {
                "source": "arxiv",
                "source_id": arxiv_id,
                "arxiv_id": re.sub(r"v\d+$", "", arxiv_id),
                "version": re.search(r"v(\d+)$", arxiv_id).group(1) if re.search(r"v(\d+)$", arxiv_id) else None,
                "title": " ".join(title.split()),
                "abstract": entry.findtext("a:summary", namespaces=ATOM),
                "authors": [a.findtext("a:name", namespaces=ATOM) for a in entry.findall("a:author", ATOM)],
                "doi": entry.findtext("x:doi", namespaces=ATOM),
                "url": identifier,
                "first_posted": published[:10],
                "first_posted_evidence": "arXiv Atom published (initial submission)",
                "revision_date": entry.findtext("a:updated", namespaces=ATOM),
                "categories": [c.attrib["term"] for c in entry.findall("a:category", ATOM)],
                "published_doi": None,
            }
        )
    return records, int(total)


def parse_biorxiv(payload, endpoint):
    data = json.loads(payload)
    if not isinstance(data, dict) or not isinstance(data.get("messages"), list) or not data["messages"]:
        raise ValueError("bioRxiv response lacks messages")
    message = data["messages"][0]
    if message.get("status") != "ok":
        raise ValueError("bioRxiv API status: " + str(message.get("status")))
    collection = data.get("collection")
    if not isinstance(collection, list):
        raise ValueError("bioRxiv response lacks collection")
    if endpoint == "date-range":
        total = message.get("total")
        if total is None:
            raise ValueError("bioRxiv date-range response lacks total")
    elif endpoint == "doi":
        # DOI endpoint returns all versions, and has no pagination/total field.
        total = len(collection)
    else:
        raise ValueError("unknown bioRxiv endpoint kind")
    records = []
    for item in collection:
        if not all(item.get(k) for k in ("doi", "title", "date", "version")):
            raise ValueError("bioRxiv entry lacks identity/date/version")
        first = item["date"] if str(item["version"]) == "1" else None
        published = item.get("published")
        if published == "NA":
            published = None
        records.append(
            {
                "source": "biorxiv",
                "source_id": item["doi"] + "v" + str(item["version"]),
                "arxiv_id": None,
                "version": str(item["version"]),
                "title": item["title"],
                "abstract": item.get("abstract"),
                "authors": item.get("authors"),
                "doi": item["doi"],
                "url": "https://doi.org/" + item["doi"],
                "first_posted": first,
                "first_posted_evidence": "bioRxiv version 1" if first else "unknown: revision only",
                "revision_date": item["date"],
                "categories": [item.get("category")],
                "published_doi": published,
            }
        )
    return records, int(total)


def fetch(url, byte_budget):
    request = urllib.request.Request(url, headers={"User-Agent": "ReadCubeDiscoveryPilot/0.1 (read-only research)"})
    # Deliberately no timeout: caller has not authorized time-based termination.
    with urllib.request.urlopen(request) as response:
        payload = response.read(byte_budget + 1)
    if len(payload) > byte_budget:
        raise ValueError("response exceeds explicit byte budget")
    return payload


def collect(args):
    start, end = date(args.start), date(args.end)
    if start > end or not start <= date(args.biorxiv_start) <= date(args.biorxiv_end) <= end:
        raise ValueError("invalid date windows")
    destination = Path(args.output_dir)
    if not destination.is_absolute():
        raise ValueError("output directory must be absolute")
    destination.mkdir(mode=0o700, parents=True, exist_ok=False)
    os.chmod(destination, 0o700)
    observations, coverage = [], []
    observed_at = dt.datetime.now(dt.timezone.utc).isoformat()
    specs = []
    for labelled_query in args.arxiv_query if "arxiv" in args.sources else []:
        label, separator, query = labelled_query.partition("=")
        if not separator or not label or not query:
            raise ValueError("arxiv-query must be LABEL=QUERY")
        q = f"({query}) AND submittedDate:[{start:%Y%m%d}0000 TO {end:%Y%m%d}2359]"
        specs.append(("arxiv", label, q))
    if "biorxiv" in args.sources:
        specs.append(("biorxiv", args.biorxiv_profile, args.biorxiv_category))
    for source, profile, query in specs:
        report = {
            "source": source,
            "profile": profile,
            "query": query,
            "pages": [],
            "records_received": 0,
            "status": "pending",
            "total_reported": None,
            "coverage_complete": False,
            "errors": [],
            "selected_observations": 0,
        }
        coverage.append(report)
        cursor = 0
        seen_ids = set()
        for page in range(args.max_pages):
            if report["records_received"] >= args.max_records:
                report["status"] = "budget_limited"
                break
            if source == "arxiv":
                params = {
                    "search_query": query,
                    "start": cursor,
                    "max_results": min(args.page_size, args.max_records - report["records_received"]),
                    "sortBy": "submittedDate",
                    "sortOrder": "descending",
                }
                url = "https://export.arxiv.org/api/query?" + urllib.parse.urlencode(params)
                parser = parse_arxiv
            else:
                url = (
                    f"https://api.biorxiv.org/details/biorxiv/{args.biorxiv_start}/{args.biorxiv_end}/{cursor}?"
                    + urllib.parse.urlencode({"category": query})
                )
                parser = lambda payload: parse_biorxiv(payload, "date-range")
            report["pages"].append({"url": url, "cursor": cursor})
            try:
                records, total = parser(fetch(url, args.max_response_bytes))
                report["total_reported"] = total
                report["records_received"] += len(records)
                if not records and cursor < total:
                    raise ValueError("empty page before reported end")
                remaining = args.max_records - len(seen_ids)
                selected_page = records[:remaining]
                for record in selected_page:
                    if record["source_id"] in seen_ids:
                        continue
                    seen_ids.add(record["source_id"])
                    haystack = (record["title"] + " " + (record["abstract"] or "")).lower()
                    terms = (
                        [term for term in args.biorxiv_term if term.lower() in haystack] if source == "biorxiv" else []
                    )
                    if source == "biorxiv" and not terms:
                        continue
                    record.update(
                        {
                            "profile": profile,
                            "observed_at": observed_at,
                            "discovery_query": query,
                            "matching_terms": terms,
                            "within_one_year": in_window(record["first_posted"], start, end)
                            if record["first_posted"]
                            else None,
                        }
                    )
                    observations.append(record)
                    report["selected_observations"] += 1
                cursor += len(records)
                if cursor >= total and len(selected_page) == len(records):
                    report.update({"status": "complete", "coverage_complete": True})
                    break
                report["status"] = "budget_limited"
            except Exception as error:
                report["errors"].append({"type": type(error).__name__, "message": str(error)})
                report["status"] = "error"
                break
        report["unique_records_examined"] = len(seen_ids)
        if source == "biorxiv":
            report["date_window"] = [args.biorxiv_start, args.biorxiv_end]
            report["scope_note"] = (
                "Recent category window only; not an exhaustive one-year search. API page size is provider-controlled."
            )
    checks = []
    checked = {}
    for record in observations:
        if record["source"] != "biorxiv" or record["first_posted"] is not None:
            continue
        doi = record["doi"]
        if doi not in checked and len(checked) < args.max_version_checks:
            url = "https://api.biorxiv.org/details/biorxiv/" + urllib.parse.quote(doi, safe="/")
            check = {"doi": doi, "url": url, "status": "pending"}
            checks.append(check)
            checked[doi] = None
            try:
                versions, total = parse_biorxiv(fetch(url, args.max_response_bytes), "doi")
                firsts = [v["first_posted"] for v in versions if v["doi"] == doi and v["version"] == "1"]
                if not firsts:
                    raise ValueError("version lookup returned no matching version 1")
                checked[doi] = min(firsts)
                check.update({"status": "verified", "first_posted": checked[doi]})
            except Exception as error:
                check.update({"status": "error", "error": str(error)})
        if checked.get(doi) is not None:
            record["first_posted"] = checked[doi]
            record["first_posted_evidence"] = "bioRxiv DOI endpoint version 1"
            record["within_one_year"] = in_window(checked[doi], start, end)
    result = {
        "schema_version": 1,
        "observed_at": observed_at,
        "one_year_window": [args.start, args.end],
        "settings": vars(args),
        "coverage": coverage,
        "version_checks": checks,
        "observations": observations,
        "library_mutations": False,
        "limitations": [
            "Keyword matches are not validated recommendations.",
            "Unknown first-posted dates remain ineligible until verified.",
            "No ReadCube membership or cross-source deduplication performed here.",
        ],
    }
    output = destination / "feed-observations.json"
    with output.open("x") as handle:
        json.dump(result, handle, indent=2, ensure_ascii=False)
        handle.write("\n")
    os.chmod(output, 0o600)
    return result, output


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for field in ("start", "end", "biorxiv-start", "biorxiv-end", "biorxiv-category", "biorxiv-profile", "output-dir"):
        parser.add_argument("--" + field, required=True)
    parser.add_argument("--arxiv-query", action="append", required=True)
    parser.add_argument("--sources", nargs="+", choices=["arxiv", "biorxiv"], required=True)
    parser.add_argument("--biorxiv-term", action="append", required=True)
    for field in ("max-pages", "page-size", "max-records", "max-response-bytes", "max-version-checks"):
        parser.add_argument("--" + field, type=int, required=True)
    args = parser.parse_args()
    if any(
        getattr(args, k) <= 0
        for k in ("max_pages", "page_size", "max_records", "max_response_bytes", "max_version_checks")
    ):
        parser.error("all budgets must be positive")
    result, output = collect(args)
    print(
        json.dumps(
            {"output": str(output), "observations": len(result["observations"]), "coverage": result["coverage"]},
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
