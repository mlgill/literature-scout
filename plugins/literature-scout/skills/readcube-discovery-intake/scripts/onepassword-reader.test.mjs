import test from "node:test";
import assert from "node:assert/strict";
import { readOnePasswordCredential } from "./onepassword-reader.mjs";
const config = { op_binary: "/test/op", security_binary: "/test/security", keychain_service: "test-reader" };
const reference = "op://" + "a".repeat(26) + "/" + "b".repeat(26) + "/password";
test("token is passed only to op; ambient credentials and logs never forwarded", () => {
  const calls = [];
  const run = (...args) => {
    calls.push(args);
    return { status: 0, stdout: calls.length === 1 ? "ops_synthetic" : "synthetic-password" };
  };
  assert.equal(
    readOnePasswordCredential(
      reference,
      run,
      { USER: "fixture", PATH: "/test", OP_SERVICE_ACCOUNT_TOKEN: "wrong", AWS_SECRET_ACCESS_KEY: "wrong" },
      config,
    ),
    "synthetic-password",
  );
  assert.deepEqual(calls[0][2].env, { USER: "fixture", PATH: "/test" });
  assert.deepEqual(calls[1][2].env, { USER: "fixture", PATH: "/test", OP_SERVICE_ACCOUNT_TOKEN: "ops_synthetic" });
  assert.deepEqual(calls[1][1], ["read", reference]);
  assert.ok(calls.every((c) => !Object.hasOwn(c[2], "timeout")));
});
test("Keychain denial stops before op without leaking diagnostics", () => {
  let calls = 0;
  assert.throws(
    () =>
      readOnePasswordCredential(
        reference,
        () => {
          calls++;
          return { status: 1, stdout: "sensitive", stderr: "sensitive" };
        },
        { USER: "fixture" },
        config,
      ),
    /^Error: credential_read_unavailable: credential_reader\.keychain_service$/,
  );
  assert.equal(calls, 1);
});
test("a hex-encoded Keychain token is decoded before use; a non-token Keychain value is refused", () => {
  let calls = 0;
  assert.equal(
    readOnePasswordCredential(
      reference,
      () => ({ status: 0, stdout: ++calls === 1 ? Buffer.from("ops_fixture").toString("hex") : "value" }),
      { USER: "fixture" },
      config,
    ),
    "value",
  );
  assert.throws(
    () => readOnePasswordCredential(reference, () => ({ status: 0, stdout: "invalid" }), { USER: "fixture" }, config),
    /service_account_token/,
  );
});
test("a missing or blank Keychain entry name stops before any command runs and names the setting, with no built-in name", () => {
  for (const keychain_service of [undefined, "", " "]) {
    let calls = 0;
    assert.throws(
      () =>
        readOnePasswordCredential(
          reference,
          () => {
            calls++;
            return { status: 0, stdout: "ops_fixture" };
          },
          { USER: "fixture" },
          { ...config, keychain_service },
        ),
      /^Error: credential_setting_missing: credential_reader\.keychain_service$/,
    );
    assert.equal(calls, 0);
  }
});
