#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""One approved public-topic page per source. Optional seed titles are used locally only."""

import argparse
from datetime import date, datetime, timezone
from hashlib import sha256
from http.client import HTTPException, HTTPSConnection
import json
import os
from pathlib import Path
import re
import runpy
from urllib.parse import quote, urlencode, urlsplit

rank = runpy.run_path(str(Path(__file__).with_name("discovery-rank.py")))
parse_arxiv = runpy.run_path(str(Path(__file__).with_name("discovery-feeds.py")))["parse_arxiv"]
UNAVAILABLE = {
    "pubmed": "tool_and_developer_contact_not_configured",
    "semanticscholar": "usage_terms_not_cleared",
    "chemrxiv": "current_search_contract_unverified",
}
HEADERS = {"User-Agent": "LiteratureScout/1 public-topic metadata", "Accept-Encoding": "identity"}


def fingerprint(data):
    canonical = json.dumps(data, ensure_ascii=False, sort_keys=True, indent=2) + "\n"
    return "sha256:" + sha256(canonical.encode()).hexdigest()


def preview(request):
    if set(request) != {"publicTopic", "sources", "from", "through", "limit", "maxBytes"}:
        raise ValueError("unexpected fields")
    topic, sources, limit = request["publicTopic"], request["sources"], request["limit"]
    if not re.fullmatch(r"[\w -]{1,160}", topic) or not rank["tokens"](topic):
        raise ValueError("expected a plain public topic")
    if not isinstance(sources, list) or not sources or len(set(sources)) != len(sources):
        raise ValueError("select each source once")
    if not (
        type(limit) is int
        and 1 <= limit <= 50
        and type(request["maxBytes"]) is int
        and 1 <= request["maxBytes"] <= 4_194_304
    ):
        raise ValueError("invalid budget")
    start, end = date.fromisoformat(request["from"]), date.fromisoformat(request["through"])
    if start > end:
        raise ValueError("invalid window")
    urls = {
        "crossref": "https://api.crossref.org/works?" + urlencode({"query.bibliographic": topic, "rows": limit}),
        "openalex": "https://api.openalex.org/works?" + urlencode({"search": topic, "per_page": limit}),
        "arxiv": "https://export.arxiv.org/api/query?"
        + urlencode({"search_query": f'all:"{topic}"', "start": 0, "max_results": limit}),
    }
    return {
        "request": request,
        "headers": HEADERS,
        "get": {s: urls[s] for s in sources if s not in UNAVAILABLE},
        "unsupported": {s: UNAVAILABLE[s] for s in sources if s in UNAVAILABLE},
    }


def fetch(url, budget):
    endpoint = urlsplit(url)
    connection = HTTPSConnection(endpoint.hostname, timeout=30)
    try:
        connection.request("GET", endpoint.path + "?" + endpoint.query, headers=HEADERS)
        with connection.getresponse() as response:
            if response.status != 200:
                return None, response.status, response.getheader("Retry-After")
            payload = response.read(budget + 1)
            if len(payload) > budget:
                raise ValueError("budget exceeded")
            return payload, response.status, None
    finally:
        connection.close()


def parse(source, payload):
    # Avoid reusing a revision date as first publication.
    if source == "arxiv":
        if b"<!DOCTYPE" in payload or b"<!ENTITY" in payload:
            raise ValueError("unexpected XML declaration")
        records, total = parse_arxiv(payload.decode("utf-8"))
        return records, total, False
    data = json.loads(payload)
    if not isinstance(data, dict):
        raise ValueError("invalid JSON page")
    records = []
    if source == "crossref":
        if (
            data["status"] != "ok"
            or not isinstance(data["message"], dict)
            or not isinstance(data["message"]["items"], list)
        ):
            raise ValueError("Crossref error")
        for item in data["message"]["items"]:
            if not isinstance(item, dict) or not isinstance(item["DOI"], str):
                raise ValueError("invalid Crossref item")
            raw_title = item.get("title")
            if raw_title is not None and (
                not isinstance(raw_title, list) or any(t is not None and not isinstance(t, str) for t in raw_title)
            ):
                raise ValueError("invalid title")
            title = next((t for t in (raw_title or []) if isinstance(t, str) and t.strip()), None)
            published = item.get("published")
            parts = published["date-parts"][0] if published is not None and published["date-parts"] else []
            day = date(*parts).isoformat() if len(parts) == 3 and all(type(p) is int for p in parts) else None
            records.append(
                {
                    "source_id": item["DOI"],
                    "doi": item["DOI"],
                    "title": title,
                    "date": day,
                    "type": item.get("type"),
                    "authors": item.get("author"),
                    "abstract": item.get("abstract"),
                    "venue": item.get("container-title"),
                }
            )
        return records, data["message"]["total-results"], False
    meta = data["meta"]
    if (
        not isinstance(meta, dict)
        or not isinstance(data["results"], list)
        or ("timed_out" in meta and type(meta["timed_out"]) is not bool)
    ):
        raise ValueError("invalid OpenAlex page")
    for item in data["results"]:
        if (
            not isinstance(item, dict)
            or not isinstance(item["id"], str)
            or not re.fullmatch(r"https://openalex.org/W\d+", item["id"])
        ):
            raise ValueError("invalid work ID")
        title = item.get("title")
        if title is not None and not isinstance(title, str):
            raise ValueError("invalid title")
        records.append(
            {
                "source_id": item["id"],
                "doi": item.get("doi"),
                "title": title,
                "date": item.get("publication_date"),
                "authors": item.get("authorships"),
                "type": item.get("type"),
            }
        )
    return records, meta["count"], meta.get("timed_out") is True


def page(source, plan, profiles, idf):
    request = plan["request"]
    payload, status, retry = fetch(plan["get"][source], request["maxBytes"])
    if payload is None:
        return {"status": "http_error", "http": status, "retryAfter": retry}, []
    records, total, incomplete = parse(source, payload)
    if type(total) is not int or total < len(records) or len(records) > request["limit"]:
        raise ValueError("inconsistent page")
    rows = []
    omitted = 0
    for position, record in enumerate(records, 1):
        if not isinstance(record["source_id"], str) or not record["source_id"]:
            raise ValueError("missing identity")
        posted = source == "arxiv"
        day = record["first_posted"] if posted else record["date"]
        doi = rank["normalize_doi"](record["doi"])
        if source == "crossref" and not doi:
            raise ValueError("missing DOI")
        if doi is not None and not re.fullmatch(r"10\.\d{4,9}/\S+", doi):
            raise ValueError("invalid DOI")
        arxiv = record["arxiv_id"] if posted else None
        if posted and not re.fullmatch(r"(?:\d{4}\.\d{4,5}|[a-zA-Z0-9.-]+/\d{7})", arxiv):
            raise ValueError("invalid arXiv identifier")
        title = record["title"]
        if not isinstance(title, str) or not title.strip():
            if source in ("crossref", "openalex"):
                omitted += 1
                continue
            raise ValueError("missing identity")
        candidate = {
            "source": source,
            "source_id": record["source_id"],
            "sourceRank": position,
            "title": title,
            "abstract": record.get("abstract"),
            "sourceType": "preprint" if posted else record.get("type"),
            "sourceAuthors": record.get("authors"),
            "sourceVenue": record.get("venue"),
            "doi": doi,
            "arxiv_id": arxiv,
            "date": day,
            "date_kind": "first_posted" if posted else "published",
            "url": "https://arxiv.org/abs/" + record["source_id"]
            if posted
            else ("https://doi.org/" + quote(doi, safe="/") if source == "crossref" else record["source_id"]),
        }
        candidate["reportedDateGate"] = rank["date_gate"](
            candidate, date.fromisoformat(request["from"]), date.fromisoformat(request["through"])
        )
        candidate["ranking"] = rank["score_profiles"](candidate, profiles, idf)[0]
        rows.append(candidate)
    identity = "doi" if source == "crossref" else "source_id"
    partial = incomplete or omitted > 0 or len(records) != total or len({r[identity] for r in rows}) != len(rows)
    run = {
        "status": "partial" if partial else ("complete" if rows else "empty"),
        "totalReported": total,
        "received": len(rows),
    }
    if omitted:
        run["omitted"] = omitted
    return run, rows


def local_profile(topic, path):
    if path is None:
        return [{"title": topic, "id": "public-topic"}], None
    snapshot = json.loads(path.read_text(encoding="utf-8"))
    digest = snapshot.pop("snapshotId")
    if (
        digest != fingerprint(snapshot)
        or not snapshot["library"]
        or not snapshot["connection"]
        or snapshot["contract"] != 1
        or snapshot["provider"] not in ("zotero", "readcube")
        or snapshot["complete"] is not True
        or not 1 <= len(snapshot["records"]) <= 50
    ):
        raise ValueError("invalid local snapshot")
    return [{"title": r["title"], "id": r["id"]} for r in snapshot["records"]], digest


def main(argv):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("request", type=Path)
    parser.add_argument("--approve")
    parser.add_argument("--seeds", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args(argv)
    request = json.loads(args.request.read_text(encoding="utf-8"))
    plan = preview(request)
    digest = fingerprint(plan)
    if args.approve is not None and args.approve != digest:
        raise ValueError("changed plan")
    if not args.out.is_absolute():
        raise ValueError("absolute private output required")
    report = {"plan": plan, "approval": digest}
    if args.approve is not None:
        seeds, seed_id = local_profile(request["publicTopic"], args.seeds)
        profiles = {"local": {"list_id": None, "seeds": seeds}}
        idf = {word: 1 for seed in seeds for word in rank["tokens"](seed["title"])}
    with os.fdopen(os.open(args.out, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "w", encoding="utf-8") as output:
        if args.approve is not None:
            # Reserve the path before sending. A hard stop must not look like an empty search.
            json.dump({"approval": digest, "status": "unfinished", "dispatch": "unknown"}, output)
            output.flush()
            os.fsync(output.fileno())
            rows, runs = [], []
            interrupted = False
            for source in request["sources"]:
                if interrupted:
                    result = {"status": "not_attempted"}
                elif source in UNAVAILABLE:
                    result = {"status": "unsupported", "reason": UNAVAILABLE[source]}
                else:
                    try:
                        result, page_rows = page(source, plan, profiles, idf)
                        # Isolate malformed provider Unicode before accepting any rows from that source.
                        json.dumps([result, page_rows], ensure_ascii=False).encode("utf-8")
                        rows.extend(page_rows)
                    except TimeoutError:
                        result = {"status": "failed", "reason": "socket_timeout", "dispatch": "unknown"}
                    except (OSError, HTTPException):
                        result = {"status": "failed", "reason": "transport_error", "dispatch": "unknown"}
                    except KeyboardInterrupt:
                        interrupted = True
                        result = {"status": "interrupted", "dispatch": "unknown"}
                    except Exception:
                        result = {"status": "failed", "reason": "invalid_response", "dispatch": "unknown"}
                runs.append({"source": source, **result})
            rows.sort(key=lambda row: -row["ranking"]["score"])
            for i, row in enumerate(rows):
                keys = rank["identities"](row["doi"], row["arxiv_id"])
                row["sameIdentifiers"] = [
                    j + 1 for j, r in enumerate(rows) if j != i and keys & rank["identities"](r["doi"], r["arxiv_id"])
                ]
            report.update(
                observedAt=datetime.now(timezone.utc).isoformat(),
                snapshotId=seed_id,
                holdings="unchecked",
                firstPublication="unverified",
                source_runs=runs,
                candidates=rows,
            )
        output.seek(0)
        json.dump(report, output, ensure_ascii=False, indent=2)
        output.truncate()
    if args.approve is not None and interrupted:
        raise SystemExit(130)


if __name__ == "__main__":
    try:
        main(None)
    except Exception:
        raise SystemExit(
            "Discovery refused or incomplete. Check inputs and output. Dispatch may be uncertain. Do not retry automatically."
        ) from None
