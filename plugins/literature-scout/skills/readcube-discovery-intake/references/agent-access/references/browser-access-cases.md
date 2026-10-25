# Sanitized website-access cases

Use these dated observations with the [access hierarchy](browser-access.md) and
[troubleshooting techniques](browser-access-tricks.md). They preserve reproducible
technical lessons, not account settings, personal transactions, profile paths or
current service guarantees. Recheck the relevant evidence before reusing a workaround.

## Amazon: password input and browser variants

**Observed October 2026.** A genuine password control was visible and unobstructed,
but full Chrome received no early trusted-input events. A neutral local form worked.
In a headed reproduction, an optional passkey QR dialog intercepted input; its normal
Cancel control restored events. Native inspection of a headless browser failed even
on a neutral page while Playwright remained usable, distinguishing inspection from
browser failure. The internal cause of the headless input problem remained uncertain.

An unrelated `ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING` failure was repaired by moving
credential-helper imports from the CLI VM into ordinary Node Playwright. The matching
Chromium Headless Shell then accepted normal input. An authorized persistent profile
passed fresh-process read verification without credential retrieval. No cookies were
copied from personal Chrome and no WebAuthn or OS security setting was disabled.

**Apply:** [T2 input proof](browser-access-tricks.md#t2-prove-input-reached-the-intended-control),
[T3 runner repair](browser-access-tricks.md#t3-separate-runner-and-inspection-defects-from-site-behavior),
[T5 browser variants](browser-access-tricks.md#t5-compare-supported-browser-variants),
[T9 retained sessions](browser-access-tricks.md#t9-retain-and-prove-the-authorized-session).
Use the invoking workflow's approved launcher/profile and normal approval gates.
This evidence does not establish universal Shell compatibility or indefinite login.

## Embedded scheduling widgets: stale frames and offscreen controls

**Observed October 2026.** An embedded scheduling application's iframe appeared
after the wrapper's initial document navigation. Stored frame IDs and long text
locators went stale. A wrapper's Close control had dimensions but was above the
viewport and had no center hit target. Opening the actual current iframe source
as a top-level provider page allowed ordinary navigation and an account read.

A separate runner lacked the Node import support needed for the credential helper;
ordinary Node Playwright repaired that integration without changing access tier.
The account page provided sign-in verification without starting a transaction.

**Apply:** [T3 runner repair](browser-access-tricks.md#t3-separate-runner-and-inspection-defects-from-site-behavior),
[T11 embedded readiness](browser-access-tricks.md#t11-separate-wrapper-layout-from-embedded-app-readiness).
Derive the provider destination from the live page. Some widgets require their
embedding context; a direct-page success elsewhere does not waive that requirement.

## American Express: inspection support differs by operation

**Observed July and October 2026.** A snapshot API raised
`incrementalAriaSnapshot is not a function` while the authenticated page remained
usable. Supported targeted inspection and current numbered pagination controls
provided an alternative in the same browser. A later public login-page check did
not reproduce that exception: snapshots and semantic locators worked, while
`page.evaluate` reported `eval is disabled`. A neutral-page control helped isolate
the restriction without replacing page functions or weakening browser security.

A credential submission without independent authenticated proof remained unresolved.
It did not establish password rejection or a universal headless prohibition. Missing
provider-response evidence was not a reason to repeat credential submission. Profile
extensions can also trigger account actions on navigation; check their known behavior
before choosing an authenticated-profile fallback for a read-only task.

**Apply:** [T3 inspection alternatives](browser-access-tricks.md#t3-separate-runner-and-inspection-defects-from-site-behavior),
[T12 outcome evidence](browser-access-tricks.md#t12-prepare-sanitized-outcome-evidence-before-login),
[T13 extension side effects](browser-access-tricks.md#t13-check-known-extension-side-effects-before-profile-fallback).
Public-page success does not validate authenticated-page inspection or login.

## FreshDirect: native transport and request mediation

**Observed October 2026.** A normal browser login worked while automated variants
showed HTTP/2 errors, failed fetches or LoginInit 403. A controlled, explicitly
authorized comparison established one successful configuration using the installed
browser and its natural headed user-agent; it did not establish the site's internal
cause. A native input API reporting success had not proved the form received input.

Native browser success differed from an all-mediated request path. A guarded native
transport repair needed browser-enforced tests for redirects, frames, workers,
compressed documents and header preservation. The official client also used the
literal string `undefined` for one unused field: a narrow source-grounded sentinel
correction was distinct from accepting a real token-bearing login route.

Fresh-process authenticated reads succeeded without credential retrieval, while
separate fresh-login trials remained intermittent. Keep both observations. A known
retained session does not prove reliable renewal or authorize repeated login trials.

**Apply:** [T1 controlled comparisons](browser-access-tricks.md#t1-build-a-small-comparison-table),
[T6 compatibility experiments](browser-access-tricks.md#t6-test-automation-indicator-compatibility-deliberately),
[T8 transport boundaries](browser-access-tricks.md#t8-compare-native-browser-networking-with-request-mediation),
[T14 strict contracts](browser-access-tricks.md#t14-revalidate-strict-request-contracts-when-the-client-changes).
Shopping behavior and personal provider configuration are outside this case.

## Tool denial and provider error envelopes

**Observed October 2026.** A tool-level access denial and an application's own login
error are different boundaries. Switching browser surfaces cannot override a tool's
explicit stop instruction. Separately, HTTP 200 may carry an application-level error,
so success must be established from the provider's documented response envelope.

**Apply:** [T15 access denials](browser-access-tricks.md#t15-distinguish-service-failures-from-tool-access-denials),
[T16 response envelopes](browser-access-tricks.md#t16-classify-the-provider-envelope-before-retrying-authentication).
Classify before retrying. Changed connectivity does not authorize bypassing a gate
or repeating credentials after an unresolved result.
