# Internet access for ReadCube workflows

Read the bundled [shared access hierarchy](agent-access/references/browser-access.md)
before internet-service work. Its troubleshooting and case links are included in
this installation. This is the browser-only payload whose file hashes are recorded in
[source.json](agent-access/source.json), not a link to a mutable plugin cache or a
separate maintenance installation.

Apply these local workflow restrictions on top of the shared guidance:

- If a managed computer is being used, the following may be required: any work
  that needs the organization's single sign-on session uses only the browser
  profile that already holds that session. Do not substitute another browser, a
  browser launched by automation, or a copied profile. If that session is
  unavailable, stop and report it. This does not change public API/direct-download
  access that needs no single sign-on session.
- Use the skill's bundled credential reader with the computer's explicit native
  binary paths and the existing Keychain entry named by
  `credential_reader.keychain_service`.
  Installation and offline verification never retrieve or create credentials.
- Desktop control remains a last resort for authorized paper downloads. Other
  writes, purchases, human authentication gates and scheduling retain their own
  authorization requirements. A browser escalation supplies no additional write
  permission.

Pass the shared reference and these restrictions into delegated research work.
