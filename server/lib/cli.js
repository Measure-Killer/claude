import { execFile, spawn } from 'node:child_process';
import { existsSync, readdirSync, statSync, mkdirSync, renameSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { setting } from './settings.js';
import { TRIAL_URL, LICENSE_STEPS_URL } from './links.js';

// Finds measurekiller-cli.exe and runs it as a background job.

// Measure Killer is a Python program: its output is read as UTF-8. Every run inherits this from the server.
process.env.PYTHONIOENCODING = "utf-8";

// Registry places every Measure Killer installer writes its folder to (see the CLI guide, "Where the program is").
const REGISTRY_PLACES = [
  { key: "HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\{F1E9CBAD-B218-4FB7-A307-9EF9F0CDE864}_is1", value: "InstallLocation" }, // standard installer, Microsoft Store
  { key: "HKLM\\SOFTWARE\\WOW6432Node\\Brunner BI GmbH\\Measure Killer", value: "Path" }, // MSI installer
  { key: "HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\{3993E507-5099-483C-87C6-1FD2DB42C0F4}_is1", value: "InstallLocation" }, // portable installer
  // The variable as stored, for a Claude Desktop that was started before the install.
  { key: "HKCU\\Environment", value: "MEASUREKILLER_CLI", isExe: true },
  { key: "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment", value: "MEASUREKILLER_CLI", isExe: true },
];

function regQuery(key, value) {
  return new Promise((resolve) => {
    execFile("reg.exe", ["query", key, "/v", value], { windowsHide: true, timeout: 10000 }, (err, stdout) => {
      if (err) return resolve(null);
      const line = stdout.split(/\r?\n/).find((l) => l.trim().startsWith(value));
      const m = line && line.match(/REG_\w+\s+(.*)$/);
      resolve(m ? m[1].trim() : null);
    });
  });
}

let cachedExe = null;

/** Returns { exe, source } or { exe: null, tried: [...] }. */
async function findCli() {
  if (cachedExe && existsSync(cachedExe.exe)) return cachedExe;
  const tried = [];
  const candidates = [
    { exe: setting("CLI_PATH"), source: "the 'Path to measurekiller-cli.exe' setting (MK_CLI_PATH)" },
    { exe: process.env.MEASUREKILLER_CLI, source: "the MEASUREKILLER_CLI variable" },
  ];
  for (const c of candidates) {
    if (!c.exe || c.exe.startsWith("${")) continue; // an unset setting can arrive as its placeholder
    const exe = c.exe.replace(/^"|"$/g, "");
    tried.push(exe);
    if (existsSync(exe)) return (cachedExe = { exe, source: c.source });
  }
  if (process.platform === "win32") {
    for (const p of REGISTRY_PLACES) {
      const v = await regQuery(p.key, p.value);
      if (!v) continue;
      const exe = p.isExe ? v.replace(/^"|"$/g, "") : path.join(v, "measurekiller-cli.exe");
      tried.push(exe);
      if (existsSync(exe)) return (cachedExe = { exe, source: `the registry (${p.key})` });
    }
    // The default folders of the installers. reg.exe answers in the console code page, so a folder
    // with letters outside ASCII (a user name with an umlaut, for the portable install) can come back garbled above.
    const programFiles = process.env.ProgramFiles; // the 32-bit folder has the same name with " (x86)"
    const defaults = [
      [programFiles && `${programFiles} (x86)`, "Measure Killer"],
      [programFiles, "Measure Killer"],
      [process.env.LOCALAPPDATA, path.join("Programs", "Measure Killer")],
    ];
    for (const [base, sub] of defaults) {
      if (!base) continue;
      const exe = path.join(base, sub, "measurekiller-cli.exe");
      if (tried.includes(exe)) continue;
      tried.push(exe);
      if (existsSync(exe)) return (cachedExe = { exe, source: "the default install folder" });
    }
  }
  return { exe: null, tried };
}

// What Claude is told when no license is saved. The trial comes first; the license file is for a company
// that has already bought. A trial arrives as a license key and a signature in an
// e-mail, not as a file, and neither may pass through the chat.
const NO_LICENSE = [
  "No Measure Killer license is saved on this PC, or the license server did not accept it. No analysis runs without one: the free version of Measure Killer is not enough for these tools.",
  "Say that to the user in one or two sentences, then give these ways, the first as the main one.",
  `1. A free trial: the user requests it at ${TRIAL_URL} and gets a license key and a signature by e-mail. They enter both in the Measure Killer app under License > Enter your license, with the whole signature (it is a long text), and tell you when it is done. The steps are at ${LICENSE_STEPS_URL}`,
  "2. Only if their company may already have bought Measure Killer: they get the company's license.json file from whoever manages the license there. They upload it in the app (License > Upload your license.json), or close the app and give you the full path of the file for license_activate.",
  "Never ask for a license key or a signature in the chat: these tools cannot enter them. Keep the answer short, and leave out what comes after the license (sign-in, workspaces) until it is saved. When the user says it is done, call mk_status.",
].join("\n");

const EXIT_MEANING = {
  0: "The command ran to its end. Read 'missing' before trusting the result.",
  1: "Error. See 'errors' for why. For 'Details are in the log file', read the last lines of %APPDATA%\\Measure Killer\\log\\measurekiller.log.",
  2: "Wrong arguments. Nothing was done.",
  3: "The sign-in failed, was cancelled or timed out. Ask the user, then run again.",
  4: NO_LICENSE,
  130: "Cancelled.",
};

// Lines on standard error the user has to act on, at once.
const ATTENTION = [
  /Opening a browser window to sign in/i,
  /To sign in, open .* and enter the code/i,
  /XMLA sign-in/i,
  /Could not open .* through XMLA/i,
  /workspace without a capacity \(Pro\)/i,
];
// The lines that ask the user to sign in: a browser window, or a code for another device.
const SIGN_IN_ASKED = [/Opening a browser window to sign in/i, /To sign in, open .* and enter the code/i];
const PROGRESS = /^(Loading|Fetching|Analy[sz]ing|Analy[sz]ed|Checking the license|Reading|Scanning|Writing|Signed in as|Saved)\b/i;

// A stand-in CLI written in Node (the tests use one) is started through node. On Windows a script
// file cannot be spawned directly (spawn EFTYPE), on macOS and Linux its first line does that.
function launch(exe, args) {
  return /\.[cm]?js$/i.test(exe) ? [process.execPath, [exe, ...args]] : [exe, args];
}

const jobs = new Map();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAX_JOB_MS = Number(process.env.MK_MAX_JOB_MINUTES || 60) * 60_000;

/**
 * Starts the CLI. `finalize(job)` turns a finished run into the tool's answer.
 * Returns the job; use waitForJob() to wait for it.
 */
function startJob({ exe, args, label, runDir, finalize, onLine, retryWhen }) {
  const job = {
    id: randomUUID().slice(0, 8),
    label,
    args,
    runDir,
    finalize,
    startedAt: Date.now(),
    status: "running",
    code: null,
    stdout: "",
    stderrLines: [],
    attention: [],
    lastProgress: null,
  };
  job.done = (async () => {
    await runProcess(job, exe, onLine);
    if (wantsRetry(job, retryWhen)) {
      await pauseBeforeRetry(job);
      if (!job.cancelled) await runProcess(job, exe, onLine);
    }
    job.status = "done";
    job.endedAt = Date.now();
    return job;
  })();
  jobs.set(job.id, job);
  return job;
}

/** One try of a job as a process of its own. Resolves when the process has ended, with job.code set. */
function runProcess(job, exe, onLine) {
  const child = spawn(...launch(exe, job.args), {
    cwd: job.runDir || undefined,
    windowsHide: process.env.MK_SHOW_CONSOLE !== "true",
  });
  job.child = child;
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (d) => {
    job.stdout += d;
  });
  let partial = "";
  child.stderr.on("data", (d) => {
    partial += d;
    const lines = partial.split(/\r?\n/);
    partial = lines.pop();
    for (const line of lines) handleLine(job, line, onLine);
  });
  const timer = setTimeout(() => {
    job.timedOut = true;
    child.kill();
  }, MAX_JOB_MS);
  return new Promise((resolve) => {
    child.on("error", (err) => {
      job.spawnError = err.message;
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (partial) handleLine(job, partial, onLine);
      job.stdout = job.stdout.replace(/\r\n/g, "\n"); // the real CLI ends its lines the Windows way
      job.code = job.spawnError ? -1 : code;
      resolve();
    });
  });
}

// ---------- a second try ----------
//
// Some errors of the Power BI service pass on their own ("Tenant not authorized for cluster" on the lineage
// of a workspace). The CLI records them as missing items and goes on, so the run ends well with a result
// that has holes. The caller names such a run with 'retryWhen'; it then runs once more, and only once.

const RETRY_PAUSE_MS = Number(process.env.MK_RETRY_PAUSE_SECONDS ?? 5) * 1000;

function wantsRetry(job, retryWhen) {
  return Boolean(retryWhen) && !job.firstTry && !job.cancelled && !job.timedOut && !job.spawnError && Boolean(retryWhen(job));
}

/** Puts the first try aside (its lines on the job, its files in 'first-try') and makes the job ready for the second. */
async function pauseBeforeRetry(job) {
  let folder;
  if (job.runDir) {
    try {
      const dir = path.join(job.runDir, "first-try");
      const names = readdirSync(job.runDir).filter((f) => statSync(path.join(job.runDir, f)).isFile());
      if (names.length) {
        mkdirSync(dir, { recursive: true });
        for (const f of names) renameSync(path.join(job.runDir, f), path.join(dir, f));
        folder = dir;
      }
    } catch {
      // A file that stays is written again by the second try.
    }
  }
  job.firstTry = { code: job.code, stderrLines: job.stderrLines, signInReused: job.signInReused, seconds: Math.round((Date.now() - job.startedAt) / 1000), folder };
  job.code = null;
  job.stdout = "";
  job.stderrLines = [];
  job.signIn = undefined;
  job.status = "running";
  job.endedAt = undefined;
  job.lastProgress = "Trying once more: the first try hit an error of the Power BI service that usually passes.";
  await sleep(RETRY_PAUSE_MS);
}

function handleLine(job, line, onLine) {
  job.stderrLines.push(line);
  // A sign-in the user has to do: job.signIn says so until the CLI prints anything else, which it does once they have signed in.
  if (line.trim()) {
    if (SIGN_IN_ASKED.some((r) => r.test(line))) job.signIn ??= { askedAt: Date.now(), line: line.trim(), deviceCode: /enter the code/i.test(line) };
    else if (job.signIn) job.signIn.done = true;
  }
  // Once each: the real CLI repeats the device-code line.
  if (ATTENTION.some((r) => r.test(line)) && !job.attention.includes(line.trim())) job.attention.push(line.trim());
  // Every progress line of the real CLI ends with "..." ("Finding the uses in [X]...").
  if (PROGRESS.test(line.trim()) || line.trim().endsWith("...")) job.lastProgress = line.trim();
  onLine?.(line);
}

function getJob(id) {
  return jobs.get(id);
}

function cancelJob(id) {
  const job = jobs.get(id);
  if (!job || job.status !== "running") return false;
  job.cancelled = true;
  if (job.inShell) {
    // One command of the shell cannot be stopped on its own: end the shell. The next service command signs in again.
    // A command that still waits for its turn is skipped when its turn comes.
    if (shell && shell.current === job) closeShell();
  } else {
    job.child.kill();
  }
  return true;
}

// ---------- one shell for the service commands: one sign-in for all of them ----------
//
// 'measurekiller-cli shell' reads commands from standard input and keeps the sign-in in its memory
// (nothing is saved to disk). From the CLI guide and core's cli_shell.py:
// - the prompt "measurekiller> " on standard output ends the output of a command;
// - the exit code of the shell is always 0, so a command worked when the files it was asked for exist;
// - errors come on standard error without the command they belong to, so one command runs at a time;
// - a line is split like the Windows command line, without an escape character;
// - after a 'local analyze' the XMLA sign-in window cannot open any more, so only 'service' commands go here.

const PROMPT = "measurekiller> ";
const SHELL_IDLE_MS = Number(process.env.MK_SIGN_IN_MINUTES || 60) * 60_000;
let shell = null;
let shellQueue = Promise.resolve();

/** One argument for a line of the shell. Inside single quotes nothing is special; a single quote itself goes in double quotes. */
function quoteForShell(arg) {
  const s = String(arg);
  if (/[\r\n]/.test(s)) throw new Error("A name or path with a line break cannot be passed to Measure Killer.");
  return s.split("'").map((part) => `'${part}'`).join(`"'"`);
}

// The files a command was asked to write. '--failed' is left out: it is written when a command fails, too.
const OUTPUT_FLAGS = new Set(["--out", "--rules", "--best-practices", "--suggestions", "--broken-dax", "--broken-visuals", "--column-lineage", "--html"]);
function requestedFiles(args) {
  const files = [];
  for (let i = 0; i < args.length - 1; i++) if (OUTPUT_FLAGS.has(args[i])) files.push(args[i + 1]);
  return files;
}

function openShell(exe) {
  const child = spawn(...launch(exe, ["shell"]), {
    windowsHide: process.env.MK_SHOW_CONSOLE !== "true",
  });
  const sh = { child, out: "", closed: false, exitCode: null, current: null, onOut: null, onErrLine: null, idle: null, commands: 0, spawnError: null };
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (d) => {
    sh.out += d;
    sh.onOut?.();
  });
  let partial = "";
  child.stderr.on("data", (d) => {
    partial += d;
    const lines = partial.split(/\r?\n/);
    partial = lines.pop();
    for (const line of lines) sh.onErrLine?.(line);
  });
  child.on("error", (err) => {
    sh.spawnError = err.message;
  });
  child.on("close", (code) => {
    if (partial) sh.onErrLine?.(partial);
    sh.closed = true;
    sh.exitCode = code;
    clearTimeout(sh.idle);
    if (shell === sh) shell = null;
    sh.onOut?.();
  });
  child.stdin.on("error", () => {}); // a write to a shell that just ended
  return sh;
}

function closeShell() {
  const sh = shell;
  if (!sh) return;
  shell = null;
  clearTimeout(sh.idle);
  sh.child.kill();
}
process.on("exit", closeShell);

/** Resolves with the output before the next prompt, or with null when the shell ended first. */
function nextPrompt(sh) {
  return new Promise((resolve) => {
    const check = () => {
      if (sh.out.endsWith(PROMPT)) {
        const text = sh.out.slice(0, -PROMPT.length);
        sh.out = "";
        sh.onOut = null;
        resolve(text);
      } else if (sh.closed) {
        sh.onOut = null;
        resolve(null);
      }
    };
    sh.onOut = check;
    check();
  });
}

async function runInShell(job, exe, onLine) {
  // Sets the exit code of this try. The caller marks the job as done: a second try can follow.
  const finish = (code) => {
    job.code = code;
  };
  if (job.cancelled) return finish(null);
  let sh = shell;
  const onErr = (line) => handleLine(job, line, onLine);
  if (!sh || sh.closed) {
    // The license is checked before the first prompt. Without one the shell ends there with exit code 4.
    sh = shell = openShell(exe);
    sh.current = job;
    sh.onErrLine = onErr;
    const intro = await nextPrompt(sh);
    if (intro === null) {
      if (sh.spawnError) job.spawnError = sh.spawnError;
      return finish(job.cancelled ? null : sh.spawnError ? -1 : sh.exitCode ?? 1);
    }
  }
  clearTimeout(sh.idle);
  sh.current = job;
  sh.onErrLine = onErr;
  sh.out = "";
  job.signInReused = sh.commands > 0;
  sh.commands++;
  const timer = setTimeout(() => {
    job.timedOut = true;
    if (shell === sh) closeShell();
    else sh.child.kill();
  }, MAX_JOB_MS);
  sh.child.stdin.write(job.args.map(quoteForShell).join(" ") + "\n", "utf8");
  const output = await nextPrompt(sh);
  clearTimeout(timer);
  await sleep(250); // the last lines of standard error can arrive after the prompt
  sh.onErrLine = null;
  sh.current = null;
  if (output === null) {
    // The shell ended in the middle of the command: cancelled, too slow, or it crashed.
    return finish(job.cancelled || job.timedOut ? null : sh.exitCode || 1);
  }
  job.stdout = output.replace(/\r\n/g, "\n");
  sh.idle = setTimeout(() => {
    if (shell === sh && !sh.current) closeShell();
  }, SHELL_IDLE_MS);
  sh.idle.unref?.();

  // The shell gives no exit code: work it out from what the command left behind.
  const lines = job.stderrLines.map((l) => l.trim());
  const filesThere = requestedFiles(job.args).every((f) => existsSync(f));
  const printsJson = job.args.includes("--json") && !job.args.includes("--out");
  let jsonThere = true;
  if (printsJson) {
    try {
      JSON.parse(job.stdout);
    } catch {
      jsonThere = false;
    }
  }
  const hardError = lines.some((l) => /^(Error: |Sign-in failed: |Cancelled\.$|The clean TMDL could not)/.test(l));
  if (filesThere && jsonThere && !hardError) return finish(0);
  if (lines.some((l) => l.startsWith("Sign-in failed: "))) return finish(3);
  if (lines.some((l) => /^usage: /.test(l)) && lines.some((l) => /: error: /.test(l))) return finish(2);
  if (lines.some((l) => /\blicense\b/i.test(l) && /\b(no|not|cannot|could not|expired|invalid)\b/i.test(l))) return finish(4);
  if (lines.includes("Cancelled.")) return finish(130);
  return finish(1);
}

/**
 * Like startJob, for a 'service' command: it runs in the shell of this session, after the commands before it.
 * The first command opens the sign-in; the ones after it use the same sign-in.
 */
function startShellJob({ exe, args, label, runDir, finalize, onLine, retryWhen }) {
  const job = {
    id: randomUUID().slice(0, 8),
    label,
    args,
    runDir,
    finalize,
    startedAt: Date.now(),
    status: "running",
    code: null,
    stdout: "",
    stderrLines: [],
    attention: [],
    lastProgress: shell?.current ? "Waiting for the Measure Killer command before this one to finish." : null,
    inShell: true,
  };
  // The second try runs in the same turn, so no other command of the session comes between the two.
  const turn = shellQueue
    .then(async () => {
      await runInShell(job, exe, onLine);
      if (wantsRetry(job, retryWhen)) {
        await pauseBeforeRetry(job);
        await runInShell(job, exe, onLine);
        // A window opened for this job when either try had to sign in.
        job.signInReused = Boolean(job.firstTry.signInReused && job.signInReused);
      }
    })
    .catch((err) => {
      job.spawnError = String(err?.message || err);
      job.code = -1;
    })
    .then(() => {
      job.status = "done";
      job.endedAt = Date.now();
    });
  shellQueue = turn;
  job.done = turn.then(() => job);
  jobs.set(job.id, job);
  return job;
}

/** Ends the shell of this session, and with it the sign-in. */
function endSignIn() {
  const had = Boolean(shell);
  closeShell();
  return had;
}

/** Waits up to `ms` for the job. Returns true when it finished. */
async function waitForJob(job, ms) {
  if (job.status === "done") return true;
  let t;
  const timeout = new Promise((r) => (t = setTimeout(() => r(false), ms)));
  const finished = await Promise.race([job.done.then(() => true), timeout]);
  clearTimeout(t);
  return finished;
}

/** Runs a short command to its end (no job), e.g. --version or license check. */
function runOnce(exe, args, timeoutMs = 120_000) {
  return new Promise((resolve) => {
    execFile(
      ...launch(exe, args),
      { windowsHide: true, timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024, encoding: "utf8" },
      (err, stdout, stderr) => {
        const code = err ? (typeof err.code === "number" ? err.code : -1) : 0;
        resolve({ code, stdout: (stdout || "").replace(/\r\n/g, "\n"), stderr: (stderr || "").replace(/\r\n/g, "\n"), error: err && typeof err.code !== "number" ? err.message : null });
      }
    );
  });
}

export { EXIT_MEANING, NO_LICENSE, cancelJob, endSignIn, findCli, getJob, quoteForShell, runOnce, startJob, startShellJob, waitForJob };
