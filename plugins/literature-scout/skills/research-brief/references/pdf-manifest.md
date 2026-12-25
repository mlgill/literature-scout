# Authorized local PDF evidence

Use only for a [scoped selection](provider-snapshot.md) in a trusted local session. No API calls, transfers, extraction, model invocation or automatic downloads occur in this command. Keep all input files, originals, opaque handles and outputs in an owner-only local directory. Do not send material to a hosted reviewer. The host must have independent authority to inspect each selected version locally and independently verify the one-based physical page count with an approved viewer. A hash is not permission.

## Before inspection

1. Freeze the provider snapshot. Resolve exact PDF versions. For Zotero, require the same live server and session, inspect `library_attachments`, choose an approved stored attachment by key and revision, and call `library_pdf` for local evidence. Reject a failed call or ambiguous match. For ReadCube use an **existing authorized** `export_reading_packet` result and the original file in that packet. Each packet holds up to ten papers. Never infer identity from a filename, title, list membership, or DOI.
2. Add a top-level `pdfReview` to the request, in frozen record order. Supply the approved byte and page budgets for the whole selection. List each distinct physical page permitted for inspection. The SHA-256 is the approved original's lowercase hex digest. ReadCube uses the file hash as its attachment ID. The example uses one Zotero file and one omitted record. Replace the synthetic identifiers, page numbers, budgets and digest with explicit verified values.

```json
{
  "version": 1,
  "maxBytes": 1000000,
  "maxPages": 2,
  "records": [
    {"id":"PAPR2345","rights":"local-only","attachment":"FILE2345","sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","pages":[2,4],"pageCount":7},
    {"id":"OTHR2345","rights":"denied"}
  ]
}
```

3. Revalidate the request. In a separate private file save `{"snapshotId":"sha256:…","receipts":[TOOL,null]}` using the captured snapshotId and original single-text MCP envelopes. Use one receipt per authorized row, aligned by index. Use null for each omission with rights `denied`, `missing`, `unreadable` or `excluded`. For an older ReadCube packet confirm this is the exact intended historical version. The command checks its library, stable capture, record, packet fingerprint and original hash and size. It does not establish current library state.
4. Open **only** the approved local regular files for reading, as file descriptors 3, 4 and up, in grant order, skipping omissions. Never open a path supplied by restored metadata or a model. Check the snapshot and grants against the owner's independent access decisions. Use the same read-only descriptors throughout inspection when possible. The shell illustration reopens the same independently approved original at each step. A trusted local host should retain the descriptor and pass it to each invocation. Never grant access via a path embedded in a receipt.

```sh
node scripts/brief.mjs pdf-manifest --request request.json --handoff handoff.json --pdf-handoff receipts.json --out pdf.json 3<approved.pdf
```

The version 1 manifest binds the request digest, selection snapshot, order, scope, rights, source version, attachment identity, handle, SHA-256, bytes, physical page selection and omissions. A mismatch, inaccessible original or budget overrun stops the run. Rebuild the request with explicit omissions if required. No unverified partial file advances. This interface is local to Scout pending the separate summary evaluation.

For ReadCube, `observedAt` dates the selection. The export receipt omits the time stored in the packet, so `packetObservedAt` remains null. Describe this evidence as a historical export with unknown capture time. Never substitute the selection time or infer freshness.

## After inspection

Work only from the authorized bytes and listed pages. Copy the manifest into top-level `evidence.pdfManifest`. Add `inspectedPages` to **every** entry, listing pages actually inspected, e.g. `[2]` or `[]` for an omission. For each included PDF use `sourceCoverage.level` of `full-text` to denote use of original text and `sourceFingerprint` of `{"kind":"sha256","value":"…"}`. Link every observation to locations with inspected physical page numbers. Record any limitations explicitly. Partial inspection remains partial even when the original is accessible. Omitted files can only supply metadata or unavailable coverage.

Reissue Zotero's `library_pdf` with the prior handle and exact original arguments before each verification and refresh its tool receipt. Reuse the same ReadCube packet receipt. Never reuse a stale receipt on failed revalidation. The host attests the set of receipts is authentic and fresh. Offline validation cannot detect a replay of unchanged JSON. A different file, changed handle, variant or inspection plan requires a new manifest.

```sh
node scripts/brief.mjs validate-evidence --request request.json --handoff handoff.json --pdf-handoff receipts.json --evidence evidence.json 3<approved.pdf
node scripts/brief.mjs render --request request.json --handoff handoff.json --pdf-handoff receipts.json --evidence evidence.json --out new-brief 3<approved.pdf
```

The original brief renderer links claims to observations and physical pages. A reviewer must still check the meaning and provenance of each claim and inspect the source for figures, tables and limitations.
