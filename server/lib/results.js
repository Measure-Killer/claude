import { mkdirSync, existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { setting } from './settings.js';
import { workaroundApplies } from './version.js';

// Reads the files the CLI saves and turns them into short answers for Claude.

let documentsDir;
/**
 * The user's Documents folder. On Windows it is often moved (OneDrive, a German "Dokumente"),
 * so <home>\Documents is not it: ask Windows for the path of that one folder. Falls back to <home>/Documents.
 */
function documentsFolder() {
  if (documentsDir) return documentsDir;
  if (process.platform === "win32") {
    try {
      const out = execFileSync(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-Command", "[Console]::OutputEncoding=[Text.Encoding]::UTF8; (New-Object -ComObject WScript.Shell).SpecialFolders('MyDocuments')"],
        { windowsHide: true, timeout: 15000, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }
      ).trim();
      if (out && path.isAbsolute(out) && existsSync(out)) return (documentsDir = out);
    } catch {
      // PowerShell blocked or slow: use the fallback.
    }
  }
  return (documentsDir = path.join(os.homedir(), "Documents"));
}

let rootDir;
function outputRoot() {
  if (!rootDir) {
    const folder = setting("OUTPUT_DIR");
    // path.resolve also turns the "/" of the manifest default into "\\" on Windows.
    rootDir = folder ? path.resolve(folder) : path.join(documentsFolder(), "Measure Killer", "Claude");
  }
  mkdirSync(rootDir, { recursive: true });
  return rootDir;
}

/** A new folder for one run: <root>/<yyyymmdd-hhmmss>-<label>. Its name is the run_id. */
function newRunDir(label) {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  // ASCII only on purpose: the folder is passed to the CLI in every file option. A name without any ASCII letter gives "run".
  const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40).replace(/-$/, "") || "run";
  let id = `${stamp}-${slug}`;
  let n = 1;
  while (existsSync(path.join(outputRoot(), id))) id = `${stamp}-${slug}-${++n}`;
  const dir = path.join(outputRoot(), id);
  mkdirSync(dir, { recursive: true });
  return { runId: id, dir };
}

function runDirOf(runId) {
  if (!/^[\w.-]+$/.test(runId)) throw new Error(`Not a run_id: ${runId}`);
  const dir = path.join(outputRoot(), runId);
  if (!existsSync(dir)) throw new Error(`No run ${runId} in ${outputRoot()}. Call list_runs.`);
  return dir;
}

function listRuns(limit = 20) {
  const root = outputRoot();
  return readdirSync(root, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort()
    .reverse()
    .slice(0, limit)
    .map((runId) => ({ run_id: runId, files: listFiles(path.join(root, runId)) }));
}

function listFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => statSync(path.join(dir, f)).isFile());
}

function readJson(file) {
  if (!existsSync(file)) return undefined;
  let text = readFileSync(file, "utf8");
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  if (!text.trim()) return undefined;
  return JSON.parse(text);
}

const lc = (v) => (v == null ? "" : String(v).toLowerCase());

/** Distinct objects of a usage table: one row is one use, so drop the duplicates. */
function uniqueObjects(rows) {
  const seen = new Map();
  for (const r of rows) {
    const key = [r.schema, r.item_id, r.table, r.name, r.type, r.report_id].map(lc).join("\u0001");
    if (!seen.has(key)) seen.set(key, r);
  }
  return [...seen.values()];
}

const OBJECT_FIELDS = ["schema", "table", "name", "type", "is_used", "size", "number_of_uses", "has_broken_dax", "report", "item_name"];
function pick(row, fields) {
  const out = {};
  for (const f of fields) if (row[f] != null && row[f] !== "") out[f] = row[f];
  return out;
}

/** A size as the app writes it: 1000 bytes are a kB. */
function sizeText(bytes) {
  let n = Number(bytes) || 0;
  const units = ["B", "kB", "MB", "GB", "TB"];
  let i = 0;
  while (n >= 1000 && i < units.length - 1) { n /= 1000; i++; }
  return `${i ? n.toFixed(1) : n} ${units[i]}`;
}

// The row of a table holds the size of the whole table, its columns included: adding it would count them twice.
const isTableType = (t) => /table$/i.test(String(t || "")) || /^view$/i.test(String(t || ""));
// 'Referenced' is the used status of a dataflow or of a table of a Fabric item.
const isUsedStatus = (s) => s === "Used" || s === "Referenced";

/**
 * How much of the analyzed item is used: as a size, as a share of the size, and as counts per type.
 * The sizes are those of the columns (a measure has none). Without any size only the counts are returned.
 */
function usedShare(rows) {
  if (!Array.isArray(rows) || !rows.length) return undefined;
  let total = 0, used = 0;
  const byType = {};
  for (const o of uniqueObjects(rows)) {
    const t = byType[o.type] || (byType[o.type] = { used: 0, all: 0 });
    t.all++;
    if (isUsedStatus(o.is_used)) t.used++;
    if (isTableType(o.type)) continue;
    const size = Number(o.size) || 0;
    total += size;
    if (isUsedStatus(o.is_used)) used += size;
  }
  const pct = (n) => Math.round((n / total) * 1000) / 10;
  const out = {};
  if (total) {
    Object.assign(out, {
      size: sizeText(total),
      used: sizeText(used),
      used_percent: pct(used),
      not_used: sizeText(total - used),
      not_used_percent: pct(total - used),
      in_bytes: { size: total, used, not_used: total - used },
    });
  }
  out.objects_used_by_type = Object.fromEntries(Object.entries(byType).map(([k, v]) => [k, `${v.used} of ${v.all}`]));
  out.note = total
    ? "Tell the user this with every result, before the detail: how much of it is used, as a size and as a share. 'Not used' is Unused plus 'Used by unused' (only unused objects use it). The sizes are those of the columns in memory; a measure has no size. What only a missing report uses counts as not used: read 'missing'."
    : "No sizes in this result, so the share is in objects only. Tell the user how many are used, per type.";
  return out;
}

/** The items that use at least one object: reports, and models built on the model. First level, from the usage rows. */
function usedBy(rows, max = 100) {
  if (!Array.isArray(rows)) return undefined;
  const items = new Map();
  for (const r of rows) {
    if (!r.referenced_item_type || !r.referenced_item_name) continue;
    const key = [r.referenced_item_type, r.referenced_item_id || r.referenced_item_name, r.referenced_item_workspace_id || r.referenced_item_workspace_name].map(lc).join("\u0001");
    let e = items.get(key);
    if (!e) {
      // The model itself: its own measures, relationships and calculated columns use its columns.
      const own = lc(r.referenced_item_type) === "semantic model" && (r.referenced_item_id ? r.referenced_item_id === r.report_id : r.referenced_item_name === r.report);
      e = { type: r.referenced_item_type, name: r.referenced_item_name, workspace: r.referenced_item_workspace_name || undefined, id: r.referenced_item_id || undefined, the_model_itself: own || undefined, objects: new Set(), uses: 0 };
      items.set(key, e);
    }
    e.uses++;
    e.objects.add([r.table, r.name, r.type].map(lc).join("\u0001"));
  }
  const list = [...items.values()]
    .map((e) => ({ ...e, objects: undefined, objects_used: e.objects.size }))
    .sort((a, b) => Number(Boolean(b.the_model_itself)) - Number(Boolean(a.the_model_itself)) || b.objects_used - a.objects_used);
  return { count: list.length, items: list.slice(0, max).map((e) => Object.fromEntries(Object.entries(e).filter(([, v]) => v !== undefined))), truncated: list.length > max || undefined };
}

/** Summary of a usage table: counts per is_used and type, and the largest unused objects. */
function summarizeUsage(rows, top = 25) {
  if (!Array.isArray(rows)) return null;
  const objects = uniqueObjects(rows);
  const byStatus = {};
  const unusedByType = {}, usedByUnusedByType = {};
  let unusedBytes = 0;
  const strict = (s) => s === "Unused" || s === "Not referenced";
  const unusedish = (s) => strict(s) || s === "Used by unused";
  const isTable = isTableType;
  for (const o of objects) {
    byStatus[o.is_used] = (byStatus[o.is_used] || 0) + 1;
    if (unusedish(o.is_used)) {
      const by = strict(o.is_used) ? unusedByType : usedByUnusedByType;
      by[o.type] = (by[o.type] || 0) + 1;
      if (!isTable(o.type)) unusedBytes += Number(o.size) || 0;
    }
  }
  // What the user can act on comes first: plain Unused before 'Used by unused', and the columns of the
  // hidden date tables of auto date/time last (they go with that setting, not one by one).
  const rank = (o) => (isAutoDate(o) ? 2 : strict(o.is_used) ? 0 : 1);
  const largest = objects
    .filter((o) => unusedish(o.is_used))
    .sort((x, y) => rank(x) - rank(y) || (Number(y.size) || 0) - (Number(x.size) || 0))
    .slice(0, top)
    .map((o) => pick(o, OBJECT_FIELDS));
  const has = (m) => (Object.keys(m).length ? m : undefined);
  return {
    rows: rows.length,
    objects: objects.length,
    objects_by_status: byStatus,
    unused_by_type: unusedByType,
    used_by_unused_by_type: has(usedByUnusedByType),
    size_of_unused_bytes: unusedBytes || undefined,
    largest_unused: largest,
    note: "'unused_by_type' counts plain Unused only. 'Used by unused' objects (only unused objects use them) are counted apart; they can go once the unused ones are gone. size_of_unused_bytes covers both, so it can be larger than 'Size of unused' in the summary; it leaves out the rows of whole tables, whose size repeats their columns. The list has plain Unused first and the columns of the auto date/time tables last: those go by turning auto date/time off, not one by one. Use query_results for the rest, or for where one object is used.",
  };
}

// The hidden tables that auto date/time adds, and their columns and hierarchies.
const isAutoDate = (o) => /^(LocalDateTable_|DateTableTemplate_)/i.test(String(o.table || "")) || /^Local Date Table$/i.test(String(o.type || ""));

/** The used objects of a small item (a dataflow, a lakehouse): the answer names them without a second call. */
function usedObjects(rows, max = 40) {
  if (!Array.isArray(rows)) return undefined;
  const used = uniqueObjects(rows).filter((o) => isUsedStatus(o.is_used) && !isTableType(o.type));
  if (!used.length) return undefined;
  return { count: used.length, objects: used.slice(0, max).map((o) => pick(o, ["schema", "table", "name", "type", "number_of_uses"])), truncated: used.length > max || undefined };
}

/**
 * Saves every object that is not used as a CSV file a person can open in Excel: plain Unused first.
 * It is the list for removing by hand when no clean TMDL can be written. Returns the number of rows.
 */
function writeUnusedCsv(rows, file) {
  if (!Array.isArray(rows)) return 0;
  const order = { Unused: 0, "Not referenced": 0, "Used by unused": 1 };
  const list = uniqueObjects(rows)
    .filter((o) => o.is_used in order)
    .sort((x, y) => order[x.is_used] - order[y.is_used] || lc(x.table).localeCompare(lc(y.table)) || lc(x.name).localeCompare(lc(y.name)));
  if (!list.length) return 0;
  const cell = (v) => (v == null ? "" : /[",\r\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const lines = [["table", "name", "type", "status", "size_bytes"].join(",")];
  for (const o of list) lines.push([o.table, o.name, o.type, o.is_used, isTableType(o.type) ? "" : o.size].map(cell).join(","));
  // The byte order mark makes Excel read the file as UTF-8.
  writeFileSync(file, "\ufeff" + lines.join("\r\n") + "\r\n", "utf8");
  return list.length;
}

function summarizeMissing(rows) {
  if (!Array.isArray(rows)) return undefined;
  if (!rows.length) return "nothing. No item failed.";
  return rows.slice(0, 50).map((r) => pick(r, ["status", "item_type", "item_name", "item_id", "workspace_name", "reason"]));
}

function summarizeRules(rows) {
  if (!Array.isArray(rows)) return undefined;
  const byStatus = {};
  for (const r of rows) byStatus[r.rule_status] = (byStatus[r.rule_status] || 0) + 1;
  const violated = rows
    .filter((r) => r.rule_status === "Violated")
    .sort((a, b) => (b.rule_severity || 0) - (a.rule_severity || 0) || (b.violation_count || 0) - (a.violation_count || 0))
    .map((r) => pick(r, ["rule_id", "rule_name", "rule_category", "rule_severity", "violation_count"]));
  return { rules_by_status: byStatus, violated };
}

/** A suggestion text without the words that only mean something in the app ("Right click ...", "Expand to see ..."). */
function plainSuggestion(text) {
  if (typeof text !== "string" || !workaroundApplies("plain_suggestions")) return text;
  return text
    .replace(/\s*\((?:Right[- ]click|Expand)[^)]*\)/gi, "")
    .replace(/\s*(?:Right[- ]click|Expand) to [^.]*\./gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function summarizeSuggestions(doc, stepsPerKind = 3) {
  if (!doc || typeof doc !== "object") return undefined;
  const all = doc.suggestion_kinds || [];
  // The order of the file is the order of the app: the first kind is removing what is unused, and the later ones build on it.
  const steps = all
    .filter((k) => k.suggestions?.length)
    .map((k, i) => ({
      step: i + 1,
      id: k.id,
      description: plainSuggestion(k.description),
      potential_savings: k.potential_savings ? sizeText(k.potential_savings) : undefined,
      potential_savings_bytes: k.potential_savings,
      improves_dax_performance: k.potential_dax_performance_improvement || undefined,
      number_of_suggestions: k.suggestions.length,
      first_suggestions: k.suggestions.slice(0, stepsPerKind).map((x) => ({ description: plainSuggestion(x.description), potential_savings: x.potential_savings ? sizeText(x.potential_savings) : undefined })),
    }));
  return {
    how_to_use: "This is the user's guide for what to do after the analysis ('Clean your model' in the app). Give it as numbered next steps in this order, each with what it saves. get_suggestions gives every suggestion and the steps of one kind.",
    steps,
    kinds_checked: all.length,
    kinds_checked_without_suggestions: all.length - steps.length,
    note: "Do not add up the savings of the steps: two of them can count the same object.",
  };
}

function summarizeBrokenDax(doc) {
  if (!doc || typeof doc !== "object") return undefined;
  return { number_of_broken_dax: doc.number_of_broken_dax, broken_dax: (doc.broken_dax || []).slice(0, 30) };
}

/**
 * Column lineage file (the app's "Export for AI"): returns the path from the sources to the root(s)
 * and from the root(s) to every use, when a root is set. Else only counts.
 */
function summarizeColumnLineage(doc, maxNodes = 150) {
  if (!doc || !doc.nodes) return undefined;
  const nodes = doc.nodes;
  const describe = (id) => {
    const n = nodes[id] || {};
    const parent = n.Parent && nodes[n.Parent];
    const artifact = parent?.Parent && nodes[parent.Parent];
    return { id, ...pick(n, ["Kind", "Step", "Title", "Subtitle", "Detail", "Status", "Warnings"]), in: [parent?.Title, artifact?.Title].filter(Boolean).join(" / ") || undefined };
  };
  const kinds = {};
  for (const n of Object.values(nodes)) kinds[n.Kind] = (kinds[n.Kind] || 0) + 1;
  const result = { source: doc.source, node_count: Object.keys(nodes).length, edge_count: doc.edges?.length || 0, nodes_by_kind: kinds };
  if (!doc.roots?.length) return { ...result, ...lineageOverview(doc) };
  const fwd = new Map(), back = new Map();
  for (const [a, b] of doc.edges || []) {
    (fwd.get(a) || fwd.set(a, []).get(a)).push(b);
    (back.get(b) || back.set(b, []).get(b)).push(a);
  }
  const walk = (graph) => {
    const seen = new Set(doc.roots), queue = [...doc.roots], out = [];
    while (queue.length && out.length < maxNodes) {
      for (const nxt of graph.get(queue.shift()) || []) if (!seen.has(nxt)) { seen.add(nxt); out.push(nxt); queue.push(nxt); }
    }
    return out;
  };
  return {
    ...result,
    roots: doc.roots.map(describe),
    upstream: walk(back).map(describe),
    downstream: walk(fwd).map(describe),
  };
}

/**
 * The lineage of a whole item, small enough to print: the column-level edges added up per pair of items
 * ('items': a dataflow feeds the model, the model feeds a report) and per pair of tables, queries and
 * report pages ('tables'). 'columns' counts the column-level links between the two.
 */
function lineageOverview(doc, maxTables = 150) {
  const nodes = doc.nodes;
  // A node sits in a group (a source table, a query, a report page), and a group sits in an item.
  const groupOf = (id) => (nodes[id]?.Parent && nodes[nodes[id].Parent] ? nodes[id].Parent : id);
  const itemOf = (id) => { let cur = id; while (nodes[cur]?.Parent && nodes[nodes[cur].Parent]) cur = nodes[cur].Parent; return cur; };
  // A report read from a file carries its path in the title: the name is enough here.
  const title = (id) => String(nodes[id]?.Title ?? id).replace(/ \(File: .*\)$/, "");
  const itemName = (id) => `${title(id)} (${nodes[id]?.Subtitle || nodes[id]?.Kind})`;
  const add = (map, a, b) => { const k = `${a}\u0001${b}`; map.set(k, (map.get(k) || 0) + 1); };
  const items = new Map(), tables = new Map();
  for (const [a, b] of doc.edges || []) {
    if (!nodes[a] || !nodes[b]) continue;
    const ga = groupOf(a), gb = groupOf(b);
    if (ga === gb) continue;
    add(tables, ga, gb);
    if (itemOf(a) !== itemOf(b)) add(items, itemOf(a), itemOf(b));
  }
  const pairs = (map) => [...map].map(([k, n]) => [...k.split("\u0001"), n]);
  const groupName = (g) => `${title(g)} (${nodes[g]?.Kind})`;
  const allTables = pairs(tables);
  return {
    print_in_chat: "Print 'tables' in the chat as an indented tree or a table, from the source tables to the report pages; the user should not have to open a file for it. For one column or measure with every step, run the tool again with lineage_of.",
    items: pairs(items).map(([a, b, n]) => ({ from: itemName(a), to: itemName(b), columns: n })),
    tables: allTables.slice(0, maxTables).map(([a, b, n]) => ({ from: groupName(a), in: itemName(itemOf(a)), to: groupName(b), to_in: itemOf(b) === itemOf(a) ? undefined : itemName(itemOf(b)), columns: n })),
    tables_truncated: allTables.length > maxTables ? `${allTables.length - maxTables} more pairs are in column_lineage.json` : undefined,
  };
}

/**
 * The lineage of one column or measure, read from the saved lineage of a whole item: no new run.
 * 'object' is Table[Name], [Measure] or a bare name. Returns the summary with roots, or what to ask.
 */
function columnLineageOf(doc, object) {
  if (!doc?.nodes) return { error: "This run has no column lineage data." };
  const nodes = doc.nodes;
  const m = /^\s*(.*?)\s*\[(.+)\]\s*$/.exec(object);
  const want = lc(m ? m[2] : object.trim());
  const table = lc(m ? m[1].replace(/^'|'$/g, "") : "");
  const group = (n) => (n.Parent ? nodes[n.Parent] : undefined);
  // A use in a report carries the name of the field too: it is an end of the lineage, never its start.
  const all = Object.entries(nodes).filter(([, n]) => n.Parent && nodes[n.Parent]?.Parent && lc(n.Title) === want && group(n)?.Kind !== "Report part");
  const inTable = (n) => !table || lc(group(n)?.Title) === table || lc(n.Detail).startsWith(`${table} (`);
  let found = all.filter(([, n]) => inTable(n));
  // The model's own column or measure is the start, as with --lineage-of. Steps and source columns are on its path.
  const rank = (n) => (n.Kind === "Output column" ? 0 : n.Kind === "Dependency" ? 1 : n.Kind === "Step" ? 3 : 2);
  const best = Math.min(...found.map(([, n]) => rank(n)));
  found = found.filter(([, n]) => rank(n) === best);
  const where = ([id, n]) => ({ id, kind: n.Kind, name: n.Title, in: [group(n)?.Title, nodes[group(n)?.Parent]?.Title].filter(Boolean).join(" / "), what: n.Subtitle });
  if (!found.length) {
    const near = Object.entries(nodes).filter(([, n]) => n.Parent && nodes[n.Parent]?.Parent && n.Kind !== "Step" && group(n)?.Kind !== "Report part" && lc(n.Title).includes(want)).slice(0, 15).map(where);
    return { error: `Nothing named '${object}' in the lineage of this run.`, similar: near.length ? near : undefined, note: all.length ? `The name exists in another table: ${all.slice(0, 8).map((e) => where(e).in).join("; ")}.` : undefined };
  }
  const tables = new Set(found.map(([, n]) => n.Parent));
  if (tables.size > 1 && !table) return { error: `'${object}' exists in ${tables.size} tables. Name the table as Table[${m ? m[2] : object.trim()}].`, found: found.slice(0, 20).map(where) };
  return summarizeColumnLineage({ ...doc, source: `${doc.source}: ${object}`, roots: found.map(([id]) => id) });
}

/** Hints and the lines that say a result is incomplete, from standard error. */
function notableLines(stderrLines) {
  const hints = [], warnings = [], errors = [], missing = [];
  let inMissing = false;
  for (const raw of stderrLines) {
    const line = raw.trimEnd();
    if (!line.trim()) continue;
    if (line.startsWith("Hint: ")) { hints.push(line.slice(6)); continue; }
    if (line.startsWith("Missing from the result")) { inMissing = true; missing.push(line); continue; }
    if (inMissing && /^\s+/.test(line)) { missing.push(line.trim()); continue; }
    inMissing = false;
    if (/^(Error|.*\berror\b:|Sign-in failed|No license|The clean TMDL could not)/i.test(line)) errors.push(line.trim());
    // trim: the real CLI indents some of these ("  11 unused column(s), ... stay in the TMDL.").
    else if (/warning|left out|could not|cannot access|refused|not removed|stay in the TMDL|no access|failed/i.test(line)) warnings.push(line.trim());
  }
  // 'local analyze' prints its no-report warning at the start and again at the end: once is enough.
  const once = (a) => [...new Set(a)];
  return { hints: hints.slice(0, 5), warnings: once(warnings).slice(0, 40), errors: once(errors).slice(0, 20), missing: missing.slice(0, 50) };
}

/** Generic filter over an array result file. */
function queryRows(rows, { where = {}, search, unique_objects, sort_by, descending = false, columns, limit = 50, offset = 0 }) {
  let out = rows;
  if (unique_objects) out = uniqueObjects(out);
  // A column named in another case ("kind" for "Kind") still means that column. Rows can differ in
  // their columns, so the names of all rows count, looked up only when the first row does not have it.
  let names;
  const col = (k) => {
    if (!rows[0] || k in rows[0]) return k;
    if (!names) {
      names = new Map();
      for (const r of rows) for (const key of Object.keys(r)) if (!names.has(key.toLowerCase())) names.set(key.toLowerCase(), key);
    }
    return names.get(String(k).toLowerCase()) || k;
  };
  sort_by = sort_by && col(sort_by);
  columns = columns?.map(col);
  for (const [k, v] of Object.entries(where)) {
    const key = col(k);
    const want = Array.isArray(v) ? v.map(lc) : [lc(v)];
    out = out.filter((r) => want.includes(lc(r[key])));
  }
  if (search) {
    const s = search.toLowerCase();
    out = out.filter((r) => Object.values(r).some((v) => typeof v === "string" && v.toLowerCase().includes(s)));
  }
  if (sort_by) {
    out = [...out].sort((a, b) => {
      const x = a[sort_by], y = b[sort_by];
      const c = typeof x === "number" || typeof y === "number" ? (Number(x) || 0) - (Number(y) || 0) : lc(x).localeCompare(lc(y));
      return descending ? -c : c;
    });
  }
  const total = out.length;
  let page = out.slice(offset, offset + limit);
  if (columns?.length) page = page.map((r) => pick(r, columns));
  else page = page.map((r) => Object.fromEntries(Object.entries(r).filter(([, v]) => v != null && v !== "")));
  return { total, offset, returned: page.length, rows: page, columns_available: rows[0] ? Object.keys(rows[0]) : [] };
}

export { columnLineageOf, lineageOverview, listFiles, listRuns, newRunDir, notableLines, outputRoot, pick, plainSuggestion, queryRows, readJson, runDirOf, sizeText, summarizeBrokenDax, summarizeColumnLineage, summarizeMissing, summarizeRules, summarizeSuggestions, summarizeUsage, uniqueObjects, usedBy, usedObjects, usedShare, writeUnusedCsv };
