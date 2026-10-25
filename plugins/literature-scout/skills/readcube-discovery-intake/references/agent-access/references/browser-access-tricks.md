# Browser troubleshooting bag of tricks

Use with the [access hierarchy](browser-access.md) and matching dated
[website case](browser-access-cases.md). This is a diagnostic menu, not a launch
configuration to apply wholesale. Prefer a supported API first; when a browser
is needed, aim for verified headless Playwright. A temporary move to headed or
native control can reveal a repair that lets the final workflow return headless.
Respect workflow exceptions and actual user-only security gates.

## Use the playbook on a new or changed website

1. Define the exact intended read or action and its success evidence. Discover
   supported connectors/APIs before choosing a browser. Keep write approval
   separate from access diagnostics.
2. For a known site, read its dated case and test the last successful method with
   a harmless read. For a new site, start at the first applicable hierarchy tier.
   A saved selector or old error is a hypothesis until observed again.
3. Classify the current failure: configuration, runner, inspection, targeting or
   input, authentication/user gate, networking, provider schema, or an explicit
   tool/platform access denial. Select the
   technique below that distinguishes those explanations with the least access.
4. Run a bounded comparison and record what changed. Preserve the working route.
   After diagnostic escalation, retest the simpler method before making the
   more complex browser the permanent workflow.
5. Verify the actual intended result through the final runner or adapter. Update
   the site's case and promote only the reusable part into this playbook.

For every new technique, record **trigger → discriminating check → repair →
success evidence → limit**. A version-specific flag or selector belongs in the
dated case; the decision about when to try it belongs here. When a site changes,
append the new observation and mark what it supersedes instead of silently
rewriting a past success as a current guarantee.

## T1. Build a small comparison table

Record browser/runtime version, full Chrome versus Headless Shell, headed versus
headless, profile, transport, changed option, credential reads, provider result
and cleanup. Change one relevant variable at a time. Start with public or blank
controls. Preserve a successful configuration while testing alternatives in
separate authorized temporary profiles. A 403, HTTP/2 error or failed snapshot
does not by itself identify bot detection, bad credentials or a headless ban.

Persist while each experiment tests a new plausible explanation. After an
unchanged failure, choose a discriminating comparison or record the gap; do not
repeat login submissions or expand into an open-ended browser framework.

## T2. Prove input reached the intended control

Refresh page/frame/target, visibility, enabled state, editability, focus and hit
target. Before retrieving a secret, test a blank control and a neutral local
form. Check DOM input events and whether a nonsecret test value survives blur.
A successful fill, AXSetValue, AXPress or click call does not prove the app
accepted the value or sent a request. Correlate the normal action with its actual
provider response before classifying login failure.

## T3. Separate runner and inspection defects from site behavior

Repair unsupported imports or runner configuration in the same access tier.
For example, move a helper import out of a restricted CLI VM into ordinary Node
Playwright while keeping credentials in memory. If one snapshot API fails,
try another supported inspection method on the same authorized page. Compare
native inspection against a neutral page before calling a timeout a browser crash.

If page evaluation itself fails, compare that exact operation on a neutral local
page in the same runtime. Independently test documented snapshots, semantic
locators and a harmless nonsecret interaction. Amex's current `eval is disabled`
was compatible with working snapshots and locators. Use the supported alternative;
do not replace evaluation functions or disable page security. Success on a public
login page does not validate the same operation on authenticated activity pages.

## T4. Inspect native dialogs and browser ownership

An optional passkey chooser or QR dialog can intercept input. With authorized
native access and a valid Computer Use lease, inspect the actual owned process
and use its normal Cancel control where appropriate. Browser name alone may pick
the wrong installation or process. Verify ownership; do not guess window IDs or
drive another profile. Native inspection can diagnose a problem without making
desktop control necessary for routine work. Preserve real approval requirements.

## T5. Compare supported browser variants

Full Chrome headless and Chromium Headless Shell can behave differently. Test
the current runtime's matching shell versus installed Chrome when evidence points
to a browser-specific problem. Keep the smallest verified launcher. Do not pin a
random old cached binary, disable sandboxing or TLS checks, or assume the Amazon
shell solution applies to FreshDirect. Return to headless after a headed success
and verify the intended read independently.

## T6. Test automation-indicator compatibility deliberately

Changing automation indicators is an available troubleshooting technique where
authorized. FreshDirect's tested minimal change was
`--disable-blink-features=AutomationControlled`. Headless operation also needed
the natural headed user-agent string for the installed Mac Chrome version.
Derive that value from the current browser; preserve its platform and version
rather than copying a stale string. Test the flag and UA as separate variables.

Do not begin by stacking webdriver, languages, plugin-list and fingerprint
overrides. Use the smallest change supported by a controlled result. Record the
authorization and outcome. This technique does not authorize CAPTCHA solving,
MFA bypass, invented challenge tokens or weakened browser security. FreshDirect's
success establishes a compatibility fix, not the site's internal cause.

## T7. Inspect working third-party implementations

Read current public source at a recorded revision, focusing on launch options,
browser choice, profiles, navigation, authentication and transport. Use it to
generate targeted comparisons. A README claim, manual headed login, cookie-file
loader or placeholder endpoint does not establish unattended authentication.
Do not import cookies, fabricated data, insecure settings or a broad stealth
bundle merely because another implementation's launcher works.

## T8. Compare native browser networking with request mediation

Routing through `route.fetch` and fulfilling the result can change the effective
transport or login flow even when the visible browser is identical. Distinguish
native-browser success from success through the actual adapter. Compare sanitized
operation names/statuses, never secrets, tokens or full authentication payloads.
A difference does not alone prove TLS fingerprinting; CAPTCHA readiness and
request sequencing can also differ. When testing readiness, wait for a source-
grounded normal event rather than adding a fixed sleep. A 201 security response
or 200 preliminary login request is not proof that the next request will succeed.

Verify transport guards before live use. Redirect handling, new targets, frames,
workers, WebSockets and guard detachment need real browser tests with destination
receipt counts. A main page test or rejected promise cannot establish coverage
of every request. Keep failed security experiments outside production rather
than weakening a guard to make login pass. A single successful guarded bootstrap may coexist
with intermittent fresh-login failures. Record both outcomes; it does not establish
dependable renewal.

When rewriting a response, test actual browser enforcement rather than assuming
that an accepted protocol call applied the headers. Use inert local probes and
zero outbound-request assertions. If a body is decoded and reissued, preserve
existing policies and remove obsolete encoding/length headers. Exercise both
HTTP/2 behavior and compressed documents before applying that repair to a live
site. A main-frame guard may not cover embedded targets; either prove their
coverage or route them through a separately verified transport.

## T9. Retain and prove the authorized session

Use a private site/account-specific persistent profile only with explicit
retention authorization, one owner and normal shutdown. Try it before retrieving
credentials. Never copy personal browser data or export cookies/storageState.
Close both browser and controller, then start a fresh process and verify the
exact intended read with the credential helper absent or configured to fail.
Repeat through the actual MCP/adapter. Keep fresh-process reuse separate from
reboot persistence, expiry/renewal and completed scheduled execution.

## T10. Define success and write down the stopping point

Distinguish credential retrieval, accepted input, email stage, password stage,
MFA, signed-in proof, intended read, retained-session reuse and production
integration. Prefer a fresh minimal provider status plus the intended read;
an account name or remembered email alone is insufficient. Record the date,
verified configuration, failed alternatives, remaining gap and evidence that
would justify another attempt. Stop at the best verified authorized tier when a
real capability or user-only gate prevents going lower.

Website cases should link to these technique IDs and retain their specific
symptoms, tested configuration, outcome and limits. Preserve unsuccessful results
that prevent repeating costly or unsafe experiments.

## T11. Separate wrapper layout from embedded app readiness

**Trigger:** Document navigation succeeds but app controls are initially absent,
or a normal click waits despite a matching control. **Check:** Reinspect current
iframe metadata and wait for an observed semantic app control. Inspect viewport
intersection and center hit testing as well as element dimensions; an offscreen
control may still have a nonzero rectangle.

**Repair:** Use ordinary scrolling/layout correction or compare the exact current
iframe src/provider link as a top-level page in the same authorized browser.
Discover that destination from the live site; never invent endpoints or retain a
transient widget/session identifier as permanent. Use current frame locators and
semantic readiness instead of fixed sleeps, forced clicks or removing overlays.

**Proof:** A normal harmless navigation renders the expected new state, followed
by the intended read. Prefer an account-read entry such as My Account over starting
a transaction merely to reach login. **Limit:** Some providers require embedding
or referral/session context. If direct access fails, diagnose that gap and return
to the supported embedded flow. New frames, origins, overlays or viewport changes
invalidate old targeting assumptions; a ready widget does not establish login.

## T12. Prepare sanitized outcome evidence before login

**Trigger:** A credential helper can report submitted without establishing sign-in.
**Check:** Before the authorized normal submission, register response/failure
listeners and prepare an in-memory classifier for the expected signed-in state,
verification/error UI, known operations and HTTP status categories. Confirm the
form first; when input is doubtful, test a nonsecret value and its survival on blur.

**Repair:** Retain only bounded booleans, counts and allowlisted categories until
the outcome is classified, then close normally. Do not capture bodies, credentials,
tokens, headers, raw authentication URLs, identities or financial rows in logs.
**Proof:** Independent authentication evidence plus the exact intended read.
**Limit:** If the browser is already closed and response evidence is missing,
record the uncertainty; do not replay credentials solely to obtain better logs.
Changed flows need a new classifier, not an automatic retry of the old submission.

## T13. Check known extension side effects before profile fallback

**Trigger:** A proposed move to an existing personal browser has a known relevant
extension that may act automatically on login. **Check:** Determine whether its
current behavior is compatible with the authorized scope. Historical auto-enrollment
settings are a reason to check, not proof that they are still enabled.

**Repair:** Use a safe already-authenticated read, an authorized independent
browser, or pause the affected login boundary. Do not silently change extensions
or trigger account writes to obtain a read. **Proof:** The intended read succeeds
on a surface whose behavior fits the task. **Limit:** Reassess when the profile,
extension version/settings or task authorization changes. This applies to known
side effects, not a universal extension audit before ordinary browsing.

## T14. Revalidate strict request contracts when the client changes

**Trigger:** The legitimate UI reaches the next stage, but a local request guard
rejects its operation or fields. **Check:** Distinguish a local policy rejection
from a provider HTTP denial. Compare sanitized operation/field names with the
current provider's public client source. Missing, null, empty and literal sentinel
values can have different meanings; do not infer their shape from field names.

**Repair:** Adjust only the source-grounded normal-flow shape, with tests rejecting
unexpected fields, alternate identities, real security tokens and replay. Preserve
the verified stage and same-origin destination checks. Never loosen the whole
allowlist or construct authentication/security tokens to make a request pass.
**Proof:** The normal UI request passes the guard once, the provider accepts it,
and a fresh independent query verifies the intended state. **Limit:** Changed
bundles, operations or authentication modes require a fresh check; source evidence
alone does not prove the real provider flow works.

## T15. Distinguish service failures from tool access denials

**Trigger:** A provider displays an access error, or a tool explicitly refuses an
operation. **Check:** Identify which layer emitted the message and retain its
sanitized wording and scope. A provider robot block, an unavailable browser
connector and a tool URL denial are different observations.

**Repair:** Follow an explicit tool/platform stop instruction. Do not route the
denied operation through another browser, native surface, proxy or extension.
Continue independent permitted checks. **Proof:** Resumption requires evidence
that the restriction was lifted or an explicitly allowed route. **Limit:** User
authorization for the task and a valid desktop lease do not override the tool's
restriction. Do not label a tool restriction as a permanent provider limitation.

## T16. Classify the provider envelope before retrying authentication

**Trigger:** A client reports a schema/parsing error during login. **Check:** In
the existing approved client, inspect only HTTP status, top-level response shape
and allowlisted error fields, sanitizing identities and opaque values. HTTP 200
can contain a provider error rather than the expected success result.

**Repair:** Honor a provider cooldown and avoid repeated client starts that each
authenticate. After the requested wait, make a single deliberate read-only retry
within existing limits; do not add silent retries or change credentials based on
the parser error alone. **Proof:** Successful authentication followed by the exact
intended read in the same session. **Limit:** Never log raw response bodies, tokens,
credentials or auth URLs. A successful retry establishes recovery at that time,
not dependable future renewal or a repaired client error handler.
