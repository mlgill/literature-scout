# Agent internet-access hierarchy

Use the least complex supported method that can establish the authorized result.
The invoking user's instructions and documented workflow-specific browser,
authentication and approval restrictions take precedence. Pass this reference and
those exceptions to delegated agents. Choose access separately from permission to
perform an external write.

1. Supported API, MCP or native CLI.
2. Headless Playwright for public pages or an already authorized session, including
   a dedicated persistent automation profile. Try the exact authorized read first.
3. Headless Playwright with just-in-time credentials through the explicitly
   configured credential reader, with secrets kept in process memory.
4. Browser-only control of existing authenticated Chrome, reusing the intended
   profile and its installed credential extension. Existing Chrome remains visible;
   it does not become a headless browser. Use a supported browser-extension/CDP
   connection, never a second process pointed at its live profile or a copied profile.
5. A separately configured browser with 1Password when existing Chrome cannot
   serve the operation. Its setup and authorization are independent. Extension
   support or password retrieval does not prove unattended passkey support.
6. Full desktop control for native dialogs or app-only actions, under the invoking
   workflow's Computer Use authorization and preflight.

Skip irrelevant levels. A rendered-page requirement does not justify retrieving a
password, and a public page does not require authentication just to advance tiers.
An existing authenticated browser is not evidence that a supported API or headless
method cannot work. Prior verified capability evidence can establish inapplicability;
do not repeat known unsupported calls to manufacture a failure at every level.

## Diagnose before escalating

Before escalating, distinguish a runner, configuration or credential-integration
defect from a genuine service capability or authentication gap. Attempt a safe,
supported repair within the authorized scope of the simpler method, then verify
that method again. For example, `ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING` while a
Playwright CLI VM imports a local credential helper identifies a runner integration
failure; it does not prove that headless browsing or the site's login is unsupported.
Use a supported runner integration that keeps credentials in memory.

Do not work around the error by embedding secrets in tool prompts, command arguments,
persisted files, traces or logs, or by weakening security settings. Escalate after an
observed service capability/authentication gap or an unsuccessful reasonable repair,
with evidence of why the simpler method cannot obtain the result. Do not repeat the
same failed repair without new evidence or turn a lookup into an unbounded project.

An explicit tool or platform access denial is a separate boundary from a provider
error. Follow its stop instruction; do not switch browsers, native surfaces, proxies
or extensions to route around it. Continue independent permitted work. A later attempt
needs evidence that the restriction was lifted or an explicitly allowed route.

For difficult behavior, consult the [troubleshooting techniques](browser-access-tricks.md)
and matching [sanitized website case](browser-access-cases.md). A headed or native
diagnostic can reveal a repair that lets the final workflow return to headless.
Historical fixes are leads to verify, not a claim about all sites or current versions.

## Separate authentication milestones

Credential retrieval, accepted input, a completed click, MFA, authenticated access,
and the requested provider result are separate observations. A working vault reader
proves only credential retrieval. Verify sign-in with a minimal authenticated read,
then verify the actual intended result before reporting success.

If interaction appears ineffective, inspect fresh controls, frame/target alignment,
visibility, enabled state and hit testing. Test trusted input with a blank field and
compare a neutral local page before retrieving a password. Use sanitized navigation,
event and response categories to identify where the flow stopped. Do not infer a
rejected password or anti-automation barrier, repeatedly submit credentials, or use
synthetic submission to bypass an unexplained input failure. Keep request bodies,
credential values and raw authentication URLs out of diagnostics.

Change one relevant variable at a time. A failed native inspection does not prove
the browser crashed; check ordinary browser automation. Record symptom, checks,
established cause versus inference, repair, verification and remaining limits.
Add reusable lessons to the technique guide and specific dated evidence to the case.

## Dedicated remembered sessions

Use an authorized site/account-specific automation profile when retaining a session
reduces repeated login. Make new retention explicit to the user and keep it within
the authorized task. Use `launchPersistentContext(userDataDir, options)` with an
explicit private directory and the workflow's tested launcher. A successful browser
variant for one website does not select the launcher for another.

Treat the profile as sensitive authentication state: current-user ownership, mode
`0700`, outside repositories, shared/synced output, diagnostics and deployment.
Retain only the intended site/account profile. Do not copy personal Chrome or Edge
data, print cookies, export `storageState`, save passwords or OTP material, or copy
an authenticated profile to another computer. Browser-managed session cookies are
the deliberate retained state; a separate profile does not inherit an extension's
passkeys or authorization.

Serialize profile ownership. Close the context normally so state can flush. Never
remove locks, reset a profile or kill another owner to recover access. Use normal
authorized login only when the saved session needs it. Remember-device selections
and MFA remain subject to their actual authorization; a chat-specific approval
does not grant access to other accounts or chats.

To verify retention, first read the exact authorized page, then close the browser
and controlling process. Start a new process with the same profile and read that
page without calling credential helpers. Distinguish fresh-process reuse from
same-session navigation, reboot persistence, long-term expiry and a scheduled run.
Expired or revoked sessions return to normal approval handling. Retention is not
an MFA bypass or an indefinite-login guarantee.

## Opening URL lists with macOS Shortcuts

If the invoking setup provides a `Website URL List` Shortcut, it is a browser-only
helper for the existing personal Chrome step of this hierarchy. Calling it through
the native Shortcuts runner does not make the underlying browser work an API operation
or override a browser session that the invoking workflow requires.
Use it when that access level is applicable and Chrome is already running with the
approved profile. It validates comma-delimited HTTP(S) URLs, rejects embedded
credentials and script URLs, removes exact duplicates, opens one new owned window
and waits for each tab's native loading state. It does not execute page JavaScript
or perform a save action. The window remains open, including after an error.

The result is schema-1 JSON with `windowId` and ordered `tabs`; each tab contains
`id`, `requestedURL` and its final `url`. A separate workflow Shortcut can invoke
it with the native **Run Shortcut** action, then apply its own explicitly authorized
operation. Before acting, that caller must freshly verify the exact window, ordered
tab IDs and current URLs from the receipt; never substitute the frontmost window.
Any save, verification, pacing and closing of the owned window belong to that caller.
A load-complete receipt proves navigation, not a saved recipe or other remote write.
Do not replay a partially completed save batch without reconciling its result.

Both browser loading and workflow completion wait without a custom deadline; the
user can cancel a stuck Shortcut. Keep user-only authentication gates intact.
After a Shortcuts prompt closes on completion or cancellation, do not call
`getAXState()` on or rebind with `cua.getApp()` the dismissed
`com.apple.WorkflowKit.ShortcutsViewService` host. Inspect the main Shortcuts app
(`com.apple.shortcuts`) or the runner's result. This does not restrict a subsequent
prompt that is still visible. If an XPC-opening error occurs, check whether the
preceding action completed before retrying. Remove this workaround only after the
separate Cancel/Done and subsequent-state-read reproductions pass without opening
the XPC bundle or displaying a macOS alert.

## Workflow exceptions and stopping conditions

Read the invoking workflow's access restrictions before operating. For example,
if a managed computer is being used, the following may be required: use the
browser profile that already holds the organization's single sign-on session, not
another browser, a browser launched by automation, or a copied profile. An extension
workflow may require its configured Chrome profile. If that required browser is
unavailable, stop that operation instead of substituting another browser. A
scheduled workflow's prohibition on interactive access applies to that workflow;
it is not a universal prohibition on another authorized headless operation.

Stop at CAPTCHA, MFA approval, biometrics, device unlock or other user-only security
gates. Do not weaken sandboxing, TLS or account security. Keep domain-bound passkeys
inside their legitimate credential-provider flow; never export keys or substitute
a virtual test authenticator. Password retrieval and headless extension support
do not establish that passkey selection or approval is unattended.

Preserve each workflow's retry limits, original attempt timestamps, uncertain-write
evidence and no-replay protections. Changing access methods does not reset a retry
clock. Record the exact target, applicable methods attempted, observed blocker and
condition that makes another attempt useful. Missing information is not permission
to guess a result, and a changed access path is not permission to replay a write.

Sources: [Playwright existing-browser connection](https://playwright.dev/mcp/configuration/browser-extension),
[1Password passkeys](https://support.1password.com/save-use-passkeys/),
[Playwright extension support](https://playwright.dev/docs/chrome-extensions),
[Playwright persistent contexts](https://playwright.dev/docs/api/class-browsertype#browser-type-launch-persistent-context).
