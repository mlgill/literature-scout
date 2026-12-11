// This repository is public: machine and account identifiers must stay out of it. The test reads every file that
// `git ls-files` reports, skips binary files, and names the file and match for each home-directory path of a named
// user, personal e-mail address, tailnet host name, private IPv4 address or password-manager identifier.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { isIPv4 } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HOME_PATH = /(?:\/Users|\/home)\/(?!example\b)[A-Za-z0-9._-]+|[A-Za-z]:\\Users\\(?!example\b)[A-Za-z0-9._-]+/g;
const EMAIL = /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})/g;
// Tailscale MagicDNS names end in .ts.net. Examples use the reserved .example top-level domain instead (RFC 2606).
const TAILNET_HOST = /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.ts\.net\b/gi;
const IPV4 = /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.]*\d)/g;
// 1Password vault and item IDs are 26 lowercase letters and digits (see the settings validator). Requiring at least
// one digit and one letter, and no adjacent identifier character, keeps ordinary words and longer hashes from matching.
// op:// secret references name a vault and an item directly.
const ITEM_ID = /(?<![A-Za-z0-9_])(?=[a-z0-9]*[0-9])(?=[a-z0-9]*[a-z])[a-z0-9]{26}(?![A-Za-z0-9_])/g;
const OP_REFERENCE = /op:\/\/([^/\s"'`]+)\/([^/\s"'`]+)/g;
// An identifier is an obvious placeholder when it says so. In an op:// reference, an upper-case documentation name
// such as VAULT_ID and a template substitution that reads the value from settings are placeholders too.
const PLACEHOLDER = /example|placeholder|replace|fixture|dummy/i;
const placeholderReference = (part) =>
  PLACEHOLDER.test(part) || /^[A-Z][A-Z0-9_]*$/.test(part) || /^\$\{[^}]+\}$/.test(part);

// Given as (first octets, prefix length) so that this file contains no dotted-quad address of its own. Loopback
// (127/8) is not listed: it names no machine, and the documentation uses it for "this computer".
const PRIVATE_NETWORKS = [
  [[10], 8],
  [[172, 16], 12],
  [[192, 168], 16],
  [[100, 64], 10],
  [[169, 254], 16],
];
// Domains reserved for examples (RFC 2606, RFC 6761).
const RESERVED_DOMAINS = ["example", "example.com", "example.org", "example.net", "invalid", "test", "localhost"];
// Mailboxes that are not people: provider no-reply addresses.
const NO_REPLY = /^(?:noreply|no-reply)@|@users\.noreply\.github\.com$/i;

// Fixtures, example configuration and copied third-party code that must stay. Each entry allows one kind of match, in one file, for the
// stated reason; nothing is allowed by loosening a pattern. `values` lists the exact matches that are allowed.
const ALLOWLIST = [
  {
    file: "plugins/literature-scout/config/example-mac/lan-proxy.json",
    kind: "private IPv4 address",
    values: ["10.0.0.29"],
    reason:
      "placeholder LAN listener address in the example configuration; the README of that directory lists it as a placeholder",
  },
  {
    file: "plugins/literature-scout/pocketbase-pilot/README.md",
    kind: "private IPv4 address",
    values: ["10.0.0.29"],
    reason: "quotes the example lan-proxy.json listen_url",
  },
  {
    file: "plugins/literature-scout/pocketbase-pilot/scripts/lan-proxy.test.mjs",
    kind: "private IPv4 address",
    values: ["10.0.0.29", "10.0.0.30"],
    reason: "placeholder LAN listener addresses the proxy configuration validator must accept or tell apart",
  },
  {
    file: "plugins/literature-scout/pocketbase-pilot/scripts/install-lan-proxy.macos.test.mjs",
    kind: "private IPv4 address",
    values: ["10.0.0.29"],
    reason: "placeholder LAN listener address for the installer fixture",
  },
  {
    file: "plugins/literature-scout/skills/readcube-discovery-intake/scripts/pocketbase-store.test.mjs",
    kind: "private IPv4 address",
    values: ["10.0.0.2"],
    reason: "a plain-HTTP private address the storage origin validator must refuse",
  },
  {
    file: "plugins/literature-scout/skills/readcube-discovery-intake/scripts/vendor/tldts/index.mjs",
    kind: "password-manager identifier",
    values: [
      "leetshopitsite3utilitiesis",
      "7vbpesarourbinotrentinsued",
      "y4a123hjemmesidegjerdrumxn",
      "mgbc0a9azcgcruisehangoutxn",
    ],
    reason:
      "runs of concatenated public-suffix labels in the npm tldts build, copied unchanged (see vendor/source.json)",
  },
];

function ipv4InPrivateRange(text) {
  if (!isIPv4(text)) return false;
  const address = text
    .split(".")
    .map(Number)
    .reduce((sum, octet) => sum * 256 + octet, 0);
  return PRIVATE_NETWORKS.some(([prefix, bits]) => {
    const base = prefix
      .concat([0, 0, 0])
      .slice(0, 4)
      .reduce((sum, octet) => sum * 256 + octet, 0);
    return address >= base && address < base + 2 ** (32 - bits);
  });
}
const reservedDomain = (domain) => {
  const lower = domain.toLowerCase();
  return RESERVED_DOMAINS.some((d) => lower === d || lower.endsWith(`.${d}`));
};

export function findingsIn(text) {
  const found = [];
  for (const m of text.matchAll(HOME_PATH)) found.push({ kind: "home directory path", value: m[0] });
  for (const m of text.matchAll(EMAIL))
    if (!reservedDomain(m[1]) && !NO_REPLY.test(m[0])) found.push({ kind: "personal e-mail address", value: m[0] });
  for (const m of text.matchAll(TAILNET_HOST)) found.push({ kind: "tailnet host name", value: m[0] });
  for (const m of text.matchAll(IPV4))
    if (ipv4InPrivateRange(m[0])) found.push({ kind: "private IPv4 address", value: m[0] });
  for (const m of text.matchAll(ITEM_ID))
    if (!PLACEHOLDER.test(m[0])) found.push({ kind: "password-manager identifier", value: m[0] });
  for (const m of text.matchAll(OP_REFERENCE))
    if (!(placeholderReference(m[1]) && placeholderReference(m[2])))
      found.push({ kind: "password-manager identifier", value: m[0] });
  return found;
}

// Every tracked text file except package-lock.json, which holds dependency URLs and hashes rather than this
// project's text, and this file, whose allowlist necessarily spells out the allowed values.
function trackedTextFiles() {
  const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
  const self = path.relative(root, fileURLToPath(import.meta.url));
  const names = execFileSync("git", ["-C", root, "ls-files", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean);
  const files = [];
  for (const name of names) {
    if (name === "package-lock.json" || name === self) continue;
    let data;
    try {
      data = fs.readFileSync(path.join(root, name));
    } catch {
      continue;
    } // tracked but deleted in the working tree
    if (data.includes(0)) continue; // binary
    files.push({ name, text: data.toString("utf8") });
  }
  return files;
}

test("no tracked text file names a home directory, personal e-mail address, tailnet host, private address or password-manager identifier", () => {
  const files = trackedTextFiles(),
    problems = [];
  assert.ok(files.length > 50, "git ls-files returned too few files to be this repository");
  for (const { name, text } of files)
    for (const { kind, value } of findingsIn(text)) {
      if (ALLOWLIST.some((e) => e.file === name && e.kind === kind && e.values.includes(value))) continue;
      problems.push(`${name}: ${kind}: ${value}`);
    }
  assert.deepEqual(problems, [], "private material in tracked files");
});

// A guard that matches nothing passes silently, so one test plants each class (built from fragments so this file
// holds none of them) and checks that placeholders and allowed addresses stay clear.
test("the guard flags each planted class of private string and accepts placeholders", () => {
  const planted = {
    "home directory path": ["/Users", "alice", "work"].join("/"),
    "personal e-mail address": ["alice", "lab.org"].join("@"),
    "tailnet host name": ["laptop", "tail1234", "ts", "net"].join("."),
    "private IPv4 address": [192, 168, 1, 20].join("."),
    "password-manager identifier": "abcdefghijklmnopqrst" + "234567",
  };
  for (const [kind, value] of Object.entries(planted))
    assert.deepEqual(
      findingsIn(`see ${value} here`).map((f) => f.kind),
      [kind],
      kind,
    );
  assert.deepEqual(
    findingsIn(["op:", "", "abcdvault", "abcditem", "password"].join("/")).map((f) => f.kind),
    ["password-manager identifier"],
  );
  for (const range of [
    [10, 0, 0, 1],
    [172, 16, 0, 1],
    [172, 31, 255, 254],
    [100, 64, 0, 1],
    [169, 254, 169, 254],
  ])
    assert.equal(findingsIn(range.join(".")).length, 1, range.join("."));
  const clean = [
    ["/Users", "example", "x"].join("/"),
    ["admin", "example.invalid"].join("@"),
    ["noreply", "anthropic.com"].join("@"),
    "https://example-mac.tailnet.example",
    [172, 32, 0, 1].join("."),
    [8, 8, 8, 8].join("."),
    [127, 0, 0, 1].join("."),
    [192, 0, 2, 44].join("."),
    "examplevault" + "00000000000001",
    "a".repeat(26),
    ["op:", "", "REPLACE_VAULT_ID", "REPLACE_ITEM_ID", "password"].join("/"),
    "op://${settings.vault_id}/${settings.item_id}/password",
  ];
  for (const value of clean) assert.deepEqual(findingsIn(value), [], value);
});
