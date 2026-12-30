import { McpServer } from './vendor/@modelcontextprotocol/sdk/dist/esm/server/mcp.js';
import { StdioServerTransport } from './vendor/@modelcontextprotocol/sdk/dist/esm/server/stdio.js';
import path from 'node:path';
import { readFileSync, existsSync } from 'node:fs';
import { setting } from './lib/settings.js';
import { TRIAL_URL } from './lib/links.js';
import { TESTED_UP_TO, setCliVersion, tooOldFor, newerThanTested, cliVersion, workaroundApplies } from './lib/version.js';
import { findCli, runOnce, EXIT_MEANING, getJob, cancelJob, endSignIn, startShellJob, startJob, waitForJob } from './lib/cli.js';
import { outputRoot, readJson, pick, summarizeRules, usedShare, summarizeUsage, usedObjects, listRuns, runDirOf, listFiles, queryRows, summarizeSuggestions, plainSuggestion, columnLineageOf, newRunDir, summarizeBrokenDax, writeUnusedCsv, usedBy, summarizeColumnLineage, notableLines, summarizeMissing } from './lib/results.js';
import { enum as _enum, array, boolean, string, number, record, union } from './vendor/zod/v4/classic/schemas.js';

// Measure Killer connector for Claude: an MCP server over stdio that runs the
// measurekiller-cli.exe installed on this Windows PC. It ships no Measure Killer
// code of its own: the user's installation and license do the work.

// One version for the plugin, the .mcpb and the server: the one in package.json (the tests check that they agree).
let VERSION = "0.0.0";
try {
  VERSION = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
} catch {
  // package.json left out of a bundle: the version is only a label.
}
const WAIT_MS = Math.min(Number(process.env.MK_WAIT_SECONDS || 40), 55) * 1000;
const DEVICE_CODE = process.env.MK_SIGN_IN === "device_code" || setting("DEVICE_CODE") === "true";
// One sign-in for all service_ tools of a session: they run in one 'shell' of the CLI, which keeps the sign-in in its memory.
// MK_ONE_SIGN_IN=false goes back to one CLI process, and one sign-in, per call.
const ONE_SIGN_IN = process.env.MK_ONE_SIGN_IN !== "false";
// A service run that hits "Tenant not authorized for cluster" runs a second time. MK_RETRY=false turns that off.
const RETRY = process.env.MK_RETRY !== "false";

const INSTRUCTIONS = `Measure Killer analyzes Power BI and Fabric: unused columns, measures and tables, best-practice rules, broken DAX and visuals, lineage and report usage. These tools run the Measure Killer command line installed on the user's Windows PC, with the user's own license and access. Measure Killer needs a license for every analysis: a paid license or a free trial. The free version is not enough. They only read: nothing in Power BI is changed.

Rules:
- Before a tool whose name starts with service_ (anything in the Power BI service), tell the user that a sign-in window opens in their browser and that they must sign in. For a semantic model on a Premium or Fabric capacity a second sign-in window opens as well: a Microsoft window titled "Sign in to your account", outside the browser. The user signs in once: the service_ calls after the first one use the same sign-in, until service_sign_out, a cancelled run, or an hour without a call. The sign-in is kept in memory only, never in a file.
- Prefer local_analyze_open_file when the file is open in Power BI Desktop: no sign-in. Always pass the report files that use the model (also the model's own .pbix/.pbip). Without them everything only a visual uses reads Unused.
- A long run returns status "running" and a job_id: call get_job until it is done. If 'attention' lines appear (a sign-in, a device code), pass them to the user at once. When an answer has 'tell_user_now', a sign-in window has just opened on the user's PC (or a device code waits): say that text to the user in your reply before any other call, then call get_job. The user may not connect the window with their request unless you say so.
- Read 'missing' before you call anything safe to remove. A column or measure that only a missing or inaccessible report uses reads Unused. Never say something can be removed without saying which reports and models the result rests on.
- Broken DAX is a bug of the model: report it before the unused objects.
- How to report a finished analysis, in this order: (1) 'used_share': how much of the model or item is used, as a size and in percent. (2) Broken DAX, if any. (3) For a semantic model, 'guide': the suggestions of Measure Killer as numbered next steps, in their order. Removing what is unused is the first step, and the unused objects are its detail, not the headline. (4) Lineage, printed in the chat itself as an indented tree or a table, never as a file the user has to open: 'item_lineage' (what feeds the item and what is built on it), then 'column_lineage.tables' (source tables to model tables to report pages). (5) The offers in 'offer_next'. Item lineage and column lineage belong to every result: print what the answer has, and offer the rest. For the path of one column or measure use get_column_lineage on the run you already have: it needs no new analysis and no sign-in.
- Results stay in files on the user's PC (run_id). Use query_results to dig into them instead of asking for everything at once.
- 'hints' name follow-up analyses as CLI commands. Offer them to the user in plain words; when they agree, use the matching tool (an --out/--unused-only hint is usually answered from the saved files with query_results, without a new run). Do not run them on your own: some reload the model or open a sign-in window.
- Report usage details hold e-mail addresses: do not show them further than the user asked.
- XMLA: a semantic model on a Premium or Fabric capacity is read through XMLA, which is the second sign-in window. There is no switch to skip it and none is needed: when that sign-in is cancelled or fails, and for every model in a Pro workspace, Measure Killer reads the model with the DAX INFO functions on its own, and the result is the same. Say so in one sentence, not as a problem. Only when the Power BI service refuses the INFO functions too ('info_functions_refused' in the answer) is the model not analyzed: the tenant is not enabled for them yet, and the user contacts Measure Killer (https://measurekiller.com/contact?topic=support#form) with their tenant ID to have it enabled.
- A clean TMDL copy is the one thing that needs XMLA. Without it the guide still holds: the user does the steps by hand, and for the first step you give them the full list of what is unused ('unused_objects_file', or query_results on usage.json).
- Versions: the connector and Measure Killer are released apart. mk_status gives the installed Measure Killer version, and a finished run names it ('measure_killer_version'). This connector was tested with Measure Killer ${TESTED_UP_TO}. When a tool says it needs a newer Measure Killer, tell the user to update it. When mk_status says the installed one is newer than tested, everything here still works; for a command these tools do not have, read get_cli_guide and say what the installed version offers rather than guess.
- Exit code 4 means no license, and the free version of Measure Killer is not enough. Point the user to a free trial first: ${TRIAL_URL}. A trial comes as a license key and a signature by e-mail, which the user enters in the Measure Killer app (License > Enter your license). Only if their company may already have bought Measure Killer, offer the license.json file instead (upload in the app, or license_activate). Never ask for a key or a signature in the chat, and keep this answer short.
- For anything these tools do not cover, get_cli_guide gives the full guide of the installed version.`;

const server = new McpServer({ name: "measure-killer", version: VERSION }, { instructions: INSTRUCTIONS });

// ---------- helpers ----------

const text = (obj, isError = false) => ({
  content: [{ type: "text", text: typeof obj === "string" ? obj : JSON.stringify(obj, null, 1) }],
  isError,
});

async function requireCli() {
  const found = await findCli();
  if (found.exe) return found.exe;
  if (process.platform !== "win32" && !found.tried.length)
    throw new Error(
      "Measure Killer runs on Windows only, and this computer is not a Windows PC. These tools start the measurekiller-cli.exe of a Measure Killer installation " +
        "(3.0.3 or newer, https://measurekiller.com), so use Claude on the Windows PC where Measure Killer is installed."
    );
  throw new Error(
    "measurekiller-cli.exe was not found. It comes with Measure Killer 3.0.3 or newer for Windows (https://measurekiller.com). " +
      "Install or update Measure Killer, or point to it: the MK_CLI_PATH environment variable, or 'Path to measurekiller-cli.exe' in the settings of the Measure Killer extension in Claude Desktop. Tried: " +
      (found.tried.join(", ") || "nothing")
  );
}

function absPath(p, what) {
  if (!path.isAbsolute(p)) throw new Error(`${what} must be a full path, not '${p}'.`);
  return p;
}

const fileIn = (dir, name) => path.join(dir, name);

function redactArgs(args, runDir) {
  const out = args.map((a) => (runDir && a.startsWith(runDir) ? "<run folder>" + a.slice(runDir.length) : a));
  for (const flag of ["--key", "--signature"]) {
    const i = out.indexOf(flag);
    if (i >= 0 && i + 1 < out.length) out[i + 1] = "***";
  }
  return out.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(" ");
}

let missingBefore = new Set();

// An error of the Power BI service that usually passes on its own. The CLI prints it as a warning for one
// workspace ("Could not load the lineage of [X]: Forbidden 403: ... Tenant not authorized for cluster") and
// goes on without what that workspace holds. A service run that shows it runs a second time, once.
const PASSING_ERROR = /Tenant not authorized for cluster/i;
const passingErrorLines = (lines) => [...new Set(lines.map((l) => l.trim()).filter((l) => PASSING_ERROR.test(l)))];
/** The workspaces those lines name, in the square brackets the CLI puts around a name. */
function namesIn(lines) {
  return [...new Set(lines.map((l) => l.match(/\[(.+)\]: /)?.[1]).filter(Boolean))];
}
const some = (names) => `${names.slice(0, 20).join(", ")}${names.length > 20 ? ", ..." : ""}`;

/** The 'retry' line of a run that ran twice. */
function retryNote(job) {
  const first = passingErrorLines(job.firstTry.stderrLines);
  const again = passingErrorLines(job.stderrLines);
  const count = (lines) => `${namesIn(lines).length || lines.length} workspace(s)${namesIn(lines).length ? ` (${some(namesIn(lines))})` : ""}`;
  let note = `This command ran twice. The first try hit an error of the Power BI service that usually passes ('Tenant not authorized for cluster') for ${count(first)}. `;
  note += again.length
    ? `The second try hit it again for ${count(again)}. This answer is the second try, and what those workspaces hold is not in it: counts can be too low and an item can be missing. Tell the user. No third try runs on its own; the same call later can fill the gap.`
    : "The second try did not. This answer is the second try.";
  if (job.firstTry.folder) note += " The files of the first try are in the folder 'first-try' of the run folder.";
  return note;
}

/** "Could not open [M] in [W] through XMLA (<a long exception>). Loading ..." with the exception cut short. */
function shortXmla(line) {
  return line.replace(/(through XMLA) \((.*)\)(\. Loading it with the INFO functions instead\.?)/, (_all, a, why, b) => `${a} (${why.length > 90 ? why.slice(0, 90).trimEnd() + "..." : why})${b}`);
}

/** The answer every finished run shares. */
function baseResult(job) {
  const notes = notableLines(job.stderrLines);
  const code = job.code;
  const res = {
    status: "done",
    run_id: job.runId,
    command: `measurekiller-cli ${redactArgs(job.args, job.runDir)}`,
    exit_code: code,
    exit_meaning: job.cancelled ? "Cancelled." : job.timedOut ? "Stopped: the run took too long." : EXIT_MEANING[code] || "Unknown exit code.",
    elapsed_seconds: Math.round(((job.endedAt || Date.now()) - job.startedAt) / 1000),
  };
  if (job.spawnError) res.spawn_error = job.spawnError;
  if (cliVersion()) res.measure_killer_version = cliVersion().join(".");
  if (job.signInReused) res.sign_in = "The sign-in of this session was used again: no window opened.";
  // The CLI prints the whole exception of a failed XMLA connection, once per model and again as a warning: one short line each is enough.
  const xmlaLine = workaroundApplies("short_xmla_lines") ? shortXmla : (l) => l;
  const attention = [...new Set(job.attention.map(xmlaLine))];
  if (attention.length) res.attention = attention;
  notes.warnings = [...new Set(notes.warnings.map(xmlaLine))].filter((w) => !attention.includes(w));
  const all = job.stderrLines.join("\n");
  const noXmla = [...new Set([...all.matchAll(/Could not open \[(.+?)\] in \[.+?\] through XMLA/g)].map((m) => m[1]))];
  if (noXmla.length)
    res.read_without_xmla = `XMLA did not open for ${noXmla.length} semantic model(s) (${some(noXmla)}), because the second sign-in was cancelled or failed. Measure Killer read them with the DAX INFO functions instead, on its own, and the result is the same. Nothing has to be switched off, and the next run tries XMLA again. Only a clean TMDL copy needs XMLA.`;
  const refused = [...new Set([...all.matchAll(/refused the DAX query on the semantic model \[(.+?)\]/g)].map((m) => m[1]))];
  if (refused.length)
    res.info_functions_refused = `The Power BI service refused the DAX INFO queries on ${refused.length} semantic model(s) (${some(refused)}), so they are not in this result. The tenant is not enabled for these queries yet. Tell the user to contact Measure Killer at https://measurekiller.com/contact?topic=support#form with their tenant ID: Measure Killer has the tenant enabled. For a model on a capacity, signing in in the XMLA window ('Sign in to your account') avoids the INFO functions altogether.`;
  if (notes.errors.length) res.errors = notes.errors;
  if (code !== 0) {
    // An ordinary error of the CLI is one plain line without a prefix ("No workspace named 'X' that this account can open."),
    // so on a failure also give the last lines that are neither progress nor part of another list.
    const listed = new Set([...notes.errors, ...notes.warnings, ...notes.missing].map((l) => l.trim()));
    const tail = job.stderrLines
      .map((l) => l.trim())
      // Every progress line of the CLI ends with "..." ("Finding the uses in [X]...", "Checking the best-practice rules of [X]...").
      .filter((l) => l && !listed.has(l) && !l.startsWith("Hint: ") && !l.endsWith("...") && !/^(Loading|Loaded \d|Analy[sz]ing|Analy[sz]ed|Scanning|Writing|Saved|Checking the license|License:|Signed in|Opening a browser|Missing from the result)/.test(l))
      .slice(-6);
    if (tail.length) res.errors = [...(res.errors || []), ...tail];
    res.result_note = "The command did not finish. A count of 0 or an empty list in this answer means 'not produced', not 'none found'.";
  }
  if (job.runDir) {
    const missing = readJson(fileIn(job.runDir, "missing.json"));
    if (missing !== undefined) res.missing = summarizeMissing(missing);
    if (Array.isArray(missing)) job.missingNow = missing;
    if (job.inShell && Array.isArray(missing)) {
      // In the shell the list of missing items covers every command since the sign-in, not only this one:
      // a failure stays in it until a later command loads the same thing without an error.
      // A failed row is from an earlier run when it was in the list before AND no line of this run names it.
      // The CLI names what it loads in square brackets ("Loading workspace 3 of 36: [X]...", "Could not load the lineage of [X]: ...").
      const key = (r) => [r.status, r.item_type, r.item_id, r.item_name, r.reason].join("\u0001");
      if (!job.signInReused) missingBefore = new Set();
      const lines = job.stderrLines.join("\n");
      const named = (r) => {
        const name = /^Workspace\b/.test(r.item_type || "") ? r.workspace_name || r.item_name : r.item_name;
        return Boolean(name) && lines.includes(`[${name}]`);
      };
      const earlier = missing.filter((r) => r.status === "Failed" && missingBefore.has(key(r)) && !named(r));
      if (earlier.length) {
        const now = missing.filter((r) => !earlier.includes(r));
        job.missingNow = now;
        res.missing = now.length ? summarizeMissing(now) : "nothing in this run. See 'missing_from_earlier_runs'.";
        res.missing_from_earlier_runs = {
          note: `${earlier.length} of the ${missing.length} rows in missing.json failed in an earlier run of this sign-in, and this run did not load them again. They say nothing about this result.`,
          items: earlier.slice(0, 50).map((r) => pick(r, ["item_type", "item_name", "workspace_name", "reason"])),
        };
      }
      missingBefore = new Set(missing.map(key));
    }
  }
  if (job.firstTry) res.retry = retryNote(job);
  if (res.missing === undefined && notes.missing.length) res.missing = notes.missing;
  if (notes.warnings.length) res.warnings = notes.warnings;
  if (notes.hints.length) res.hints = notes.hints;
  if (job.runDir) res.files = { folder: job.runDir, names: listFiles(job.runDir) };
  return res;
}

/** Starts a CLI run and waits up to WAIT_MS. Returns its result, or a "running" status with a job_id. */
// The service commands that load semantic models: on a capacity they open the XMLA sign-in window, and print no line for it.
const XMLA_COMMANDS = new Set(["model", "dataflow", "lakehouse", "warehouse", "sql-database", "datasource"]);

// The version of the installed Measure Killer, read once per session beside the first run (mk_status reads it too).
// A run does not wait for it, except for a tool that names a lowest version in TOOL_NEEDS.
let versionRead;
function readCliVersion(exe) {
  if (cliVersion()) return Promise.resolve();
  return (versionRead ??= runOnce(exe, ["--version"], 60_000).then((v) => void setCliVersion(v.stdout.trim() || v.stderr.trim())).catch(() => {}));
}

async function run({ label, args, finalize, useRunDir = true, extra, service = false, tool }) {
  const exe = await requireCli();
  const version = readCliVersion(exe);
  if (tool) await version;
  const tooOld = tooOldFor(tool);
  if (tooOld) return text({ error: tooOld, measure_killer_version: cliVersion().join(".") }, true);
  let runId, dir;
  if (useRunDir) ({ runId, dir } = newRunDir(label));
  const fullArgs = typeof args === "function" ? args(dir) : args;
  if (service && DEVICE_CODE && !fullArgs.includes("--device-code")) fullArgs.push("--device-code");

  const token = extra?._meta?.progressToken;
  let open = true, n = 0;
  const onLine = (line) => {
    if (!open || token === undefined || !line.trim()) return;
    extra.sendNotification({ method: "notifications/progress", params: { progressToken: token, progress: ++n, message: line.trim().slice(0, 200) } }).catch(() => {});
  };
  // A service run that hit the passing error of the Power BI service runs a second time, once.
  const retryWhen = service && RETRY ? (j) => workaroundApplies("second_try") && passingErrorLines(j.stderrLines).length > 0 : undefined;
  const job = (service && ONE_SIGN_IN ? startShellJob : startJob)({ exe, args: fullArgs, label, runDir: dir, finalize, onLine, retryWhen });
  job.runId = runId;
  try {
    return await respond(job, WAIT_MS);
  } finally {
    open = false;
  }
}

// A sign-in window opens while the tool call is still running, and the user sees nothing of the call. So a run
// that waits for a sign-in answers at once, with a text for the user: they may not connect the window with
// their request. It answers half a second after the window opened, also when the sign-in then passes by itself
// (an account already signed in in the browser: 3 seconds on the PC it was measured on): the window is as
// unexplained then. MK_SIGN_IN_GRACE_SECONDS makes it wait longer.
const SIGN_IN_GRACE_MS = Number(process.env.MK_SIGN_IN_GRACE_SECONDS ?? 0.5) * 1000;
const signInWaiting = (job, now = false) =>
  Boolean(job.signIn && !job.signIn.done && !job.signIn.told && job.status !== "done" && (now || job.signIn.deviceCode || Date.now() - job.signIn.askedAt >= SIGN_IN_GRACE_MS));

function signInText(job) {
  const second = job.args[0] === "service" && XMLA_COMMANDS.has(job.args[1])
    ? " If the semantic model is on a Premium or Fabric capacity, a second window titled 'Sign in to your account' opens after it, outside the browser and sometimes behind other windows: please sign in there as well."
    : "";
  if (job.signIn.deviceCode) return `${job.signIn.line} This sign-in belongs to your request: the analysis goes on by itself once you have entered the code and signed in.${second}`;
  return `Measure Killer has just opened a sign-in window in your web browser. It belongs to this request: please sign in there with the account you use for Power BI. If that account is already signed in in the browser, the window passes by itself and you can close it. The analysis goes on by itself as soon as the sign-in is done.${second}`;
}

/** Waits for the end of a run, up to waitMs, or until it waits for a sign-in the user has not been told about. */
async function waitForJobOrSignIn(job, waitMs) {
  const end = Date.now() + waitMs;
  for (;;) {
    const left = end - Date.now();
    if (await waitForJob(job, Math.max(0, Math.min(left, 250)))) return true;
    if (left <= 250 || signInWaiting(job)) return false;
  }
}

async function respond(job, waitMs) {
  const finished = await waitForJobOrSignIn(job, waitMs);
  if (!finished) {
    const tell = signInWaiting(job, true) ? signInText(job) : undefined;
    if (tell) job.signIn.told = true;
    return text({
      status: "running",
      tell_user_now: tell,
      job_id: job.id,
      run_id: job.runId,
      elapsed_seconds: Math.round((Date.now() - job.startedAt) / 1000),
      attention: job.attention.length ? job.attention : undefined,
      last_progress: job.lastProgress || job.stderrLines.filter((l) => l.trim()).slice(-1)[0],
      xmla_sign_in:
        job.args[0] === "service" && XMLA_COMMANDS.has(job.args[1])
          ? "If a model of this run is on a Premium or Fabric capacity, a second Microsoft sign-in window ('Sign in to your account', outside the browser) opens after the browser sign-in. It can sit behind other windows. The run waits there without a time limit and prints no line for it: ask the user to look for that window. If they close it instead, Measure Killer reads the model with the DAX INFO functions and the run goes on."
          : undefined,
      next: tell
        ? "Say 'tell_user_now' to the user in your reply now, in their language and before any other call: the window has opened on their PC and they may not know it belongs to this request. Then call get_job with this job_id, which waits while they sign in."
        : "Call get_job with this job_id. Pass any 'attention' lines (sign-in, device code) to the user now.",
    });
  }
  if (!job.result) {
    const base = baseResult(job);
    try {
      job.result = job.finalize ? job.finalize(job, base) : base;
    } catch (e) {
      job.result = { ...base, finalize_error: String(e.message || e) };
    }
  }
  return text(job.result, job.code !== 0);
}

const includeEnum = _enum(["best_practices", "rules", "suggestions", "broken_dax", "broken_visuals"]);
const INCLUDE_FILES = {
  best_practices: ["--best-practices", "best_practices.json"],
  rules: ["--rules", "rules.json"],
  suggestions: ["--suggestions", "suggestions.json"],
  broken_dax: ["--broken-dax", "broken_dax.json"],
  broken_visuals: ["--broken-visuals", "broken_visuals.json"],
};

const modelAnalysisOptions = {
  include: array(includeEnum).optional().describe("Extra results to save. Default: all of them (they come from the same analysis)."),
  column_lineage: _enum(["none", "json", "html"]).optional().describe("Column-level lineage: 'json' for you to read and print in the chat, 'html' only when the user asks for a web page. Default for a semantic model: 'json', so every analysis comes with the lineage of the whole model. 'none' skips it."),
  lineage_of: string().optional().describe("Start the column lineage at one object: Table[Column], Table[Measure], [Measure] or visual:VISUAL_ID."),
  clean_tmdl_path: string().optional().describe("Full path of a folder, .zip or .tmdl to write the model without what nothing uses. Never the definition folder of a PBIP project unless the user asked for exactly that."),
  allow_overwrite_project_folder: boolean().optional().describe("Only true when the user asked to write the clean TMDL into their PBIP project folder."),
  ignore_rules: array(string()).optional().describe("rule_id values of best-practice rules to skip, e.g. OBJECTS_WITH_NO_DESCRIPTION."),
};

const itemColumnLineage = _enum(["none", "json", "html"]).optional().describe("Column-level lineage: 'json' for you to read and print in the chat, 'html' only when the user asks for a web page. Default none.");

function modelAnalysisArgs(dir, o) {
  const a = ["--out", fileIn(dir, "usage.json"), "--failed", fileIn(dir, "missing.json")];
  for (const k of o.include?.length ? o.include : Object.keys(INCLUDE_FILES)) a.push(INCLUDE_FILES[k][0], fileIn(dir, INCLUDE_FILES[k][1]));
  // A model analysis always saves the column lineage as data, so Claude can print the lineage in the chat.
  addLineageArgs(a, dir, { ...o, column_lineage: o.column_lineage || "json" });
  if (o.clean_tmdl_path) {
    absPath(o.clean_tmdl_path, "clean_tmdl_path");
    const p = o.clean_tmdl_path;
    const inProject = /\.(SemanticModel|Dataset)([\\/]|$)/i.test(p) || /[\\/]definition[\\/]?$/i.test(p);
    if (inProject && !o.allow_overwrite_project_folder)
      throw new Error("clean_tmdl_path points into a PBIP project; its .tmdl files would be replaced. Write to another folder or a .zip, or set allow_overwrite_project_folder when the user asked for exactly that.");
    a.push("--clean-tmdl", p);
  }
  for (const r of o.ignore_rules || []) a.push("--ignore-rule", r);
  return a;
}

function addLineageArgs(a, dir, o) {
  if (o.column_lineage && o.column_lineage !== "none") a.push("--column-lineage", fileIn(dir, `column_lineage.${o.column_lineage}`));
  if (o.lineage_of) {
    if (!o.column_lineage || o.column_lineage === "none") throw new Error("lineage_of needs column_lineage 'json' or 'html'.");
    a.push("--lineage-of", o.lineage_of);
  }
}

function finalizeModel(job, base, service) {
  const d = job.runDir;
  const rows = readJson(fileIn(d, "usage.json"));
  // The order is the order Claude reports in: how much is used, broken DAX, the guide, the detail, the lineage.
  const r = { ...base, summary: job.stdout.trim() || undefined };
  const share = usedShare(rows);
  if (share) r.used_share = share;
  const broken = summarizeBrokenDax(readJson(fileIn(d, "broken_dax.json")));
  if (broken?.number_of_broken_dax) r.broken_dax = broken;
  const sug = summarizeSuggestions(readJson(fileIn(d, "suggestions.json")));
  if (sug) r.guide = sug;
  // The first step of the guide by hand: a clean TMDL copy needs XMLA, the list of what is unused does not.
  let unusedCount = 0;
  try { unusedCount = writeUnusedCsv(rows, fileIn(d, "unused_objects.csv")); } catch { /* the list is an extra: the answer goes on without it */ }
  if (unusedCount) {
    r.unused_objects_file = fileIn(d, "unused_objects.csv");
    if (r.guide) r.guide.first_step_by_hand = `A clean TMDL copy (clean_tmdl_path) does the first step in one go, but it needs XMLA: a model on a Premium or Fabric capacity with the second sign-in${service ? "" : " (a file open in Power BI Desktop always works)"}. Without it the user removes the objects by hand, and every other step is done by hand anyway. Offer the full list of the ${unusedCount} objects that are not used: print it in the chat (query_results on usage.json with unique_objects and where {"is_used": ["Unused", "Used by unused"]}), or give them the file 'unused_objects_file', which opens in Excel.`;
    if (r.files) r.files.names = listFiles(d);
  }
  r.usage = summarizeUsage(rows);
  const rules = summarizeRules(readJson(fileIn(d, "rules.json")));
  if (rules) r.best_practice_rules = { ...rules, violated: rules.violated.slice(0, 20) };
  const bv = readJson(fileIn(d, "broken_visuals.json"));
  if (Array.isArray(bv) && bv.length) r.broken_visuals = { count: bv.length, first: bv.slice(0, 15).map((x) => pick(x, ["report_name", "page_name", "visual_name", "visual_type", "table_name", "artifact_name", "description"])) };
  addLineageSummary(r, d);
  const users = usedBy(rows);
  if (users || r.column_lineage?.items) {
    r.item_lineage = {
      print_in_chat: "Print this in the chat as a tree or a table: what feeds the model, then what is built on it.",
      flows: r.column_lineage?.items,
      used_by: users?.items,
      used_by_truncated: users?.truncated,
      note: service
        ? "'flows' come from the column lineage: sources to this model to reports. 'used_by' are the reports and models that use at least one object of this model, as far as this run could read them (see 'missing'); the model itself is listed for its own measures, relationships and calculated columns. First level only."
        : "'flows' come from the column lineage: sources to this model to reports. 'used_by' are the report files given to this run that use at least one object of the model; the model itself is listed for its own measures, relationships and calculated columns. A report that was not given is not here.",
    };
    if (r.column_lineage?.items) delete r.column_lineage.items;
  }
  if (rows) r.offer_next = lineageOffers(r, service ? "model" : "local");
  return r;
}

function addLineageSummary(r, d) {
  if (existsSync(fileIn(d, "column_lineage.json"))) r.column_lineage = summarizeColumnLineage(readJson(fileIn(d, "column_lineage.json")));
  if (existsSync(fileIn(d, "column_lineage.html"))) r.column_lineage_page = fileIn(d, "column_lineage.html");
}

/** What to offer the user at the end of every finished analysis: the item lineage and the column lineage that are not in the answer yet. */
function lineageOffers(r, kind) {
  const offers = [];
  if (kind === "model") offers.push("Item lineage on every level and in every workspace (reports, models built on this one, dataflows, Fabric items): service_downstream_lineage with item_kind 'model' and this model. It is quick and loads no model. Print its list in the chat.");
  if (kind === "item") offers.push("Item lineage, everything downstream of this item on every level: service_downstream_lineage with this item. It is quick. Print its list in the chat.");
  if (kind === "local") offers.push("A local run only knows the report files it was given. For a published model, service_downstream_lineage lists every report and model built on it in the Power BI service.");
  if (r.column_lineage && !r.column_lineage.roots) offers.push("Column lineage of one column or measure, step by step from its source to every visual that uses it: get_column_lineage with this run_id and Table[Column] or [Measure]. It reads the lineage this run saved, so there is no new analysis and no sign-in. Ask the user which column or measure, then print the path in the chat.");
  else if (!r.column_lineage) offers.push("Column lineage of one column or measure, step by step from its source to every visual that uses it: the same tool again with column_lineage 'json' and lineage_of. Ask the user which column or measure, then print the path in the chat.");
  if (!r.column_lineage && !r.column_lineage_page) offers.push("Column lineage of the whole item, from the source tables to the readers: the same tool again with column_lineage 'json'. Print it in the chat.");
  return offers;
}

const ws = {
  workspace: string().optional().describe("Workspace name as shown in Power BI."),
  workspace_id: string().optional().describe("Workspace ID. Use it when two workspaces share a name."),
};
function wsArgs(o) {
  if (o.workspace_id) return ["--workspace-id", o.workspace_id];
  if (o.workspace) return ["--workspace", o.workspace];
  throw new Error("Give workspace or workspace_id. service_list_workspaces lists them.");
}
function itemArgs(o, nameFlag, idFlag, what) {
  if (o.id) return [idFlag, o.id];
  if (o.name) return [nameFlag, o.name];
  throw new Error(`Give the name or the id of the ${what}. service_list_workspace_items lists them.`);
}

const RO = { readOnlyHint: true, destructiveHint: false, idempotentHint: true };
const RO_SERVICE = { ...RO, openWorldHint: true };

function safe(fn) {
  return async (args, extra) => {
    try {
      return await fn(args, extra);
    } catch (e) {
      return text(String(e?.message || e), true);
    }
  };
}

// ---------- tools: setup ----------

server.registerTool(
  "mk_status",
  {
    title: "Check Measure Killer",
    description: "Finds measurekiller-cli.exe on this PC, shows its version and checks the Measure Killer license with the license server (no sign-in): 'license_ok' says whether analyses can run. Call it first when a tool fails or before the first analysis.",
    inputSchema: {},
    annotations: RO,
  },
  safe(async () => {
    const found = await findCli();
    if (!found.exe) return text({ cli: null, tried: found.tried, fix: "Install or update Measure Killer 3.0.3 or newer, or set the path in the extension's settings." }, true);
    // The first start after an install can be slow enough to come back empty: ask once more.
    let v = await runOnce(found.exe, ["--version"], 60_000);
    if (!(v.stdout.trim() || v.stderr.trim())) v = await runOnce(found.exe, ["--version"], 120_000);
    const version = setCliVersion(v.stdout.trim() || v.stderr.trim());
    const lic = await runOnce(found.exe, ["license", "check", "--json"], 90_000);
    let license;
    try { license = JSON.parse(lic.stdout); } catch { license = lic.stdout.trim() || undefined; }
    // Installed but no license is a state the user can act on, not a failed call: only another exit code is an error.
    return text({
      cli: found.exe,
      found_through: found.source,
      version: v.stdout.trim() || v.stderr.trim() || undefined,
      version_note: v.stdout.trim() || v.stderr.trim()
        ? (version && (tooOldFor(undefined, version) || newerThanTested(version))) || undefined
        : "The program did not print its version (it may still be starting for the first time). It is installed: the license check below ran.",
      tested_with: `Measure Killer ${TESTED_UP_TO}`,
      license_ok: lic.code === 0,
      license_exit_code: lic.code,
      license,
      license_meaning: lic.code === 0 ? "A valid license is saved." : EXIT_MEANING[lic.code] || lic.stderr.trim().split(/\r?\n/).slice(-3).join(" "),
      results_folder: outputRoot(),
      sign_in: DEVICE_CODE ? "device code" : "browser window",
    }, lic.code !== 0 && lic.code !== 4);
  })
);

server.registerTool(
  "license_activate",
  {
    title: "Save a Measure Killer license",
    description: "Saves a Measure Killer license on this PC from a license.json file, which a company gets when it buys Measure Killer. A trial has no file: it comes as a license key and a signature by e-mail, and the user enters those in the Measure Killer app (License > Enter your license), not here. The license server verifies the file first. Ask the user to close the Measure Killer desktop app before, as it writes its own license back. Never ask for a key or a signature in the chat.",
    inputSchema: { license_file: string().describe("Full path of the license.json file.") },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
  safe(async ({ license_file }) => {
    absPath(license_file, "license_file");
    const exe = await requireCli();
    const r = await runOnce(exe, ["license", "activate", "--file", license_file, "--json"], 120_000);
    const lines = r.stderr.split(/\r?\n/).filter((l) => l.trim() && !/key|signature/i.test(l));
    const meaning = r.code === 0 ? "Saved." : r.code === 4 ? "The license server did not accept the license in this file. The license saved before is as it was. 'messages' has the reason." : EXIT_MEANING[r.code];
    return text({ exit_code: r.code, meaning, output: r.stdout.trim() || undefined, messages: lines.slice(-5) }, r.code !== 0);
  })
);

let guideCache;
server.registerTool(
  "get_cli_guide",
  {
    title: "Read the Measure Killer CLI guide",
    description: "The guide of the installed Measure Killer command line (Markdown). Without 'section' it lists the sections. Use it for details these tools leave out: the columns of each table, what a status means, known problems.",
    inputSchema: { section: string().optional().describe("A heading, or part of one, e.g. 'saved tables', 'What is missing', 'service datasource'.") },
    annotations: RO,
  },
  safe(async ({ section }) => {
    if (!guideCache) {
      const exe = await requireCli();
      const r = await runOnce(exe, ["guide"], 60_000);
      if (r.code !== 0) return text(r.stderr || "guide failed", true);
      guideCache = r.stdout;
    }
    const lines = guideCache.split(/\r?\n/);
    const heads = lines.map((l, i) => [l, i]).filter(([l]) => /^#{1,3} /.test(l));
    if (!section) return text("Sections:\n" + heads.map(([l]) => l).join("\n"));
    const s = section.toLowerCase();
    const hit = heads.find(([l]) => l.toLowerCase().includes(s));
    if (!hit) return text(`No section matches '${section}'. Sections:\n` + heads.map(([l]) => l).join("\n"), true);
    const level = hit[0].match(/^#+/)[0].length;
    const end = heads.find(([l, i]) => i > hit[1] && l.match(/^#+/)[0].length <= level);
    return text(lines.slice(hit[1], end ? end[1] : undefined).join("\n"));
  })
);

// ---------- tools: local (Power BI Desktop) ----------

server.registerTool(
  "local_list_open_files",
  {
    title: "List files open in Power BI Desktop",
    description: "Lists the files open in Power BI Desktop on this PC, with name and local server port. No sign-in.",
    inputSchema: {},
    annotations: RO,
  },
  safe(async (_a, extra) =>
    run({
      label: "local-models",
      useRunDir: false,
      args: ["local", "models", "--json"],
      extra,
      finalize: (job, base) => {
        let files;
        try { files = JSON.parse(job.stdout || "[]"); } catch { files = job.stdout.trim(); }
        return { ...base, open_files: files, note: Array.isArray(files) && !files.length ? "No file is open in Power BI Desktop." : undefined };
      },
    })
  )
);

server.registerTool(
  "local_analyze_open_file",
  {
    title: "Analyze a file open in Power BI Desktop",
    description:
      "How much of a model open in Power BI Desktop is used (size and percent), its unused columns, measures and tables, the 'Clean your model' suggestions as a step-by-step guide, best-practice rules, broken DAX and visuals, item and column lineage and, on request, a clean TMDL copy. No sign-in. Pass every report file that uses the model, the model's own .pbix/.pbip included.",
    inputSchema: {
      model: string().optional().describe("Name from local_list_open_files. Not needed when one file is open."),
      server: string().optional().describe("localhost:PORT or the port, when the name is not found."),
      report_files: array(string()).optional().describe("Full paths of .pbix, .pbip, .pbit, .rdl or .xlsx files that use the model."),
      report_folder: string().optional().describe("Full path of a folder: every report file directly in it is added."),
      allow_no_reports: boolean().optional().describe("Only true when the user confirmed that no report file should be read. Then everything only a visual uses reads Unused."),
      ...modelAnalysisOptions,
    },
    annotations: RO,
  },
  safe(async (o, extra) => {
    if (!o.report_files?.length && !o.report_folder && !o.allow_no_reports)
      throw new Error("Ask the user for the report files that use this model (also the model's own .pbix or .pbip) and pass them in report_files or report_folder. Without them everything only a visual uses reads Unused.");
    return run({
      label: `local-${o.model || "model"}`,
      extra,
      args: (dir) => {
        const a = ["local", "analyze"];
        if (o.model) a.push("--model", o.model);
        if (o.server) a.push("--server", o.server);
        for (const f of o.report_files || []) a.push("--report", absPath(f, "report_files"));
        if (o.report_folder) a.push("--report-folder", absPath(o.report_folder, "report_folder"));
        return [...a, ...modelAnalysisArgs(dir, o)];
      },
      finalize: (job, base) => finalizeModel(job, base, false),
    });
  })
);

// ---------- tools: Power BI service ----------

server.registerTool(
  "service_list_workspaces",
  {
    title: "List Power BI workspaces",
    description: "Lists the workspaces the signed-in user can open, with ID, type and capacity SKU, at most 100 at a time: pass name_contains when the user named a workspace. The first service_ call of a session opens a browser sign-in window; later calls use that sign-in again.",
    inputSchema: { name_contains: string().optional().describe("Only workspaces whose name contains this text.") },
    annotations: RO_SERVICE,
  },
  safe(async ({ name_contains }, extra) =>
    run({
      label: "workspaces",
      service: true,
      extra,
      args: (dir) => ["service", "workspaces", "--out", fileIn(dir, "workspaces.json"), "--failed", fileIn(dir, "missing.json")],
      finalize: (job, base) => {
        let rows = readJson(fileIn(job.runDir, "workspaces.json")) || [];
        if (name_contains) rows = rows.filter((r) => String(r.WorkspaceName).toLowerCase().includes(name_contains.toLowerCase()));
        // Name, ID, type and SKU are what a workspace is picked by; the full rows stay in workspaces.json.
        const short = (w) => { const p = pick(w, ["WorkspaceName", "WorkspaceId", "WorkspaceType", "CapacitySku"]); return Object.keys(p).length ? p : w; };
        return { ...base, count: rows.length, workspaces: rows.slice(0, 100).map(short), truncated: rows.length > 100 ? `Only the first 100 of ${rows.length} are listed. Call again with name_contains, or use query_results on workspaces.json of this run.` : undefined };
      },
    })
  )
);

server.registerTool(
  "service_list_workspace_items",
  {
    title: "List the items of a workspace",
    description: "Lists the semantic models, reports, paginated reports, dataflows, lakehouses, warehouses and Fabric SQL databases of one workspace, with IDs. The first service_ call of a session opens a browser sign-in window; later calls use that sign-in again.",
    inputSchema: {
      ...ws,
      types: array(_enum(["model", "report", "paginated-report", "dataflow", "lakehouse", "warehouse", "sql-database"])).optional().describe("Only these kinds (faster)."),
    },
    annotations: RO_SERVICE,
  },
  safe(async (o, extra) =>
    run({
      label: `items-${o.workspace || o.workspace_id}`,
      service: true,
      extra,
      args: (dir) => {
        const a = ["service", "items", ...wsArgs(o)];
        for (const t of o.types || []) a.push("--type", t);
        return [...a, "--out", fileIn(dir, "items.json"), "--failed", fileIn(dir, "missing.json")];
      },
      finalize: (job, base) => {
        const rows = readJson(fileIn(job.runDir, "items.json")) || [];
        return { ...base, count: rows.length, items: rows.slice(0, 300).map((r) => pick(r, ["kind", "name", "id", "type", "workspace_id"])) };
      },
    })
  )
);

server.registerTool(
  "service_analyze_semantic_model",
  {
    title: "Analyze a semantic model in the service",
    description:
      "How much of one semantic model in the Power BI service is used (size and percent), and its unused columns, measures and tables, counting every model and report built on it in every workspace. Also the suggestions as a step-by-step guide, best-practice rules, broken DAX and visuals, item and column lineage, and on request a clean TMDL copy (clean TMDL needs a Premium/Fabric capacity). The first service_ call of a session opens a browser sign-in window; later calls use that sign-in again. For a model on a capacity, a second Microsoft sign-in window can open the first time. Takes minutes.",
    inputSchema: {
      ...ws,
      name: string().optional().describe("Semantic model name."),
      id: string().optional().describe("Semantic model ID."),
      ...modelAnalysisOptions,
    },
    annotations: RO_SERVICE,
  },
  safe(async (o, extra) =>
    run({
      label: `model-${o.name || o.id}`,
      service: true,
      extra,
      args: (dir) => ["service", "model", ...wsArgs(o), ...itemArgs(o, "--model", "--model-id", "semantic model"), ...modelAnalysisArgs(dir, o)],
      finalize: (job, base) => finalizeModel(job, base, true),
    })
  )
);

server.registerTool(
  "service_check_report",
  {
    title: "Check a report's best-practice rules",
    description: "Checks the pages, visuals, filters and bookmarks of one report against Measure Killer's best-practice rules. The first service_ call of a session opens a browser sign-in window; later calls use that sign-in again.",
    inputSchema: { ...ws, name: string().optional().describe("Report name."), id: string().optional().describe("Report ID.") },
    annotations: RO_SERVICE,
  },
  safe(async (o, extra) =>
    run({
      label: `report-${o.name || o.id}`,
      service: true,
      extra,
      args: (dir) => ["service", "report", ...wsArgs(o), ...itemArgs(o, "--report", "--report-id", "report"), "--out", fileIn(dir, "violations.json"), "--rules", fileIn(dir, "rules.json"), "--failed", fileIn(dir, "missing.json")],
      finalize: (job, base) => {
        const v = readJson(fileIn(job.runDir, "violations.json"));
        // No file: the check did not run (wrong name, no access). "0 violations" would read as a clean report.
        if (!Array.isArray(v)) return { ...base, summary: job.stdout.trim() || undefined };
        return {
          ...base,
          summary: job.stdout.trim() || undefined,
          rules: summarizeRules(readJson(fileIn(job.runDir, "rules.json"))),
          violations: v.length,
          first_violations: v.slice(0, 30).map((r) => pick(r, ["rule_id", "rule_severity", "violator_name", "violator_type", "violator_page_name"])),
        };
      },
    })
  )
);

server.registerTool(
  "service_report_usage",
  {
    title: "Report usage of a workspace",
    description: "Opens, users, page views and average load time per report of one workspace, most opened first. The first service_ call of a session opens a browser sign-in window; later calls use that sign-in again. Detail files (one row per open/page view/load, with e-mail addresses) are saved only on request.",
    inputSchema: {
      ...ws,
      report: string().optional().describe("Only reports with this name."),
      report_id: string().optional().describe("Only this report."),
      save_detail_files: boolean().optional().describe("Also save the detail tables (they hold e-mail addresses). Default false."),
    },
    annotations: RO_SERVICE,
  },
  safe(async (o, extra) =>
    run({
      label: `usage-${o.workspace || o.workspace_id}`,
      service: true,
      extra,
      args: (dir) => {
        const a = ["service", "report-usage", ...wsArgs(o)];
        if (o.report_id) a.push("--report-id", o.report_id);
        else if (o.report) a.push("--report", o.report);
        if (o.save_detail_files) a.push("--opens", fileIn(dir, "opens.json"), "--page-views", fileIn(dir, "page_views.json"), "--load-times", fileIn(dir, "load_times.json"));
        return [...a, "--json", "--failed", fileIn(dir, "missing.json")];
      },
      finalize: (job, base) => {
        let rows = [];
        try { rows = JSON.parse(job.stdout || "[]"); } catch {}
        return { ...base, reports_with_usage: rows.length, reports: rows.slice(0, 100) };
      },
    })
  )
);

const FABRIC = {
  dataflow: ["--dataflow", "--dataflow-id"],
  lakehouse: ["--lakehouse", "--lakehouse-id"],
  warehouse: ["--warehouse", "--warehouse-id"],
  "sql-database": ["--database", "--database-id"],
};
server.registerTool(
  "service_analyze_fabric_item",
  {
    title: "Analyze a dataflow, lakehouse, warehouse or SQL database",
    description:
      "Unused tables, views, queries and columns of one dataflow, lakehouse, warehouse or Fabric SQL database, counting every semantic model and dataflow that reads it, with their reports. Use it for 'can I drop this column?'. The first service_ call of a session opens a browser sign-in window; later calls use that sign-in again. For reader models on a capacity, a second Microsoft sign-in window can open the first time. Takes minutes.",
    inputSchema: {
      kind: _enum(["dataflow", "lakehouse", "warehouse", "sql-database"]),
      ...ws,
      name: string().optional(),
      id: string().optional(),
      column_lineage: _enum(["none", "json", "html"]).optional().describe("Column-level lineage: 'json' for you to read and print in the chat, 'html' only when the user asks for a web page. Default 'json', so every analysis comes with the lineage of the whole item. 'none' skips it."),
      lineage_of: string().optional().describe("schema.table, schema.table[column] or table for a database; Query[Column] for a dataflow."),
    },
    annotations: RO_SERVICE,
  },
  safe(async (o, extra) =>
    run({
      label: `${o.kind}-${o.name || o.id}`,
      service: true,
      extra,
      args: (dir) => {
        const [nf, idf] = FABRIC[o.kind];
        const a = ["service", o.kind, ...wsArgs(o), ...itemArgs(o, nf, idf, o.kind), "--out", fileIn(dir, "usage.json"), "--failed", fileIn(dir, "missing.json")];
        addLineageArgs(a, dir, { ...o, column_lineage: o.column_lineage || "json" });
        return a;
      },
      finalize: (job, base) => {
        const rows = readJson(fileIn(job.runDir, "usage.json"));
        const r = { ...base, summary: job.stdout.trim() || undefined };
        const share = usedShare(rows);
        if (share) r.used_share = share;
        r.usage = summarizeUsage(rows);
        const usedList = usedObjects(rows);
        if (usedList) r.used = usedList;
        addLineageSummary(r, job.runDir);
        if (r.column_lineage?.items) {
          r.item_lineage = { print_in_chat: "Print this in the chat as a tree or a table: what reads this item, level by level.", flows: r.column_lineage.items, note: "From the column lineage: this item to the models and dataflows that read it, to their reports, as far as this run could read them (see 'missing')." };
          delete r.column_lineage.items;
        }
        if (rows) r.offer_next = lineageOffers(r, "item");
        return r;
      },
    })
  )
);

server.registerTool(
  "service_analyze_data_source",
  {
    title: "What is read from an external data source",
    description:
      "Which tables and columns of a data source outside the tenant (SQL Server, PostgreSQL, Snowflake, Databricks, ...) the semantic models and dataflows of the named workspaces read, and whether the column they end in is used. Name the workspaces: without any, every workspace is scanned, which can take very long. Server and database not known: analyze one semantic model that reads the source with column_lineage 'json', then query_results on its column_lineage.json with where {\"Kind\":\"Artifact\"}; the row of the source has the database as 'Title' and the server as 'Detail'. A Snowflake warehouse is not in that file: ask the user for it. When nothing in the scanned workspaces reads the source, the run ends as an error that says so.",
    inputSchema: {
      kind: _enum(["sql_server", "postgresql", "mysql", "oracle", "bigquery", "snowflake", "databricks", "excel", "csv", "analysis_services"]),
      server: string().optional().describe("As the M code writes it. Needed for every kind but bigquery."),
      database: string().optional().describe("Needed for sql_server, postgresql, mysql, snowflake (the warehouse) and analysis_services."),
      workspaces: array(string()).optional(),
      workspace_ids: array(string()).optional(),
      column_lineage: itemColumnLineage,
      lineage_of: string().optional().describe("schema.table or schema.table[column]. Needs column_lineage."),
    },
    annotations: RO_SERVICE,
  },
  safe(async (o, extra) =>
    run({
      label: `source-${o.kind}-${o.database || o.server || ""}`,
      service: true,
      extra,
      args: (dir) => {
        const a = ["service", "datasource", "--kind", o.kind];
        if (o.server) a.push("--server", o.server);
        if (o.database) a.push("--database", o.database);
        for (const w of o.workspaces || []) a.push("--workspace", w);
        for (const w of o.workspace_ids || []) a.push("--workspace-id", w);
        a.push("--out", fileIn(dir, "usage.json"), "--failed", fileIn(dir, "missing.json"));
        addLineageArgs(a, dir, o);
        return a;
      },
      finalize: (job, base) => {
        const rows = readJson(fileIn(job.runDir, "usage.json"));
        // No result file (nothing reads the source, or the run failed): no counts that would read as a result.
        if (!rows) return { ...base, summary: job.stdout.trim() || undefined };
        const cols = new Map();
        const readers = new Map();
        // 'Referenced' is the used status of a read that ends in a dataflow column.
        const used = (s) => s === "Used" || s === "Referenced";
        for (const r of rows) {
          const k = [r.database, r.schema, r.table, r.column].join("\u0001");
          const prev = cols.get(k);
          if (!prev || (used(r.is_used) && !used(prev.is_used))) cols.set(k, r);
          if (r.reader_id) readers.set(r.reader_id, pick(r, ["reader_type", "reader_name", "reader_workspace_name"]));
        }
        const byStatus = {};
        for (const r of cols.values()) byStatus[r.is_used] = (byStatus[r.is_used] || 0) + 1;
        const r = {
          ...base,
          summary: job.stdout.trim() || undefined,
          source_columns_read: cols.size,
          columns_by_best_status: byStatus,
          readers: [...readers.values()].slice(0, 100),
          not_used_anywhere: [...cols.values()].filter((c) => !used(c.is_used)).slice(0, 50).map((c) => pick(c, ["database", "schema", "table", "column", "is_used"])),
          note: "A table or column that no item reads is not in the result at all. Only readers in the scanned workspaces count.",
        };
        // A workspace whose models, dataflows or lineage did not load can hold a reader that is then not in the result,
        // and nothing else in the result shows it. 'fabric items' is left out: a workspace type that never has them fails there every time.
        const holes = (job.missingNow || []).filter((m) => m.status === "Failed" && /^Workspace \((models|dataflows|association info)\)$/.test(m.item_type || ""));
        if (holes.length) {
          const names = [...new Set(holes.map((m) => m.workspace_name || m.item_name))];
          r.incomplete = `The models, dataflows or lineage of ${names.length} scanned workspace(s) did not load: ${some(names)}. An item there that reads the source is not in this result, so the readers, tables and columns can be too few, and a column can read Unused although an item there uses it. Tell the user before any conclusion.`;
        }
        // The CLI keeps what earlier commands of the sign-in loaded, so a reader of a workspace that was not asked for can show up.
        if (o.workspace_ids?.length && !o.workspaces?.length) {
          const asked = new Set(o.workspace_ids.map((w) => w.toLowerCase()));
          const outside = new Map();
          for (const row of rows) if (row.reader_workspace_id && !asked.has(String(row.reader_workspace_id).toLowerCase())) outside.set(row.reader_id, `${row.reader_name} in ${row.reader_workspace_name}`);
          if (outside.size) r.outside_the_workspaces_asked_for = `${outside.size} reader(s) are in a workspace that was not asked for: ${some([...outside.values()])}. An earlier run of this sign-in loaded that workspace and Measure Killer kept it. They do read the source, and the counts include them.`;
        }
        addLineageSummary(r, job.runDir);
        r.offer_next = lineageOffers(r, "source");
        return r;
      },
    })
  )
);

const LINEAGE = {
  model: ["--model", "--model-id"],
  dataflow: ["--dataflow", "--dataflow-id"],
  lakehouse: ["--lakehouse", "--lakehouse-id"],
  warehouse: ["--warehouse", "--warehouse-id"],
  "sql-database": ["--sql-database", "--sql-database-id"],
};
server.registerTool(
  "service_downstream_lineage",
  {
    title: "What uses an item",
    description: "Everything downstream of a semantic model, dataflow, lakehouse, warehouse or SQL database: every report, model, dataflow and Fabric item that uses it, on every level, in every workspace the user can open. Loads no model, so it is quick. Optionally saves the lineage graph as a web page. The first service_ call of a session opens a browser sign-in window; later calls use that sign-in again.",
    inputSchema: {
      item_kind: _enum(["model", "dataflow", "lakehouse", "warehouse", "sql-database"]),
      ...ws,
      name: string().optional(),
      id: string().optional(),
      html_page: boolean().optional().describe("Also save the lineage graph as a web page for the user."),
      dark: boolean().optional().describe("Dark theme for the page."),
    },
    annotations: RO_SERVICE,
  },
  safe(async (o, extra) =>
    run({
      label: `lineage-${o.name || o.id}`,
      service: true,
      extra,
      args: (dir) => {
        const [nf, idf] = LINEAGE[o.item_kind];
        const a = ["service", "lineage", ...wsArgs(o), ...itemArgs(o, nf, idf, o.item_kind), "--out", fileIn(dir, "lineage.json"), "--failed", fileIn(dir, "missing.json")];
        if (o.html_page) a.push("--html", fileIn(dir, "lineage.html"));
        if (o.dark) a.push("--dark");
        return a;
      },
      finalize: (job, base) => {
        const rows = readJson(fileIn(job.runDir, "lineage.json")) || [];
        return {
          ...base,
          downstream_items: rows.length,
          items: rows.slice(0, 200),
          page: existsSync(fileIn(job.runDir, "lineage.html")) ? fileIn(job.runDir, "lineage.html") : undefined,
        };
      },
    })
  )
);

// ---------- tools: jobs and results ----------

server.registerTool(
  "get_job",
  {
    title: "Wait for a running analysis",
    description: "Waits for a run that returned status 'running', up to wait_seconds, then returns its result or its progress.",
    inputSchema: { job_id: string(), wait_seconds: number().int().min(1).max(55).optional() },
    annotations: RO,
  },
  safe(async ({ job_id, wait_seconds }) => {
    const job = getJob(job_id);
    if (!job) return text(`No job ${job_id}. Jobs live as long as the connector; after a restart, use list_runs and query_results.`, true);
    return respond(job, (wait_seconds || WAIT_MS / 1000) * 1000);
  })
);

server.registerTool(
  "cancel_job",
  {
    title: "Cancel a running analysis",
    description: "Stops a running Measure Killer command, for example when the user does not want to sign in. Stopping a service_ run also ends the sign-in of this session: the next service_ call signs in again.",
    inputSchema: { job_id: string() },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  safe(async ({ job_id }) => text(cancelJob(job_id) ? "Cancelled." : "No running job with that id."))
);

server.registerTool(
  "service_sign_out",
  {
    title: "Sign out of the Power BI service",
    description: "Ends the sign-in the service_ tools share in this session, so the next service_ call opens the sign-in window again. Use it to switch to another account or tenant, or when the user is done. The sign-in is only kept in memory, and also ends after an hour without a call or when Claude closes. A run that is still going is stopped.",
    inputSchema: {},
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  },
  safe(async () => text(endSignIn() ? "Signed out. The next service_ call opens the sign-in window." : "No sign-in was open."))
);

server.registerTool(
  "list_runs",
  {
    title: "List earlier results",
    description: "The latest result folders on this PC (run_id and the files in each).",
    inputSchema: { limit: number().int().min(1).max(100).optional() },
    annotations: RO,
  },
  safe(async ({ limit }) => text({ folder: outputRoot(), runs: listRuns(limit || 20) }))
);

server.registerTool(
  "query_results",
  {
    title: "Query a saved result table",
    description:
      "Filters, sorts and pages one result file of a run (usage.json, best_practices.json, rules.json, broken_visuals.json, missing.json, lineage.json, ...). Use it for 'where is X used', the full list of unused objects, or one table's columns. In usage.json one row is one use: set unique_objects for one row per object. In column_lineage.json one row is one node (columns id, Kind, Title, Subtitle, Detail, Status, Parent), e.g. where {\"Kind\":\"Artifact\"} for the sources and items.",
    inputSchema: {
      run_id: string(),
      file: string().describe("File name in the run folder, e.g. usage.json."),
      where: record(union([string(), number(), boolean(), array(string())])).optional().describe('Exact matches, case-insensitive, e.g. {"is_used":"Unused","table":"Sales"} or {"type":["Column","Measure"]}.'),
      search: string().optional().describe("Substring in any text column."),
      unique_objects: boolean().optional(),
      sort_by: string().optional().describe("Column, e.g. size. Ascending unless 'descending' is true."),
      descending: boolean().optional().describe("true: largest or newest first. Default false: ascending."),
      columns: array(string()).optional().describe("Columns to return. Default: all non-empty."),
      limit: number().int().min(1).max(500).optional(),
      offset: number().int().min(0).optional(),
    },
    annotations: RO,
  },
  safe(async (o) => {
    const dir = runDirOf(o.run_id);
    if (!/^[\w.-]+\.json$/.test(o.file)) throw new Error("file must be a .json file name of the run, e.g. usage.json.");
    const data = readJson(fileIn(dir, o.file));
    if (data === undefined) return text(`No ${o.file} in ${o.run_id}. Files: ${listFiles(dir).join(", ")}`, true);
    if (!Array.isArray(data)) {
      // A column lineage file is a graph, not a table. Its nodes are the rows, so 'where' and 'limit' apply.
      if (data && data.nodes && typeof data.nodes === "object" && !Array.isArray(data.nodes)) {
        const rows = Object.entries(data.nodes).map(([id, n]) => ({ id, ...n }));
        const r = queryRows(rows, { ...o, unique_objects: false, limit: o.limit || 50, offset: o.offset || 0, descending: o.descending ?? false });
        return text({
          source: data.source,
          ...r,
          columns_available: ["id", ...(Array.isArray(data.columns) ? data.columns : ["Kind", "Step", "Title", "Subtitle", "Detail", "Status", "Warnings", "Parent"])],
          roots: data.roots?.length ? data.roots : undefined,
          edges: Array.isArray(data.edges) ? data.edges.length : undefined,
          note: "One row is one node of the lineage. 'Parent' is the id of the node it sits in. The edges are counted, not listed: for the path of one column or measure, analyze again with lineage_of.",
        });
      }
      const s = JSON.stringify(data);
      return text(s.length > 40_000 ? { note: "Large document, cut off. Use get_suggestions for suggestions.json.", start: s.slice(0, 40_000) } : data);
    }
    return text(queryRows(data, { ...o, limit: o.limit || 50, offset: o.offset || 0, descending: o.descending ?? false }));
  })
);

server.registerTool(
  "get_suggestions",
  {
    title: "Steps of the Clean your model suggestions",
    description: "The suggestions of one kind from a run's suggestions.json, each with its steps and savings. Without kind_id: the kinds.",
    inputSchema: { run_id: string(), kind_id: string().optional(), limit: number().int().min(1).max(100).optional(), offset: number().int().min(0).optional() },
    annotations: RO,
  },
  safe(async ({ run_id, kind_id, limit = 20, offset = 0 }) => {
    const doc = readJson(fileIn(runDirOf(run_id), "suggestions.json"));
    if (!doc) return text("This run has no suggestions.json. Analyze with include 'suggestions'.", true);
    if (!kind_id) return text(summarizeSuggestions(doc, 0));
    const kind = doc.suggestion_kinds?.find((k) => k.id.toLowerCase() === kind_id.toLowerCase());
    if (!kind) return text(`No kind ${kind_id}.`, true);
    // The steps are in the file already; only the words about clicking in the app go.
    const plain = (x) => ({ ...x, description: plainSuggestion(x.description), steps: x.steps?.map((st) => ({ ...st, description: plainSuggestion(st.description) })) });
    return text({ ...kind, description: plainSuggestion(kind.description), total: kind.suggestions.length, suggestions: kind.suggestions.slice(offset, offset + limit).map(plain) });
  })
);

server.registerTool(
  "get_column_lineage",
  {
    title: "Lineage of one column or measure, from a saved run",
    description: "The path of one column or measure from its source to every measure, model and visual that uses it, read from the column lineage a run saved (column_lineage.json). No new analysis and no sign-in. Print the path in the chat. For a run without that file, analyze again with column_lineage 'json'.",
    inputSchema: {
      run_id: string(),
      object: string().describe("Table[Column], Table[Measure], [Measure] or a bare name."),
    },
    annotations: RO,
  },
  safe(async ({ run_id, object }) => {
    const doc = readJson(fileIn(runDirOf(run_id), "column_lineage.json"));
    if (!doc) return text("This run has no column_lineage.json. Analyze again with column_lineage 'json'.", true);
    if (/^visual:/i.test(object)) return text("A visual as the start needs a new analysis: the same tool again with lineage_of 'visual:ID'.", true);
    const r = columnLineageOf(doc, object);
    return text(r, Boolean(r.error));
  })
);

await server.connect(new StdioServerTransport());
