// Builds manifest.json, with the tool list read from the running server.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { readFileSync, writeFileSync } from "node:fs";
const root = process.argv[2];
const { version } = JSON.parse(readFileSync(`${root}/package.json`, "utf8"));
const t = new StdioClientTransport({ command: process.execPath, args: [`${root}/server/index.js`], env: { ...process.env, MK_OUTPUT_DIR: process.env.TMPDIR } });
const c = new Client({ name: "gen", version: "0" });
await c.connect(t);
const tools = (await c.listTools()).tools.map((x) => ({ name: x.name, description: x.description.split(". ")[0].replace(/\.$/, "") + "." }));
await c.close();
const manifest = {
  manifest_version: "0.3",
  name: "measure-killer",
  display_name: "Measure Killer",
  version,
  description: "Clean up Power BI semantic models and trace column lineage: find unused columns, measures and tables, broken DAX and visuals, best-practice violations and report usage in Power BI and Fabric. Runs Measure Killer on your Windows PC.",
  long_description:
    "Power BI model cleanup and column lineage for Claude. It lets Claude run Measure Killer on this PC: the unused columns, measures and tables of a model open in Power BI Desktop or in the Power BI service, the Clean your model suggestions, best-practice rules, broken DAX and visuals, column lineage, what uses an item, and report usage.\n\nRequires Measure Killer 3.0.3 or newer for Windows and a Measure Killer license saved on this PC (a trial license works). It works with your own access and only reads: nothing in Power BI is changed. Commands on the Power BI service open a sign-in window in your browser.\n\nWhat Measure Killer returns (names, DAX and M code) is sent to Claude.",
  author: { name: "Brunner BI GmbH", url: "https://measurekiller.com" },
  icon: "icon.png",
  homepage: "https://measurekiller.com",
  repository: { type: "git", url: "https://github.com/Measure-Killer/claude" },
  documentation: "https://measurekiller.com/docs/getting-started/ai-and-the-cli",
  support: "https://measurekiller.com",
  server: {
    type: "node",
    entry_point: "server/index.js",
    mcp_config: {
      command: "node",
      args: ["${__dirname}/server/index.js"],
      env: {
        MK_CLI_PATH: "${user_config.cli_path}",
        MK_OUTPUT_DIR: "${user_config.output_dir}",
        MK_DEVICE_CODE: "${user_config.device_code}",
      },
    },
  },
  tools,
  keywords: ["power bi", "power bi model cleanup", "column lineage", "data lineage", "microsoft fabric", "semantic model", "dax", "unused columns", "unused measures", "best practices", "governance", "tmdl", "measure killer"],
  license: "MIT",
  compatibility: { platforms: ["win32"], runtimes: { node: ">=18.0.0" } },
  user_config: {
    output_dir: {
      type: "directory",
      title: "Results folder",
      description: "Where Measure Killer saves its result files (JSON). Each run gets a folder of its own.",
      default: "${DOCUMENTS}/Measure Killer/Claude",
      required: false,
    },
    cli_path: {
      type: "file",
      title: "Path to measurekiller-cli.exe",
      description: "Leave empty: it is found through the MEASUREKILLER_CLI variable or the registry. Set it for a developer build or an unusual install.",
      required: false,
    },
    device_code: {
      type: "boolean",
      title: "Sign in with a device code",
      description: "Sign in to the Power BI service with a code on another device instead of a browser window on this PC.",
      default: false,
      required: false,
    },
  },
};
writeFileSync(`${root}/manifest.json`, JSON.stringify(manifest, null, 2) + "\n");
console.log(`manifest.json with ${tools.length} tools`);
