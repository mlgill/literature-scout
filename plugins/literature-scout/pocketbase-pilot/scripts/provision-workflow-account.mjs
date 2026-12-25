// Explicit local provisioning only. No credential values are written to disk or output.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

let email, base;
const authCollection = "discovery_workflows";
const check = (value, stage) => {
  if (!value) throw new Error(stage);
};
export function validateProvisionConfig(config) {
  check(config?.schema_version === 1, "provision_config_required");

  check(
    config.credentials === "environment" && Object.keys(config).length === 5 && Object.hasOwn(config, "tailnet_url"),
    "invalid_provision_settings",
  );
  check(
    typeof config.email === "string" && /^[^\s@]+@[^\s@]+$/.test(config.email),
    "explicit_account_identity_required",
  );
  const local = new URL(config.base_url);
  check(
    local.protocol === "http:" &&
      ["127.0.0.1", "localhost"].includes(local.hostname) &&
      local.origin === config.base_url,
    "loopback_provisioning_required",
  );
  check(
    config.tailnet_url === null ||
      (typeof config.tailnet_url === "string" &&
        new URL(config.tailnet_url).protocol === "https:" &&
        new URL(config.tailnet_url).origin === config.tailnet_url),
    "explicit_tailnet_url_or_null_required",
  );
  return config;
}
async function api(route, method, body, token, stage) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = token;
  let response;
  try {
    response = await fetch(`${base}${route}`, {
      method,
      headers,
      redirect: "error",
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    throw new Error(`${stage}_network_outcome_unverified`);
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`${stage}_http_${response.status}`);
  }
  try {
    return await response.json();
  } catch {
    throw new Error(`${stage}_response_unverified`);
  }
}

async function main() {
  check(
    process.argv.length === 4 && process.argv[2] === "provision-local" && path.isAbsolute(process.argv[3]),
    "explicit_provision_local_config_required",
  );
  const config = validateProvisionConfig(JSON.parse(fs.readFileSync(process.argv[3], "utf8")));
  ({ email, base_url: base } = config);
  const adminPassword = process.env.SCOUT_POCKETBASE_ADMIN_PASSWORD;
  const password = process.env.SCOUT_POCKETBASE_PASSWORD;
  check(adminPassword, "admin_password_required");
  check(password, "workflow_password_required");
  check(password !== adminPassword, "separate_workflow_password_required");
  check(password.length >= 32 && Buffer.byteLength(password) <= 72, "workflow_password_invalid");
  const admin = await api(
    "/api/collections/_superusers/auth-with-password",
    "POST",
    {
      identity: email,
      password: adminPassword,
    },
    null,
    "admin_auth",
  );
  check(typeof admin.token === "string" && admin.token.length > 0, "admin_auth_unverified");
  const collection = await api(
    `/api/collections/${authCollection}`,
    "GET",
    undefined,
    admin.token,
    "auth_collection_preflight",
  );
  check(collection.type === "auth" && collection.name === authCollection, "unexpected_auth_collection");
  check(
    ["listRule", "viewRule", "createRule", "updateRule", "deleteRule"].every((name) => collection[name] === null),
    "auth_collection_rules_not_locked",
  );
  check(collection.manageRule === null && collection.authRule === "active = true", "auth_collection_policy_drift");
  check(
    collection.passwordAuth?.enabled === true &&
      JSON.stringify(collection.passwordAuth.identityFields) === '["email"]' &&
      collection.oauth2?.enabled === false &&
      collection.otp?.enabled === false,
    "auth_collection_mechanism_drift",
  );
  const users = await api(
    `/api/collections/${authCollection}/records?perPage=100`,
    "GET",
    undefined,
    admin.token,
    "account_preflight",
  );
  check(Array.isArray(users.items) && users.totalItems === users.items.length, "incomplete_account_preflight");
  check(
    users.items.length === 0 ||
      (users.items.length === 1 && users.items[0].email === email && users.items[0].active === true),
    "unexpected_existing_workflow_account",
  );

  if (users.items.length === 0) {
    const created = await api(
      `/api/collections/${authCollection}/records`,
      "POST",
      {
        email,
        password,
        passwordConfirm: password,
        active: true,
      },
      admin.token,
      "workflow_account_create",
    );
    check(
      created.email === email && created.active === true && typeof created.id === "string",
      "workflow_account_create_unverified",
    );
    console.log(JSON.stringify({ stage: "workflow_account_created", record_id: created.id }));
  }
  const login = await api(
    `/api/collections/${authCollection}/auth-with-password`,
    "POST",
    {
      identity: email,
      password,
    },
    null,
    "workflow_auth",
  );
  check(
    login.record?.collectionName === authCollection && login.record.email === email && login.record.active === true,
    "workflow_auth_identity_mismatch",
  );
  const snapshot = await api("/api/readcube/workflow/snapshot", "GET", undefined, login.token, "workflow_snapshot");
  check(snapshot.schema_version === 1 && snapshot.head, "workflow_snapshot_unverified");
  console.log(
    JSON.stringify({
      result: "verified",
      auth_collection: authCollection,
      record_id: login.record.id,
      head: snapshot.head,
    }),
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href)
  main().catch((error) => {
    const message =
      error instanceof Error && /^[a-z0-9_]+$/.test(error.message) ? error.message : "provisioning_failed";
    console.error(message);
    process.exitCode = 1;
  });
