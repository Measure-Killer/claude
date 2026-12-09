// Starts the server against the fake CLI and calls every tool once.
// Run from the server folder: node test/smoke.mjs
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdtempSync, chmodSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const fake = path.join(here, "fake-cli.mjs");
chmodSync(fake, 0o755);
const out = mkdtempSync(path.join(process.env.TMPDIR || tmpdir(), "mk-smoke-"));

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [path.join(here, "..", "index.js")],
  env: { ...process.env, MK_CLI_PATH: fake, MK_OUTPUT_DIR: out, MK_WAIT_SECONDS: "2", FAKE_DELAY_MS: "3000", FAKE_STATE_DIR: out, MK_RETRY_PAUSE_SECONDS: "0" },
});
const client = new Client({ name: "smoke", version: "0" });
await client.connect(transport);

let failures = 0;
async function call(name, args = {}, check = () => true) {
  const r = await client.callTool({ name, arguments: args });
  const t = r.content[0].text;
  let j; try { j = JSON.parse(t); } catch { j = t; }
  const ok = check(j, r);
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}`);
  if (!ok || process.env.VERBOSE) console.log(t.slice(0, 3000));
  return j;
}

const tools = (await client.listTools()).tools.map((t) => t.name);
console.log("tools:", tools.join(", "));

await call("mk_status", {}, (j, r) => !r.isError && j.version === "Measure Killer 3.0.3" && j.license_ok === true && j.license.license_type === "trial");
await call("get_cli_guide", {}, (j) => j.includes("## Commands"));
await call("get_cli_guide", { section: "missing" }, (j) => j.startsWith("## What is missing"));
await call("local_list_open_files", {}, (j) => j.open_files[0].name === "Sales");
await call("local_analyze_open_file", { model: "Sales" }, (j, r) => r.isError && j.includes("report files"));
const local = await call("local_analyze_open_file", { model: "Sales", report_files: [path.join(out, "Sales.pbix")], column_lineage: "json", lineage_of: "Sales[Amount]" },
  (j) => j.exit_code === 0 && j.usage.objects === 4 && j.usage.largest_unused[0].name === "Comment" && j.broken_dax.number_of_broken_dax === 1 &&
    j.missing[0].status === "No access" && j.hints.length === 1 && j.guide.steps.length === 1 && j.guide.steps[0].step === 1 && j.guide.steps[0].potential_savings === "9.0 MB" && j.guide.kinds_checked === 2 &&
    j.column_lineage.upstream[0].Title === "amount" && j.column_lineage.downstream[0].Title === "Total Sales");
// What every model analysis reports without being asked: the used share, the guide, and the lineage of the whole model.
await call("local_analyze_open_file", { model: "Sales", report_files: [path.join(out, "Sales.pbix")] },
  (j) => j.exit_code === 0 && j.command.includes("--column-lineage") && j.command.includes("column_lineage.json") &&
    j.used_share.size === "14.1 MB" && j.used_share.used === "5.0 MB" && j.used_share.used_percent === 35.4 && j.used_share.not_used_percent === 64.6 &&
    j.used_share.objects_used_by_type.Column === "1 of 3" && j.used_share.objects_used_by_type.Measure === "0 of 1" &&
    Object.keys(j).indexOf("used_share") < Object.keys(j).indexOf("guide") && Object.keys(j).indexOf("guide") < Object.keys(j).indexOf("usage") &&
    j.item_lineage.flows.length === 2 && j.item_lineage.flows[0].from === "sql01 (SQL Server)" && j.item_lineage.flows[1].to === "Sales Overview (Report)" &&
    j.item_lineage.used_by[0].the_model_itself === true && j.item_lineage.used_by[1].name === "Sales Overview" && j.item_lineage.used_by[1].objects_used === 1 &&
    j.column_lineage.tables.length === 3 && j.column_lineage.tables[0].from === "dbo.Sales (Source table)" && j.column_lineage.tables[0].to_in === "Sales (Semantic Model)" && !j.column_lineage.items &&
    j.offer_next.length === 2 && /get_column_lineage/.test(j.offer_next[1]) && !j.column_lineage_page);
// The list for removing by hand, plain Unused apart from 'Used by unused', and no words about clicking in the app.
const whole = await call("local_analyze_open_file", { model: "Sales", report_files: [path.join(out, "Sales.pbix")] },
  (j) => existsSync(j.unused_objects_file) && readFileSync(j.unused_objects_file, "utf8").split("\r\n").length === 5 && j.files.names.includes("unused_objects.csv") &&
    /by hand/.test(j.guide.first_step_by_hand) && j.guide.steps[0].description === "Remove unused columns. The 'Export clean TMDL' is the fastest option." &&
    j.usage.unused_by_type.Column === 1 && j.usage.unused_by_type.Measure === 1 && j.usage.used_by_unused_by_type.Column === 1 && j.usage.largest_unused[0].name === "Comment" &&
    /get_column_lineage/.test(j.offer_next[1]));
// One column from the lineage that run saved: no new run.
await call("get_column_lineage", { run_id: whole.run_id, object: "Sales[Amount]" },
  (j) => j.roots.length === 1 && j.roots[0].Title === "Amount" && j.upstream[0].Title === "amount" && j.downstream.length === 2 && j.downstream[1].in.includes("Sales Overview"));
await call("get_column_lineage", { run_id: whole.run_id, object: "[Total Sales]" }, (j) => j.roots.length === 1 && j.roots[0].Kind === "Dependency" && j.upstream.length === 2);
await call("get_column_lineage", { run_id: whole.run_id, object: "Sales[Nope]" }, (j, r) => r.isError && /Nothing named/.test(j.error));
await call("get_suggestions", { run_id: whole.run_id, kind_id: "REMOVE_UNUSED" }, (j) => !/Right click/.test(j.description));
await call("local_analyze_open_file", { model: "Sales", report_files: [path.join(out, "Sales.pbix")], column_lineage: "none" },
  (j) => j.exit_code === 0 && !j.command.includes("--column-lineage") && !j.column_lineage && j.item_lineage.used_by.length === 2 && !j.item_lineage.flows && j.offer_next.length === 3);
await call("local_analyze_open_file", { model: "Sales", report_files: ["relative.pbix"] }, (j, r) => r.isError);
await call("local_analyze_open_file", { model: "Sales", report_files: ["/x.pbix"], clean_tmdl_path: "/p/Sales.SemanticModel/definition" }, (j, r) => r.isError && j.includes("PBIP"));

// Service run: slower than the wait, so it comes back as running, with the sign-in line.
const started = await call("service_analyze_semantic_model", { workspace: "Sales", name: "Sales Model" },
  (j) => j.status === "running" && j.attention?.[0]?.includes("browser"));
await call("get_job", { job_id: started.job_id, wait_seconds: 10 }, (j) => j.status === "done" && j.usage.objects === 4);

await call("query_results", { run_id: local.run_id, file: "usage.json", where: { name: "Amount" } }, (j) => j.total === 2);
await call("query_results", { run_id: local.run_id, file: "usage.json", unique_objects: true, sort_by: "size", columns: ["table", "name", "size"] }, (j) => j.total === 4 && j.rows[0].name === "Comment");
await call("query_results", { run_id: local.run_id, file: "../x.json" }, (j, r) => r.isError);
// The lineage file is a graph: its nodes are filtered like rows, and a column name in another case still matches.
await call("query_results", { run_id: local.run_id, file: "column_lineage.json", where: { kind: ["Artifact", "Source table"] }, limit: 1 },
  (j) => j.total === 4 && j.returned === 1 && j.rows[0].id === "a1" && j.rows[0].Title === "sql01" && j.edges === 3 && j.columns_available.includes("Kind"));
await call("query_results", { run_id: local.run_id, file: "usage.json", where: { NAME: "Amount" } }, (j) => j.total === 2);
await call("get_suggestions", { run_id: local.run_id, kind_id: "REMOVE_UNUSED" }, (j) => j.suggestions[0].steps.length === 1);
await call("list_runs", {}, (j) => j.runs.length >= 2);

const ws = await call("service_list_workspaces", {}, (j) => j.status === "running");
// The second service command of the session: the same sign-in, so no sign-in line.
await call("get_job", { job_id: ws.job_id, wait_seconds: 10 }, (j) => j.count === 2 && /used again/.test(j.sign_in || "") && !j.attention);
// A Fabric item: the share in objects (it has no sizes), and the lineage of the whole item without asking for it.
const lake = await call("service_analyze_fabric_item", { kind: "lakehouse", workspace: "Sales", name: "Lake" }, (j) => j.status === "running");
await call("get_job", { job_id: lake.job_id, wait_seconds: 10 },
  (j) => j.exit_code === 0 && j.command.includes("--column-lineage") && !j.used_share.size && j.used_share.objects_used_by_type["Lakehouse Column"] === "1 of 2" &&
    j.item_lineage.flows.length === 1 && j.item_lineage.flows[0].to === "Sales (Semantic model)" && j.column_lineage.tables[0].columns === 1 && !j.column_lineage.items &&
    j.offer_next.length === 2 && /service_downstream_lineage/.test(j.offer_next[0]));
// XMLA cancelled: one short line, said once, and the run is a result like any other. INFO functions refused: contact Measure Killer.
const noXmla = await call("service_analyze_semantic_model", { workspace: "Sales", name: "No XMLA" }, (j) => j.status === "running");
await call("get_job", { job_id: noXmla.job_id, wait_seconds: 10 },
  (j) => j.exit_code === 0 && j.attention.length === 1 && j.attention[0].length < 260 && /\.\.\.\)\. Loading it with the INFO functions/.test(j.attention[0]) &&
    !(j.warnings || []).some((w) => /through XMLA/.test(w)) && /on its own/.test(j.read_without_xmla) && /\(No XMLA\)/.test(j.read_without_xmla) && j.used_share.used_percent === 35.4);
await call("service_analyze_semantic_model", { workspace: "Sales", name: "Refused" },
  (j, r) => r.isError && j.exit_code === 1 && /measurekiller\.com\/contact\?topic=support#form /.test(j.info_functions_refused) && /tenant ID/.test(j.info_functions_refused) && !j.used_share);
const bad = await call("service_report_usage", { workspace: "Nope" }, (j) => j.status === "running");
await call("get_job", { job_id: bad.job_id, wait_seconds: 10 }, (j, r) => j.status === "done");

const rep = await call("service_check_report", { workspace: "Nope", name: "X" }, (j) => j.status === "running");
await call("get_job", { job_id: rep.job_id, wait_seconds: 10 }, (j, r) => r.isError && j.exit_code === 1 && j.errors?.length === 1 && j.errors[0].includes("No workspace") && j.missing === "nothing. No item failed.");
// A name with both kinds of quotes goes through the shell line unharmed.
const quoted = await call("service_check_report", { workspace: `O'Brien "Q4"`, name: "X" }, (j) => j.status === "running");
await call("get_job", { job_id: quoted.job_id, wait_seconds: 10 }, (j, r) => r.isError && j.errors?.[0]?.includes(`O'Brien "Q4"`));

// "Tenant not authorized for cluster" usually passes: the run is tried a second time, once.
const { existsSync: there } = await import("node:fs");
const source = { kind: "sql_server", server: "sql01", database: "db" };
const flaky = await call("service_analyze_data_source", { ...source, workspaces: ["Flaky", "Sales"] }, (j) => j.status === "running");
// The second try went through: both readers, nothing missing, and the files of the first try kept.
await call("get_job", { job_id: flaky.job_id, wait_seconds: 30 },
  (j) => j.exit_code === 0 && /ran twice/.test(j.retry || "") && /1 workspace\(s\) \(Flaky\)/.test(j.retry) && /second try did not/.test(j.retry) &&
    j.readers.length === 2 && j.missing === "nothing. No item failed." && !j.incomplete && !j.warnings &&
    there(path.join(j.files.folder, "first-try", "usage.json")) && j.files.names.includes("usage.json"));
// Both tries fail: the error is accepted, and the answer says what is not covered.
const blocked = await call("service_analyze_data_source", { ...source, workspaces: ["Blocked", "Sales"] }, (j) => j.status === "running");
await call("get_job", { job_id: blocked.job_id, wait_seconds: 30 },
  (j) => j.exit_code === 0 && /hit it again for 1 workspace\(s\) \(Blocked\)/.test(j.retry || "") && j.readers.length === 1 &&
    j.missing.length === 1 && j.missing[0].item_name === "Blocked" && /Blocked/.test(j.incomplete || "") && !j.missing_from_earlier_runs);
// A later run that does not load 'Blocked' still gets it in missing.json: it is set apart, and this run is not called incomplete.
const later = await call("service_analyze_data_source", { ...source, workspace_ids: ["6a1d"] }, (j) => j.status === "running");
await call("get_job", { job_id: later.job_id, wait_seconds: 30 },
  (j) => j.exit_code === 0 && !j.retry && !j.incomplete && /^nothing in this run/.test(j.missing) &&
    j.missing_from_earlier_runs?.items.length === 1 && j.missing_from_earlier_runs.items[0].item_name === "Blocked" && /^1 of the 1 rows/.test(j.missing_from_earlier_runs.note) &&
    /^1 reader\(s\).*Kept model in Other/.test(j.outside_the_workspaces_asked_for || ""));

const lic = await call("service_list_workspaces", {}, () => true);
await call("cancel_job", { job_id: lic.job_id }, (j) => j === "Cancelled.");
// Cancelling ended the shell, so the next service command signs in again.
const again = await call("service_list_workspaces", {}, (j) => j.status === "running" && j.attention?.[0]?.includes("browser"));
await call("get_job", { job_id: again.job_id, wait_seconds: 10 }, (j) => j.count === 2 && !j.sign_in);
await call("service_sign_out", {}, (j) => j.startsWith("Signed out"));
await call("service_sign_out", {}, (j) => j === "No sign-in was open.");

// The parts that need no CLI.
const { summarizeUsage, notableLines, newRunDir } = await import("../lib/results.js");
const { quoteForShell } = await import("../lib/cli.js");
function unit(name, ok) { if (!ok) failures++; console.log(`${ok ? "PASS" : "FAIL"} ${name}`); }
process.env.MK_OUTPUT_DIR = out;
const u = summarizeUsage([
  { name: "Archive", type: "Table", table: "Archive", is_used: "Unused", size: 700, report_id: "m1" },
  { name: "Id", type: "Column", table: "Archive", is_used: "Unused", size: 400, report_id: "m1" },
  { name: "Text", type: "Column", table: "Archive", is_used: "Unused", size: 300, report_id: "m1" },
]);
unit("unit: a table row is not added to the size of unused", u.size_of_unused_bytes === 700 && u.objects === 3);
const n = notableLines(["Warning: no report file is analyzed. X", "Loading report 1 of 1: A", "Warning: no report file is analyzed. X", "Missing from the result: nothing. No item failed."]);
unit("unit: an argument for the shell line is quoted whole", quoteForShell(`C:\\My Files\\a.json`) === `'C:\\My Files\\a.json'` && quoteForShell(`it's "x"`) === `'it'"'"'s "x"'`);
unit("unit: a repeated warning is listed once", n.warnings.length === 1 && n.missing.length === 1);
unit("unit: a name without ASCII letters still gives a run folder", /-run$/.test(newRunDir("\u58f2\u4e0a").runId) && /-m-ller-gmbh$/.test(newRunDir("M\u00fcller GmbH").runId));

// The two packagings (plugin, .mcpb) and package.json describe the same thing.
const rootFile = (...p) => JSON.parse(readFileSync(path.join(here, "..", "..", ...p), "utf8"));
const pkg = rootFile("package.json"), plugin = rootFile(".claude-plugin", "plugin.json"), mcpb = rootFile("manifest.json"), mcp = rootFile(".mcp.json");
unit("packaging: one version in package.json, plugin.json, manifest.json and the server", plugin.version === pkg.version && mcpb.version === pkg.version && client.getServerVersion()?.version === pkg.version);
unit("packaging: plugin.json and manifest.json have the same name, description and settings",
  plugin.name === mcpb.name && plugin.description === mcpb.description && Object.keys(plugin.userConfig).sort().join() === Object.keys(mcpb.user_config).sort().join());
// Cowork never asks for settings and ignores a server that refers to a setting without a default.
unit("packaging: every setting of the plugin has a default", Object.values(plugin.userConfig).every((o) => "default" in o));
const entry = mcp.mcpServers["measure-killer"];
unit("packaging: the plugin starts the server with node and plain arguments", entry.command === "node" && entry.args.length === 1 && entry.args[0] === "${CLAUDE_PLUGIN_ROOT}/server/index.js");
unit("packaging: every tool of the server is in manifest.json", tools.join() === mcpb.tools.map((t) => t.name).join());

await client.close();

// One process per call (MK_ONE_SIGN_IN=false): the second try works there too, and a run without the error is not repeated.
const single = new Client({ name: "smoke-single", version: "0" });
await single.connect(new StdioClientTransport({
  command: process.execPath,
  args: [path.join(here, "..", "index.js")],
  env: { ...process.env, MK_CLI_PATH: fake, MK_OUTPUT_DIR: out, MK_WAIT_SECONDS: "20", FAKE_DELAY_MS: "0", FAKE_STATE_DIR: out, MK_RETRY_PAUSE_SECONDS: "0", MK_ONE_SIGN_IN: "false" },
}));
async function callSingle(name, args, check) {
  const r = await single.callTool({ name, arguments: args });
  const j = JSON.parse(r.content[0].text);
  unit(`one process per call: ${name} (${args.workspaces})`, check(j));
  if (process.env.VERBOSE) console.log(r.content[0].text.slice(0, 3000));
}
await callSingle("service_analyze_data_source", { ...source, workspaces: ["Flaky two"] }, (j) => j.exit_code === 0 && /second try did not/.test(j.retry || "") && j.readers.length === 1 && j.attention?.length === 1);
await callSingle("service_analyze_data_source", { ...source, workspaces: ["Sales"] }, (j) => j.exit_code === 0 && !j.retry && j.readers.length === 1);
await single.close();

// No license saved (the free version): every answer names the trial first, then the license file, and asks for no key.
for (const oneSignIn of ["true", "false"]) {
  const free = new Client({ name: "smoke-free", version: "0" });
  await free.connect(new StdioClientTransport({
    command: process.execPath,
    args: [path.join(here, "..", "index.js")],
    env: { ...process.env, MK_CLI_PATH: fake, MK_OUTPUT_DIR: out, MK_WAIT_SECONDS: "20", FAKE_DELAY_MS: "0", FAKE_STATE_DIR: out, FAKE_NO_LICENSE: "1", MK_ONE_SIGN_IN: oneSignIn },
  }));
  const trialFirst = (s) => typeof s === "string" && s.includes("https://measurekiller.com/trial") && s.indexOf("measurekiller.com/trial") < s.indexOf("license.json") && /Never ask for a license key/.test(s);
  const callFree = async (name, args, check) => {
    const r = await free.callTool({ name, arguments: args });
    let j; try { j = JSON.parse(r.content[0].text); } catch { j = r.content[0].text; }
    unit(`no license (one sign-in ${oneSignIn}): ${name}`, check(j, r));
    if (process.env.VERBOSE) console.log(r.content[0].text.slice(0, 3000));
  };
  // Installed without a license is a state, not a failed call.
  await callFree("mk_status", {}, (j, r) => !r.isError && j.license_ok === false && j.license_exit_code === 4 && trialFirst(j.license_meaning));
  await callFree("local_analyze_open_file", { model: "Sales", report_files: [path.join(out, "Sales.pbix")] }, (j, r) => r.isError && j.exit_code === 4 && trialFirst(j.exit_meaning));
  await callFree("service_list_workspaces", {}, (j, r) => r.isError && j.exit_code === 4 && trialFirst(j.exit_meaning));
  unit(`no license (one sign-in ${oneSignIn}): the server's instructions name the trial`, /measurekiller\.com\/trial/.test(free.getInstructions() || ""));
  await free.close();
}

console.log(failures ? `${failures} FAILED` : "ALL PASSED");
process.exit(failures ? 1 : 0);
