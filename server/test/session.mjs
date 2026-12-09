// Keeps ONE server session open and runs the tool calls dropped into a folder, so several calls share
// the session (and with it the one sign-in of the service_ tools). For tests against the real CLI.
// Run from the connector folder:
//   node server/test/session.mjs C:\some\folder
// Then write files into that folder, each {"tool": "...", "arguments": {...}}, named NN-anything.call.json.
// The answer of each lands next to it as NN-anything.out.txt. A file named "stop" ends the session.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = process.argv[2];
if (!dir || !existsSync(dir)) {
  console.error("usage: node server/test/session.mjs <existing folder>");
  process.exit(2);
}
const here = path.dirname(fileURLToPath(import.meta.url));
const client = new Client({ name: "session", version: "0" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(here, "..", "index.js")], env: { ...process.env } }));
console.log("session open");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const textOf = (r) => r.content[0].text;

while (!existsSync(path.join(dir, "stop"))) {
  const next = readdirSync(dir).filter((f) => f.endsWith(".call.json")).sort()[0];
  if (!next) {
    await sleep(400);
    continue;
  }
  const file = path.join(dir, next);
  const { tool, arguments: args = {} } = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  const log = [];
  let at = Date.now();
  const step = (name, r) => {
    log.push(`--- ${name}${r.isError ? " (isError)" : ""}, ${((Date.now() - at) / 1000).toFixed(1)} s`, textOf(r));
    at = Date.now();
    try {
      return JSON.parse(textOf(r));
    } catch {
      return null;
    }
  };
  try {
    let j = step(tool, await client.callTool({ name: tool, arguments: args }));
    while (j && j.status === "running" && j.job_id) j = step("get_job", await client.callTool({ name: "get_job", arguments: { job_id: j.job_id, wait_seconds: 55 } }));
  } catch (e) {
    log.push(`--- ${tool} threw: ${e.message}`);
  }
  renameSync(file, file.replace(/\.call\.json$/, ".done.json"));
  writeFileSync(file.replace(/\.call\.json$/, ".out.txt"), log.join("\n") + "\n");
  console.log(`${next}: done`);
}
await client.close();
console.log("session closed");
