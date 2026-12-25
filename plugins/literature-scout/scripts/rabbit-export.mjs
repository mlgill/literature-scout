// Local bibliographic exports only. Preserve row order without inferring a recommendation score.
// Bibliographic text is untrusted. No URL fetching, macro expansion, or file access.
function check(ok) {
  if (!ok) throw Error("invalid_or_unsupported_export");
}

function record(entries) {
  const fields = new Map();
  for (const [key, value] of entries) {
    const name = key.toLowerCase().replace(/[\s_-]/g, "");
    if (!fields.has(name)) fields.set(name, []);
    if (value.trim()) fields.get(name).push(value.trim());
  }
  const all = (...names) => names.flatMap((name) => (fields.has(name) ? fields.get(name) : []));
  function one(...names) {
    const values = new Set(all(...names));
    check(values.size <= 1);
    return [...values][0];
  }
  const title = one("title", "papertitle");
  check(title);
  const row = { title };
  function set(k, value) {
    if (value === undefined) return;
    check(!Object.hasOwn(row, k) || row[k] === value);
    row[k] = value;
  }
  set("doi", one("doi"));
  set("arxiv", one("arxiv", "arxivid"));
  if (/^arxiv$/i.test(one("archiveprefix", "eprinttype"))) set("arxiv", one("eprint"));
  set("abstract", one("abstract"));
  set("url", one("url", "paperurl"));
  set("reason", one("reason"));
  const authors = all("author", "authors");
  if (authors.length) row.authors = authors;
  // Keep missing day/month unknown. An export timestamp or access date is not publication evidence.
  function date(value, kind) {
    const match = /^([1-9]\d{3})(?:([-\/])(\d{1,2})(?:\2(\d{1,2}))?)?\/{0,3}$/.exec(value);
    check(match);
    const [, year, , month, day] = match;
    if (kind === "published") set("year", year);
    if (month) check(+month >= 1 && +month <= 12);
    if (!month && kind === "published") return;
    const iso = [year, month?.padStart(2, "0"), day?.padStart(2, "0")].filter(Boolean).join("-");
    if (day) {
      const instant = Date.parse(iso);
      check(Number.isFinite(instant) && new Date(instant).toISOString().slice(0, 10) === iso);
    }
    if (!row[kind] || iso.startsWith(row[kind])) row[kind] = iso;
    else check(row[kind].startsWith(iso));
  }
  for (const value of all("year", "publicationyear", "date", "publicationdate", "published", "datepublished"))
    date(value, "published");
  for (const value of all("month")) {
    const names = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
    const month = /^\d{1,2}$/.test(value) ? Number(value) : names.indexOf(value.toLowerCase()) + 1;
    check(row.year && month >= 1 && month <= 12);
    date(row.year + "-" + month, "published");
  }
  for (const value of all("revised", "revisiondate", "daterevised")) date(value, "revised");
  return row;
}

function ris(text, add) {
  const tags = new Map(
    Object.entries({
      TI: "title",
      T1: "title",
      AU: "author",
      A1: "author",
      AB: "abstract",
      N2: "abstract",
      PY: "year",
      Y1: "date",
      DA: "date",
      DO: "doi",
      UR: "url",
    }),
  );
  let fields;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    const field = /^([A-Z][A-Z0-9])  -(?: .*)?$/.exec(line);
    if (!field) {
      check(fields?.length && /^\s/.test(line));
      fields.at(-1)[1] += "\n" + line.trim();
      continue;
    }
    const [, tag] = field;
    const value = line.slice(5).trim();
    if (tag === "TY") {
      check(!fields && value);
      fields = [];
    } else if (tag === "ER") {
      check(fields && !value);
      add(fields);
      fields = undefined;
    } else {
      check(fields && fields.length < 2048);
      fields.push([tags.get(tag) || "ignored", value]);
    }
  }
  check(!fields);
}

function csv(text, add) {
  // RFC-style comma-separated columns, including doubled quotes and embedded line breaks.
  const field = /(?:"((?:[^"]|"")*)"|([^,"\n]*))(,|\n|$)/y;
  let headers;
  while (field.lastIndex < text.length) {
    const cells = [];
    let match;
    do {
      match = field.exec(text);
      check(match && cells.length < 256);
      cells.push(match[1] === undefined ? match[2] : match[1].replaceAll('""', '"'));
    } while (match[3] === ",");
    if (cells.length === 1 && !cells[0].trim()) continue;
    if (!headers) {
      headers = cells.map((c) => c.toLowerCase().replace(/[\s_-]/g, ""));
      check(headers.some((h) => h === "title" || h === "papertitle") && new Set(headers).size === headers.length);
    } else {
      check(cells.length === headers.length);
      // ResearchRabbit uses these literal values for absent CSV metadata.
      const missing = new Map([
        ["doi", "(missing DOI)"],
        ["authors", "(missing authors)"],
        ["year", "(missing year)"],
      ]);
      add(headers.map((key, i) => [key, missing.get(key) === cells[i].trim() ? "" : cells[i]]));
    }
  }
  check(headers);
}

function bibtex(text, add) {
  let i = 0;
  function eat(pattern) {
    pattern.lastIndex = i;
    const match = pattern.exec(text);
    check(match);
    i = pattern.lastIndex;
    return match[0];
  }
  function space() {
    eat(/\s*/y);
  }
  function literal(key) {
    if (key === "month" && /[a-z]/i.test(text[i]))
      return eat(/(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\b/iy);
    if (/\d/.test(text[i])) return eat(/\d+/y);
    const opener = eat(/[{"]/y);
    const start = i;
    let depth = 0;
    while (i < text.length) {
      const c = text[i++];
      if (c === "\\") {
        i++;
        continue;
      }
      if (depth === 0 && c === (opener === "{" ? "}" : '"')) return text.slice(start, i - 1);
      if (c === "{") depth++;
      if (c === "}") check(--depth >= 0);
    }
    check(false);
  }
  space();
  while (i < text.length) {
    if (text[i] === "%") {
      eat(/%[^\n]*/y);
      space();
      continue;
    }
    const type = eat(/@[a-z]+/iy);
    check(!/^@(comment|string|preamble)$/i.test(type));
    eat(/\s*\{/y);
    space();
    eat(/[^,{}\s]*/y);
    space();
    eat(/,/y);
    space();
    const fields = [];
    while (text[i] !== "}") {
      check(fields.length < 2048);
      const key = eat(/[\w:-]+/y).toLowerCase();
      eat(/\s*=\s*/y);
      const raw = literal(key);
      // Preserve a brace-protected organization as one display name.
      if (key === "author" && !raw.includes("{")) {
        const names = raw.replace(/\s+/gu, " ").split(/ and /i, 2049);
        check(names.length <= 2048);
        for (const value of names) fields.push([key, value]);
      } else fields.push([key, raw]);
      space();
      if (text[i] !== "}") eat(/,\s*/y);
    }
    add(fields);
    i++;
    space();
  }
}

export function parseRabbit(format, text) {
  check(typeof text === "string" && Buffer.byteLength(text) <= 5 * 1024 * 1024 && !/[\0\uFFFD]/.test(text));
  const rows = [];
  const formats = { csv, ris, bibtex };
  check(typeof format === "string" && Object.hasOwn(formats, format));
  formats[format](text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n"), (fields) => {
    check(rows.length < 500);
    try {
      rows.push(record(fields));
    } catch {
      // The record boundary was valid. Preserve conflicting evidence privately.
      const evidence = fields.filter(([key]) =>
        /^(title|papertitle|doi|arxiv|arxivid|eprint|archiveprefix|eprinttype|year|month|publicationyear|date|published|publicationdate|datepublished|revised|revisiondate|daterevised|url|paperurl)$/i.test(
          key.toLowerCase().replace(/[\s_-]/g, ""),
        ),
      );
      rows.push({ invalidFields: evidence });
    }
  });
  check(rows.length || format === "csv");
  return rows;
}
