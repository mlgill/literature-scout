#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { validateRequest } from "./request.mjs";
import { validateEvidence, briefStatus } from "./evidence.mjs";
import { writeBrief } from "./render.mjs";

const usage =
  "Usage: node brief.mjs validate-request --request FILE\n       node brief.mjs validate-evidence --request FILE --evidence FILE\n       node brief.mjs render --request FILE --evidence FILE --out NEW_DIRECTORY";

async function main(args) {
  if (args.length === 1 && ["--help", "-h"].includes(args[0])) {
    console.log(usage);
    return;
  }
  const [command, ...rest] = args;
  const expected = {
    "validate-request": ["--request"],
    "validate-evidence": ["--request", "--evidence"],
    render: ["--request", "--evidence", "--out"],
  };
  if (!Object.hasOwn(expected, command)) throw new Error(usage);
  const options = new Map();
  for (let index = 0; index < rest.length; index += 2) {
    const key = rest[index];
    if (!expected[command].includes(key) || options.has(key) || !rest[index + 1] || rest[index + 1].startsWith("--"))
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
  const evidence = JSON.parse(await readFile(options.get("--evidence"), "utf8"));
  validateEvidence(request, evidence);
  if (command === "validate-evidence")
    console.log(JSON.stringify({ valid: true, status: briefStatus(evidence), papers: evidence.papers.length }));
  else console.log(JSON.stringify(await writeBrief(request, evidence, options.get("--out"))));
}

main(process.argv.slice(2)).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
