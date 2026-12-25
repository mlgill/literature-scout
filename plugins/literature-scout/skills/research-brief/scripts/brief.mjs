#!/usr/bin/env node
import { runLocal, usage as localUsage } from "./zotero.mjs";
import { pdfManifest } from "./pdf-manifest.mjs";
import { capture } from "./provider.mjs";
import { canonicalJson } from "./contract.mjs";
import { readFile, writeFile } from "node:fs/promises";
import { validateRequest } from "./request.mjs";
import { validateEvidence, briefStatus } from "./evidence.mjs";
import { writeBrief } from "./render.mjs";

const usage =
  "Usage: node brief.mjs validate-request --request FILE\n       node brief.mjs snapshot --request FILE --handoff FILE --out NEW_FILE\n       node brief.mjs pdf-manifest --request FILE --handoff FILE --pdf-handoff FILE --out NEW_FILE\n       node brief.mjs validate-evidence --request FILE --evidence FILE [--handoff FILE] [--pdf-handoff FILE]\n       node brief.mjs render --request FILE --evidence FILE --out NEW_DIRECTORY [--handoff FILE] [--pdf-handoff FILE]";

async function main(args) {
  if (args.length === 1 && ["--help", "-h"].includes(args[0])) {
    console.log(usage + "\n       " + localUsage);
    return;
  }
  const [command, ...rest] = args;
  if (command === "zotero") {
    let stage;
    try {
      console.log(
        JSON.stringify(
          await runLocal(rest, (code) => {
            stage = code;
          }),
        ),
      );
    } catch {
      throw Error("Zotero brief stopped (" + stage + ").\n" + localUsage);
    }
    return;
  }
  const expected = {
    "validate-request": ["--request"],
    "validate-evidence": ["--request", "--evidence"],
    snapshot: ["--request", "--handoff", "--out"],
    "pdf-manifest": ["--request", "--handoff", "--pdf-handoff", "--out"],
    render: ["--request", "--evidence", "--out"],
  };
  if (!Object.hasOwn(expected, command)) throw new Error(usage);
  const allowed = new Set(expected[command]);
  if (["render", "validate-evidence"].includes(command)) allowed.add("--pdf-handoff");
  if (command !== "validate-request") allowed.add("--handoff");
  const options = new Map();
  for (let index = 0; index < rest.length; index += 2) {
    const key = rest[index];
    if (!allowed.has(key) || options.has(key) || !rest[index + 1] || rest[index + 1].startsWith("--"))
      throw new Error(`Unexpected, duplicate or missing option: ${key}\n${usage}`);
    options.set(key, rest[index + 1]);
  }
  if (expected[command].some((key) => !options.has(key))) throw new Error(usage);
  const request = JSON.parse(await readFile(options.get("--request"), "utf8"));
  validateRequest(request);
  if (command === "validate-request") {
    console.log(JSON.stringify({ valid: true, requestId: request.id }));
    return;
  }
  let handoff;
  if (options.has("--handoff")) {
    if (!request.providerScope) throw new Error("Explicit providerScope required");
    try {
      handoff = JSON.parse(await readFile(options.get("--handoff"), "utf8"));
    } catch {
      throw new Error("Cannot read provider handoff");
    }
  }
  let pdfHandoff;
  if (options.has("--pdf-handoff")) {
    if (!request.pdfReview) throw Error("Explicit pdfReview required");
    try {
      pdfHandoff = JSON.parse(await readFile(options.get("--pdf-handoff"), "utf8"));
    } catch {
      throw Error("Cannot read PDF handoff");
    }
  }
  if (command === "pdf-manifest") {
    const manifest = pdfManifest(request, handoff, pdfHandoff);
    await writeFile(options.get("--out"), canonicalJson(manifest), { mode: 0o600, flag: "wx" });
    console.log(JSON.stringify({ valid: true, records: manifest.entries.length }));
    return;
  }
  if (command === "snapshot") {
    const snapshot = capture(request, handoff);
    await writeFile(options.get("--out"), canonicalJson(snapshot), { mode: 0o600, flag: "wx" });
    console.log(JSON.stringify({ valid: true, records: snapshot.records.length }));
    return;
  }
  const evidence = JSON.parse(await readFile(options.get("--evidence"), "utf8"));
  if (command === "validate-evidence") {
    validateEvidence(request, evidence, handoff, pdfHandoff);
    console.log(JSON.stringify({ valid: true, status: briefStatus(evidence), papers: evidence.papers.length }));
  } else console.log(JSON.stringify(await writeBrief(request, evidence, options.get("--out"), handoff, pdfHandoff)));
}

main(process.argv.slice(2)).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
