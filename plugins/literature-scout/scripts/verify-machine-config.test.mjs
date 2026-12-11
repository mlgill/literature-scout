import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { readMachineConfig, validateMachineConfig } from "./verify-machine-config.mjs";
import { resolveWorkflowRequest } from "../skills/readcube-discovery-intake/scripts/workflow-request.mjs";
const example = fileURLToPath(new URL("../config/example-mac", import.meta.url));
test("the example Mac config validates, resolves a discovery request and never allows an unconfirmed purchase", () => {
  const config = readMachineConfig(example);
  const before = JSON.stringify(config);
  const resolved = resolveWorkflowRequest(config.workflow, { kind: "discovery" }, "2026-10-07");
  assert.deepEqual(resolved.effective.metadata, config.workflow.composition.metadata);
  assert.equal(JSON.stringify(config), before);
  assert.equal(config.workflow.acquisition.allow_paid_acquisition, false);
  assert.equal(config.workflow.acquisition.require_purchase_confirmation, true);
});
test("a token, key or password pasted into a machine config is rejected", () => {
  for (const value of ["ops_synthetic_fixture", "Bearer synthetic", "-----BEGIN PRIVATE KEY-----", "eyJabc.def.ghi"]) {
    const c = readMachineConfig(example);
    c.provision.workflow_title = value;
    assert.throws(() => validateMachineConfig(c), /secret_material/);
  }
  const c = readMachineConfig(example);
  c.workflow.workflow_state.storage.password = "synthetic-test-secret";
  assert.throws(() => validateMachineConfig(c));
});
