// Small, strict primitives shared by the resolved request and evidence contracts.
export function fail(path, message) {
  throw new Error(`${path}: ${message}`);
}

export function object(value, keys, path) {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(path, "expected an object");
  for (const key of keys)
    if (!Object.hasOwn(value, key)) fail(`${path}.${key}`, "required; use explicit null or [] where allowed");
  for (const key of Object.keys(value)) if (!keys.includes(key)) fail(`${path}.${key}`, "unknown field");
}

export function text(value, path) {
  if (typeof value !== "string" || !value.trim()) fail(path, "expected a nonempty string");
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value)) fail(path, "control characters are not supported");
}

export function nullable(value, validate, path) {
  if (value !== null) validate(value, path);
}

export function choice(value, choices, path) {
  if (!choices.includes(value)) fail(path, `expected one of: ${choices.join(", ")}`);
}

export function array(value, validate, path, nonempty = false) {
  if (!Array.isArray(value) || (nonempty && value.length === 0))
    fail(path, nonempty ? "expected a nonempty array" : "expected an array");
  value.forEach((item, index) => validate(item, `${path}[${index}]`));
}

export function strings(value, path, nonempty = false) {
  array(value, text, path, nonempty);
  if (new Set(value).size !== value.length) fail(path, "duplicate values");
}

export function integer(value, path) {
  if (!Number.isSafeInteger(value) || value < 0) fail(path, "expected a nonnegative safe integer");
}

export function positiveInteger(value, path) {
  integer(value, path);
  if (value === 0) fail(path, "must be positive");
}

export function positiveNumber(value, path) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0)
    fail(path, "expected a positive finite number");
}

export function boolean(value, path) {
  if (typeof value !== "boolean") fail(path, "expected a boolean");
}

export function id(value, path) {
  text(value, path);
  if (!/^[A-Za-z][A-Za-z0-9_-]*$/u.test(value)) fail(path, "use an ASCII letter followed by letters, digits, _ or -");
}

export function date(value, path) {
  text(value, path);
  if (
    !/^\d{4}-\d{2}-\d{2}$/u.test(value) ||
    !Number.isFinite(Date.parse(`${value}T00:00:00Z`)) ||
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value
  )
    fail(path, "expected a real YYYY-MM-DD date or null for unknown");
}

export function timestamp(value, path) {
  text(value, path);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/u.test(value) || !Number.isFinite(Date.parse(value)))
    fail(path, "expected a UTC ISO timestamp");
  date(value.slice(0, 10), path);
  if (new Date(value).toISOString() !== value.replace(/(?<!\.\d{3})Z$/u, ".000Z"))
    fail(path, "timestamp must not normalize to a different date or time");
}

export function safeUrl(value, path) {
  text(value, path);
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    fail(path, "expected an absolute HTTPS or HTTP URL");
  }
  if (
    !["https:", "http:"].includes(parsed.protocol) ||
    !/^https?:\/\//u.test(value) ||
    parsed.username ||
    parsed.password ||
    /[\s\\]/u.test(value)
  )
    fail(path, "only absolute HTTPS/HTTP URLs without credentials or whitespace are supported");
}

export function uniqueIds(items, path) {
  const found = new Set();
  for (const item of items) {
    if (found.has(item.id)) fail(path, `duplicate id ${item.id}`);
    found.add(item.id);
  }
  return found;
}

export function canonicalJson(value) {
  function ordered(item) {
    if (Array.isArray(item)) return item.map(ordered);
    if (item !== null && typeof item === "object")
      return Object.fromEntries(
        Object.keys(item)
          .sort()
          .map((key) => [key, ordered(item[key])]),
      );
    return item;
  }
  return `${JSON.stringify(ordered(value), null, 2)}\n`;
}
