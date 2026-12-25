// Explicit local provisioning only. No credential values are written to disk or output.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

let vault, adminItem, title, email, base, opBinary, tailnet;
const authCollection = "discovery_workflows";
const check = (value, stage) => {
  if (!value) throw new Error(stage);
};
export function validateProvisionConfig(config) {
  check(config?.schema_version === 1, "provision_config_required");
  if (Object.hasOwn(config, "credentials")) {
    check(
      config.credentials === "environment" && Object.keys(config).length === 5 && Object.hasOwn(config, "tailnet_url"),
      "invalid_provision_settings",
    );
  } else {
    check(
      typeof config.workflow_title === "string" && config.workflow_title.trim(),
      "explicit_account_identity_required",
    );
    for (const key of ["vault_id", "admin_item_id"])
      check(
        typeof config[key] === "string" && /^[a-z0-9]{26}$/.test(config[key]),
        "explicit_vault_references_required",
      );
    check(typeof config.op_binary === "string" && path.isAbsolute(config.op_binary), "absolute_op_binary_required");
  }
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
const safeEnvironment = {};
for (const name of ["PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "TERM", "TMPDIR"]) {
  if (Object.hasOwn(process.env, name)) safeEnvironment[name] = process.env[name];
}
function op(args, input, stage) {
  const result = spawnSync(opBinary, args, {
    input,
    encoding: "utf8",
    env: safeEnvironment,
    stdio: ["pipe", "pipe", "pipe"],
  });
  check(!result.error && result.status === 0, stage);
  try {
    return JSON.parse(result.stdout);
  } catch {
    throw new Error(`${stage}_invalid_response`);
  }
}
function field(item, purpose) {
  check(Array.isArray(item.fields), "missing_vault_fields");
  const rows = item.fields.filter((row) => row.purpose === purpose);
  check(rows.length === 1 && typeof rows[0].value === "string" && rows[0].value.length > 0, "ambiguous_vault_field");
  return rows[0].value;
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

function vaultAdminPassword() {
  const savedAdmin = op(["item", "get", adminItem, "--vault", vault, "--format=json"], undefined, "admin_vault_read");
  check(
    savedAdmin.id === adminItem &&
      savedAdmin.vault?.id === vault &&
      savedAdmin.category === "LOGIN" &&
      savedAdmin.state !== "ARCHIVED" &&
      savedAdmin.archived !== true,
    "admin_vault_identity_mismatch",
  );
  check(savedAdmin.title !== title, "separate_workflow_login_required");
  const adminUsername = field(savedAdmin, "USERNAME");
  check(adminUsername === email, "admin_identity_mismatch");
  return field(savedAdmin, "PASSWORD");
}
function vaultAccount(users) {
  const list = op(["item", "list", "--vault", vault, "--include-archive", "--format=json"], undefined, "vault_list");
  check(Array.isArray(list), "vault_list_shape");
  const matches = list.filter((item) => item.title === title);
  check(matches.length <= 1, "duplicate_workflow_vault_items");
  let itemId;
  if (matches.length === 1) {
    check(
      matches[0].category === "LOGIN" && matches[0].state !== "ARCHIVED" && matches[0].archived !== true,
      "wrong_existing_item_category_or_archived",
    );
    itemId = matches[0].id;
  } else {
    check(users.items.length === 0, "account_exists_without_matching_vault_item");
    const template = {
      title,
      category: "LOGIN",
      urls: [
        { label: "Local", primary: true, href: base },
        ...(tailnet === null ? [] : [{ label: "Tailnet", primary: false, href: tailnet }]),
      ],
      fields: [
        { id: "username", type: "STRING", purpose: "USERNAME", label: "username", value: email },
        {
          id: "password",
          type: "CONCEALED",
          purpose: "PASSWORD",
          label: "password",
          value: randomBytes(32).toString("base64url"),
        },
        {
          id: "notesPlain",
          type: "STRING",
          purpose: "NOTES",
          label: "notesPlain",
          value:
            "Restricted discovery_workflows account. Access only to scoped workflow snapshot, immutable append and version-checked profile routes. No superuser authority or generic collection writes/deletes. Credentials belong in the configured vault.",
        },
      ],
    };
    const created = op(
      ["item", "create", "--template=/dev/stdin", "--vault", vault, "--format=json"],
      JSON.stringify(template),
      "vault_create",
    );
    check(typeof created.id === "string", "created_item_id_unverified");
    itemId = created.id;
    // Emit only identity metadata immediately, so an interrupted read-back cannot orphan this item.
    console.log(JSON.stringify({ stage: "vault_item_created", item_id: itemId, vault_id: vault }));
  }
  check(itemId !== adminItem, "separate_workflow_login_required");
  const item = op(["item", "get", itemId, "--vault", vault, "--format=json"], undefined, "vault_readback");
  check(
    item.id === itemId &&
      item.title === title &&
      item.category === "LOGIN" &&
      item.vault?.id === vault &&
      item.state !== "ARCHIVED" &&
      item.archived !== true,
    "vault_metadata_mismatch",
  );
  check(field(item, "USERNAME") === email, "workflow_identity_mismatch");
  const password = field(item, "PASSWORD");
  return { password, itemId };
}
async function main() {
  check(
    process.argv.length === 4 && process.argv[2] === "provision-local" && path.isAbsolute(process.argv[3]),
    "explicit_provision_local_config_required",
  );
  const config = validateProvisionConfig(JSON.parse(fs.readFileSync(process.argv[3], "utf8")));
  ({
    vault_id: vault,
    admin_item_id: adminItem,
    workflow_title: title,
    email,
    base_url: base,
    op_binary: opBinary,
    tailnet_url: tailnet,
  } = config);
  const environment = config.credentials === "environment";
  const adminPassword = environment ? process.env.SCOUT_POCKETBASE_ADMIN_PASSWORD : vaultAdminPassword();
  check(adminPassword, "admin_password_required");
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

  const { password, itemId } = environment ? { password: process.env.SCOUT_POCKETBASE_PASSWORD } : vaultAccount(users);
  check(password, "workflow_password_required");
  check(password !== adminPassword, "separate_workflow_password_required");
  check(password.length >= 32 && Buffer.byteLength(password) <= 72, "workflow_password_invalid");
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
    console.log(JSON.stringify({ stage: "workflow_account_created", record_id: created.id, item_id: itemId }));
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
      item_id: itemId,
      title,
      vault_id: vault,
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
