// Calls one tool of the server against the real measurekiller-cli.exe and prints the answer.
// A run that comes back as "running" is followed with get_job until it is done.
// Run from the server folder:
//   node test/call.mjs mk_status
//   node test/call.mjs local_analyze_open_file args.json     (args.json holds the tool's arguments)
// The server gets this shell's environment, so MK_OUTPUT_DIR, MK_SHOW_CONSOLE and the like apply.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [tool, argsFile] = process.argv.slice(2);
if (!tool) {
  console.error("usage: node test/call.mjs <tool> [args.json]");
  process.exit(2);
}
const args = argsFile ? JSON.parse(readFileSync(argsFile, "utf8").replace(/^﻿/, "")) : {};
const here = path.dirname(fileURLToPath(import.meta.url));

const transport = new StdioClientTransport({
  command: process.execPath,
  // MK_SERVER_ENTRY: another copy of the server, for example the index.js of an unpacked .mcpb.
  args: [process.env.MK_SERVER_ENTRY || path.join(here, "..", "index.js")],
  env: { ...process.env },
});
const client = new Client({ name: "call", version: "0" });
await client.connect(transport);

function show(name, r, startedAt) {
  const t = r.content[0].text;
  console.log(`--- ${name}${r.isError ? " (isError)" : ""}, ${((Date.now() - startedAt) / 1000).toFixed(1)} s`);
  console.log(t);
  try {
    return JSON.parse(t);
  } catch {
    return t;
  }
}

let at = Date.now();
let j = show(tool, await client.callTool({ name: tool, arguments: args }), at);
// MK_CANCEL=true: stop a run that came back as "running", to test cancel_job.
if (process.env.MK_CANCEL === "true" && j && j.status === "running" && j.job_id) {
  at = Date.now();
  show("cancel_job", await client.callTool({ name: "cancel_job", arguments: { job_id: j.job_id } }), at);
}
while (j && j.status === "running" && j.job_id) {
  at = Date.now();
  j = show("get_job", await client.callTool({ name: "get_job", arguments: { job_id: j.job_id, wait_seconds: 55 } }), at);
}
await client.close();
