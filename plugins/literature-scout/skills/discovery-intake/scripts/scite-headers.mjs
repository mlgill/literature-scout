#!/usr/bin/env node
try {
  const key = process.env.SCOUT_SCITE_API_KEY;
  if (!key?.trim() || /[\r\n]/.test(key)) throw new Error("invalid_scite_key");
  // stdout is consumed directly by Codex's headers helper, never logged.
  process.stdout.write(JSON.stringify({ Authorization: `Bearer ${key}` }));
} catch {
  console.error("Scite credential retrieval failed; no secret displayed.");
  process.exitCode = 1;
}
