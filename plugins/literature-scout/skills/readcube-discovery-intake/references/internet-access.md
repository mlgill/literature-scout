# Internet access for ReadCube workflows

Read the bundled [shared access hierarchy](agent-access/references/browser-access.md)
before internet-service work. Its troubleshooting and case links are included in
this installation. This is the browser-only payload from the immutable
`mlgill/mlgill-agent-plugins` commit in [source.json](agent-access/source.json), not a link
to a mutable plugin cache or a separate maintenance installation.

Apply these local workflow restrictions on top of the shared guidance:

- On the managed computer, any work requiring the existing institutional SSO-authenticated
  session uses its existing Microsoft Edge profile only. Do not substitute Chrome,
  a Playwright-launched browser, or a copied profile. If that Edge session is
  unavailable, stop and report it. This does not change public API/direct-download
  access that needs no institutional session.
- Use the skill's bundled credential reader with the computer's explicit native
  binary paths and existing `readcube-vault-reader` Keychain entry.
  Installation and offline verification never retrieve or create credentials.
- Desktop control remains a last resort for authorized paper downloads. Other
  writes, purchases, human authentication gates and scheduling retain their own
  authorization requirements. A browser escalation supplies no additional write
  permission.

Pass the shared reference and these restrictions into delegated research work.
