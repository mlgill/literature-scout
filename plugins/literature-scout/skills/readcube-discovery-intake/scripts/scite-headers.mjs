#!/usr/bin/env node
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { readOnePasswordCredential } from "./onepassword-reader.mjs";
import { readDiscoverySettings } from "./discovery-window.mjs";

try {
  const settings = readDiscoverySettings();
  const refs = settings.scite_recommendations;
  if (
    !refs ||
    !/^[a-z0-9]{26}$/.test(refs.onepassword_vault_id) ||
    !/^[a-z0-9]{26}$/.test(refs.onepassword_item_id) ||
    refs.credential_field !== "credential"
  ) {
    throw new Error("Invalid credential reference");
  }
  const key = readOnePasswordCredential(
    `op://${refs.onepassword_vault_id}/${refs.onepassword_item_id}/${refs.credential_field}`,
    spawnSync,
    process.env,
    settings.credential_reader,
  );
  if (/[\r\n]/.test(key)) throw new Error("Invalid credential");
  // stdout is consumed directly by Codex's headers helper, never logged.
  process.stdout.write(JSON.stringify({ Authorization: `Bearer ${key}` }));
} catch {
  console.error("Scite credential retrieval failed; no secret displayed.");
  process.exitCode = 1;
}
