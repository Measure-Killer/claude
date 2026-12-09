#!/usr/bin/env node
// Stand-in for measurekiller-cli.exe, for tests on any OS. It follows the output
// formats of the CLI guide; the data is made up. FAKE_DELAY_MS slows service commands.
import { writeFileSync } from "node:fs";

const argv = process.argv.slice(2);
const opt = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };
const has = (f) => argv.includes(f);
const err = (s) => process.stderr.write(s + "\n");
const save = (flag, data) => { const p = opt(flag); if (p) { writeFileSync(p, JSON.stringify(data)); err(`Saved ${Array.isArray(data) ? data.length + " rows" : "the result"} to ${p}`); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const [g, cmd] = argv;

if (has("--version")) { console.log("Measure Killer 3.0.3"); process.exit(0); }
if (g === "guide") { console.log("# Measure Killer command line\n\nIntro.\n\n## What is missing from a result\n\nExit code 0 means ...\n\n## Commands\n\n### `local models`\n\nLists files."); process.exit(0); }
if (g === "license") {
  if (process.env.FAKE_NO_LICENSE) { err("No license found in C:\\Users\\me\\AppData\\Roaming\\Measure Killer\\auth.json."); process.exit(4); }
  console.log(JSON.stringify({ license_type: "trial", checked_at: "2026-12-08T10:00:00", next_check: "2026-12-09T10:00:00", signed_in_as: null }));
  process.exit(0);
}
// 'shell': commands from standard input, one per line, with one sign-in for all of them. Like the real one:
// the license is checked first, the prompt ends the output of each command, and the exit code is always 0.
if (g === "shell") {
  err("Checking the license...");
  if (process.env.FAKE_NO_LICENSE) { err("No license found. Enter your license in the Measure Killer app."); process.exit(4); }
  err("License: trial");
  const { spawn } = await import("node:child_process");
  const { createInterface } = await import("node:readline");
  // Quotes group words, single or double, and there is no escape character (core: shlex, posix, escape "").
  const split = (line) => {
    const out = []; let cur = "", quote = null, has = false;
    for (const ch of line) {
      if (quote) { if (ch === quote) quote = null; else cur += ch; }
      else if (ch === "'" || ch === '"') { quote = ch; has = true; }
      else if (/\s/.test(ch)) { if (has || cur) out.push(cur); cur = ""; has = false; }
      else cur += ch;
    }
    if (has || cur) out.push(cur);
    return out;
  };
  process.stdout.write("Measure Killer shell. Type a command without 'measurekiller-cli', for example 'local models'.\n'help' lists the commands, 'license' shows the license check of this session, 'exit' leaves.\n");
  process.stdout.write("measurekiller> ");
  let signedIn = false;
  for await (const raw of createInterface({ input: process.stdin })) {
    const line = raw.trim();
    if (line === "exit" || line === "quit") break;
    if (line) {
      const a = split(line);
      await new Promise((done) => {
        const child = spawn(process.execPath, [process.argv[1], ...a], { stdio: ["ignore", "pipe", "inherit"], env: { ...process.env, FAKE_IN_SHELL: "1", FAKE_SIGNED_IN: signedIn ? "1" : "" } });
        let out = "";
        child.stdout.on("data", (d) => (out += d));
        child.on("close", () => { process.stdout.write(out); done(); });
      });
      if (a[0] === "service") signedIn = true;
    }
    process.stdout.write("measurekiller> ");
  }
  process.exit(0);
}
if (!process.env.FAKE_IN_SHELL) {
  err("Checking the license...");
  if (process.env.FAKE_NO_LICENSE) { err("No license found. Enter your license in the Measure Killer app."); process.exit(4); }
  err("License: trial");
}

const usage = [
  { name: "Amount", type: "Column", table: "Sales", is_used: "Used", number_of_uses: 2, size: 5000000, category: "Visual (Values)", referenced_report: "Sales Overview", page_name: "Overview", visual_type: "card", referenced_item_type: "Report", referenced_item_name: "Sales Overview", report: "Sales", report_id: "m1", has_broken_dax: false },
  { name: "Amount", type: "Column", table: "Sales", is_used: "Used", number_of_uses: 2, size: 5000000, category: "Measure", referenced_object: "Total Sales", referenced_item_type: "Semantic model", referenced_item_name: "Sales", report: "Sales", report_id: "m1", has_broken_dax: false },
  { name: "Comment", type: "Column", table: "Sales", is_used: "Unused", number_of_uses: 0, size: 9000000, report_id: "m1", has_broken_dax: false },
  { name: "Old KPI", type: "Measure", table: "_Measures", is_used: "Unused", number_of_uses: 0, size: null, report_id: "m1", has_broken_dax: true },
  { name: "Helper", type: "Column", table: "Product", is_used: "Used by unused", number_of_uses: 1, size: 120000, category: "Measure", referenced_object: "Old KPI", report_id: "m1", has_broken_dax: false },
];
const missing = [{ status: "No access", item_type: "Report", item_name: "Board pack", item_id: "99c0", workspace_name: null, workspace_id: "41ab", reason: "no access to its workspace", details: null }];
const summary = "Sales\n  Model size: 66.7 MB\n  Unused columns: 1\n  Unused measures: 1\n  Broken DAX: 1";

// In the shell only the first service command signs in. The delay stands for the work of every command.
async function signIn() {
  const first = !process.env.FAKE_SIGNED_IN;
  if (first) err("Opening a browser window to sign in...");
  await sleep(Number(process.env.FAKE_DELAY_MS || 0));
  if (first) err("Signed in as me@contoso.com");
}

if (g === "local" && cmd === "models") { console.log(JSON.stringify([{ name: "Sales", server: "localhost:57518" }])); process.exit(0); }

if ((g === "local" && cmd === "analyze") || (g === "service" && cmd === "model")) {
  if (opt("--model") === "Refused") {
    err("The Power BI service refused the DAX query on the semantic model [Refused] in [Sales] (DatasetExecuteQueriesError, Analysis Services error 3239575574).");
    process.exit(1);
  }
  if (g === "service") await signIn();
  if (g === "local" && !has("--report") && !has("--report-folder")) err("Warning: no report file is analyzed. Everything only a visual uses reads Unused.");
  for (let i = 1; i <= 3; i++) err(`Loading report ${i} of 3: Report ${i}`);
  save("--out", has("--unused-only") ? usage.filter((u) => u.is_used !== "Used") : usage);
  save("--failed", missing);
  save("--rules", [
    { rule_id: "AVOID_FLOATING_POINT", rule_name: "Avoid floating point", rule_category: "Performance", rule_severity: 2, rule_status: "Violated", violation_count: 3 },
    { rule_id: "OBJECTS_WITH_NO_DESCRIPTION", rule_name: "Objects without description", rule_category: "Maintenance", rule_severity: 1, rule_status: "Violated", violation_count: 40 },
    { rule_id: "X", rule_name: "Something", rule_severity: 3, rule_status: "Passed", violation_count: 0 },
  ]);
  // 'No XMLA': the second sign-in was cancelled, the model is read with the INFO functions and the run goes on.
  // 'Refused': the Power BI service refuses the INFO functions too, and the run fails.
  if (opt("--model") === "No XMLA") {
    for (let i = 0; i < 2; i++) err("Could not open [No XMLA] in [Sales] through XMLA (MsalClientException: User canceled authentication. at Microsoft.Identity.Client.Platforms.Features.WamBroker.WamAdapters.CreateMsalResponseFromWamResponseAsync and so on for a very long line). Loading it with the INFO functions instead.");
  }
  save("--best-practices", [{ rule_id: "AVOID_FLOATING_POINT", violator_name: "Amount", violator_table_name: "Sales" }]);
  save("--broken-visuals", []);
  save("--broken-dax", { model_name: "Sales", number_of_broken_dax: 1, broken_dax: [{ object_type: "Measure", table: "_Measures", name: "Old KPI", error_message: "The syntax for ',' is incorrect.", dax_expression: "DIVIDE(1, )" }] });
  save("--suggestions", { model_name: "Sales", suggestions_checked: true, suggestion_kinds: [
    { id: "REMOVE_UNUSED", description: "Remove unused columns. The 'Export clean TMDL' is the fastest option (Right click for quick access).", potential_savings: 9000000, potential_dax_performance_improvement: false, suggestions: [{ description: "Remove [Comment]", potential_savings: 9000000, object: { name: "Comment", type: "Column", table: "Sales" }, steps: [{ index: 1, description: "Remove column [Comment] from [Sales].", object: null, dax_expression: null }] }] },
    { id: "AUTO_DATE_TIME", description: "Turn off auto date/time", potential_savings: 0, suggestions: [] },
  ] });
  // Like the real file: items (Artifact), their tables, queries and pages, then the columns. 'roots' only with --lineage-of.
  const cl = opt("--column-lineage");
  if (cl) writeFileSync(cl, JSON.stringify({ source: `Column lineage of Sales${opt("--lineage-of") ? ": " + opt("--lineage-of") : ""}`, roots: opt("--lineage-of") ? ["n2"] : [], nodes: {
    a1: { Kind: "Artifact", Title: "sql01", Subtitle: "SQL Server" }, g1: { Kind: "Source table", Title: "dbo.Sales", Parent: "a1" },
    n1: { Kind: "Source column", Title: "amount", Parent: "g1" },
    a2: { Kind: "Artifact", Title: "Sales", Subtitle: "Semantic Model" }, g2: { Kind: "Query", Title: "Sales", Parent: "a2" }, g3: { Kind: "Model objects", Title: "Model dependencies", Parent: "a2" },
    n2: { Kind: "Output column", Title: "Amount", Status: "Used", Parent: "g2" }, n3: { Kind: "Dependency", Title: "Total Sales", Subtitle: "Measure", Parent: "g3" },
    a3: { Kind: "Artifact", Title: "Sales Overview (File: C:\\Reports\\Sales Overview.pbix)", Subtitle: "Report" }, g4: { Kind: "Report part", Title: "Overview", Subtitle: "Page", Parent: "a3" },
    n4: { Kind: "Dependency", Title: "Total Sales", Subtitle: "Used in visual (Values)", Parent: "g4" } },
    edges: [["n1", "n2"], ["n2", "n3"], ["n3", "n4"]] }));
  console.log(summary);
  err("Missing from the result: 1 item(s). The result does not cover them:");
  err("  No access: Report 'Board pack' (ID 99c0...), workspace ID 41ab...: no access to its workspace.");
  err("Hint: 2 columns and measures are unused. List them, largest first: service model --workspace-id 6a1d --model-id 0f3c --out unused.json --unused-only");
  process.exit(0);
}

if (g === "service") {
  await signIn();
  if (cmd === "workspaces") { save("--out", [{ WorkspaceName: "Sales", WorkspaceId: "6a1d", WorkspaceType: "Premium", CapacityId: "c1", CapacitySku: "F64" }, { WorkspaceName: "Finance", WorkspaceId: "7b2e", WorkspaceType: "Pro" }]); save("--failed", []); process.exit(0); }
  if (cmd === "report-usage") { save("--failed", []); console.log(JSON.stringify([{ report_id: "r1", report_name: "Sales Overview", opens: 123, users: 3, page_views: 189, average_load_seconds: 2.6 }])); process.exit(0); }
  if (cmd === "datasource") {
    // Like the real one in a shell: a failure stays in the list of missing items until the same workspace loads without an error.
    // A workspace named 'Flaky...' fails its lineage the first time it is scanned, one named 'Blocked...' every time.
    const { existsSync, readFileSync } = await import("node:fs");
    const stateFile = `${process.env.FAKE_STATE_DIR}/fake-failed.json`;
    let failed = process.env.FAKE_IN_SHELL && existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, "utf8")) : [];
    const all = (f) => argv.flatMap((a, i) => (a === f ? [argv[i + 1]] : []));
    const scanned = [...all("--workspace").map((n) => ({ name: n, id: `id-${n}` })), ...all("--workspace-id").map((id) => ({ name: `ws ${id}`, id }))];
    err(`Scanning ${scanned.length} workspace(s) for the items that read the data source...`);
    const rows = [];
    scanned.forEach((w, i) => {
      err(`Loading workspace ${i + 1} of ${scanned.length}: [${w.name}]...`);
      failed = failed.filter((f) => f.workspace_id !== w.id);
      const seen = `${process.env.FAKE_STATE_DIR}/fake-seen-${w.name}`;
      const fails = w.name.startsWith("Blocked") || (w.name.startsWith("Flaky") && !existsSync(seen));
      writeFileSync(seen, "");
      if (fails) {
        err(`Could not load the lineage of [${w.name}]: Forbidden 403: {"error":{"code":"InvalidRequest","message":"Tenant not authorized for cluster"}}`);
        failed.push({ status: "Failed", item_type: "Workspace (association info)", item_name: w.name, item_id: w.id, workspace_name: w.name, workspace_id: w.id, reason: "Failed to get lineage info", details: null });
      } else {
        rows.push({ database: "db", schema: "dbo", table: "Sales", column: `c-${w.name}`, reader_type: "Semantic model", reader_id: `m-${w.id}`, reader_name: `Model of ${w.name}`, reader_workspace_id: w.id, reader_workspace_name: w.name, is_used: "Used" });
      }
    });
    // What an earlier command of the sign-in loaded is still there: a reader outside the workspaces asked for.
    if (has("--workspace-id")) rows.push({ database: "db", schema: "dbo", table: "Sales", column: "kept", reader_type: "Semantic model", reader_id: "m-kept", reader_name: "Kept model", reader_workspace_id: "other", reader_workspace_name: "Other", is_used: "Unused" });
    if (process.env.FAKE_IN_SHELL) writeFileSync(stateFile, JSON.stringify(failed));
    save("--out", rows);
    save("--failed", failed);
    console.log(`sql_server: sql01 / db\n  Items that read it: ${rows.length}`);
    err(failed.length ? `Missing from the result: ${failed.length} item(s). The result does not cover them:` : "Missing from the result: nothing. No item failed.");
    for (const f of failed) err(`  Failed: ${f.item_type} '${f.item_name}' (ID ${f.item_id}): ${f.reason}`);
    process.exit(0);
  }
  // A lakehouse: no sizes, 'Not referenced' for what nothing reads, and the lineage of the whole item when asked for.
  if (cmd === "lakehouse") {
    save("--out", [
      { name: "Customers", type: "Lakehouse Table", table: "Customers", is_used: "Used", report_id: "l1" },
      { name: "Id", type: "Lakehouse Column", table: "Customers", is_used: "Used", report_id: "l1" },
      { name: "Note", type: "Lakehouse Column", table: "Customers", is_used: "Not referenced", report_id: "l1" },
    ]);
    save("--failed", []);
    const cl = opt("--column-lineage");
    if (cl) writeFileSync(cl, JSON.stringify({ source: "Column lineage of Lake", roots: [], nodes: {
      a1: { Kind: "Artifact", Title: "Lake", Subtitle: "Lakehouse" }, g1: { Kind: "Source table", Title: "Customers", Parent: "a1" }, n1: { Kind: "Source column", Title: "Id", Parent: "g1" },
      a2: { Kind: "Artifact", Title: "Sales", Subtitle: "Semantic model" }, g2: { Kind: "Table", Title: "Customers", Parent: "a2" }, n2: { Kind: "Output column", Title: "Id", Status: "Used", Parent: "g2" } },
      edges: [["n1", "n2"]] }));
    console.log("Lake (Sales)\n  Tables: 1\n  Columns: 2\n  Unused columns: 1");
    err("Missing from the result: nothing. No item failed.");
    process.exit(0);
  }
  if (cmd === "lineage") { save("--out", [{ Name: "Sales Overview", Type: "Report", Workspace: "Sales", Id: "r1", WorkspaceId: "6a1d", ParentId: "m1" }]); save("--failed", []); if (opt("--html")) writeFileSync(opt("--html"), "<html></html>"); process.exit(0); }
  err(`No workspace named '${opt("--workspace")}' that this account can open.`);
  err("Missing from the result: nothing. No item failed.");
  save("--failed", []);
  process.exit(1);
}
err("usage: measurekiller-cli ...");
process.exit(2);
