// What this version of the connector knows about the versions of Measure Killer.
//
// The connector and Measure Killer are released apart, so the same connector meets several versions of the
// command line. Three things depend on the installed version, and all three are decided here:
//   1. WORKAROUNDS: what the server does because the command line does not do it yet. When a Measure Killer
//      release takes one over, write that release into 'fixedIn' and the server stops doing it from there on.
//   2. TOOL_NEEDS: a tool for a command that came after LOWEST names the release that brought it. On an older
//      Measure Killer the tool answers with that release instead of a failed run.
//   3. TESTED_UP_TO: the newest Measure Killer this connector was tested with. On a newer one everything it
//      knew still runs, and mk_status says that new commands may need a newer connector.
// Raise TESTED_UP_TO with every Measure Killer release the tests ran against.

const LOWEST = "3.0.3"; // the first Measure Killer with a command line
const TESTED_UP_TO = "3.0.3";

/** "Measure Killer 3.0.3" becomes [3, 0, 3]; null when the text holds no version. */
function parseVersion(text) {
  const m = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(String(text ?? ""));
  return m ? [Number(m[1]), Number(m[2]), Number(m[3] || 0)] : null;
}

/** -1, 0 or 1. */
function compareVersions(a, b) {
  for (let i = 0; i < 3; i++) {
    const d = (a[i] || 0) - (b[i] || 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

const atLeast = (have, want) => compareVersions(have, parseVersion(want)) >= 0;

// 'fixedIn' is the first Measure Killer release that makes the workaround unnecessary, null while there is none.
const WORKAROUNDS = {
  second_try: { what: "A service run that ends with 'Tenant not authorized for cluster' runs a second time.", fixedIn: null },
  short_xmla_lines: { what: "The whole exception of a failed XMLA connection is cut to one short line per model.", fixedIn: null },
  plain_suggestions: { what: "Suggestion texts lose the words that only mean something in the app's window ('Right click ...', 'Expand to see ...').", fixedIn: null },
};

/** Whether the server still does a workaround for this Measure Killer. Yes while the version is not known: doing it twice does no harm. */
function workaroundApplies(id, version = cliVersion(), table = WORKAROUNDS) {
  const w = table[id];
  if (!w) throw new Error(`Unknown workaround: ${id}`);
  return !(w.fixedIn && version && atLeast(version, w.fixedIn));
}

// Tool name and the Measure Killer release that brought its command. Empty: every tool of today runs on LOWEST.
const TOOL_NEEDS = {};

/** null when the tool runs on this Measure Killer (or the version is not known), else the text for the user. */
function tooOldFor(tool, version = cliVersion(), table = TOOL_NEEDS) {
  const want = table[tool] || LOWEST;
  if (!version || atLeast(version, want)) return null;
  return `This needs Measure Killer ${want} or newer, and version ${version.join(".")} is installed on this PC. The user updates Measure Killer (the update button in the app, or the installer from https://measurekiller.com) and asks again.`;
}

/** null, or what to say when the installed Measure Killer is newer than the one this connector was tested with. */
function newerThanTested(version = cliVersion()) {
  if (!version || atLeast(parseVersion(TESTED_UP_TO), version.join("."))) return null;
  return `Measure Killer ${version.join(".")} is newer than the version this connector was tested with (${TESTED_UP_TO}). Everything these tools did before still works. Commands that are new in ${version.join(".")} may have no tool yet: get_cli_guide shows what the installed version can do, and a newer version of the connector may cover them.`;
}

// The version of the Measure Killer this session runs, once it has been read.
let current = null;
const cliVersion = () => current;
function setCliVersion(text) {
  current = parseVersion(text) || current;
  return current;
}

export { LOWEST, TESTED_UP_TO, TOOL_NEEDS, WORKAROUNDS, cliVersion, compareVersions, newerThanTested, parseVersion, setCliVersion, tooOldFor, workaroundApplies };
