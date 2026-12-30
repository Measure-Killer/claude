# Power BI Model Cleanup and Column Lineage for Claude

A plugin that lets Claude clean up Power BI semantic models and trace column lineage. It runs [Measure Killer](https://measurekiller.com) on your Windows PC. Ask Claude what is unused in a Power BI semantic model, which DAX is broken, which best-practice rules a model violates, where a column comes from and where it is used, or how often a report is opened. Claude runs the analysis with the Measure Killer you already have installed and reads the result.

**You need Measure Killer with a license: a paid license or a [free trial](https://measurekiller.com/trial).** The free version of Measure Killer is not enough, because Measure Killer checks the license before every analysis.

The plugin holds a local MCP server (Node, stdio). Each tool starts the `measurekiller-cli.exe` of **your own Measure Killer installation**. The plugin ships no Measure Killer code: your installation, your license (a trial works) and your own Power BI access do the work. It only reads. Nothing in Power BI or Fabric is changed.

```
Claude Code / Cowork / Claude Desktop
      │  MCP over stdio
      ▼
server/index.js (Node, runs on your Windows PC)
      │  starts it, reads the JSON files it saves
      ▼
measurekiller-cli.exe  ──►  Power BI Desktop (local) / Power BI service (your sign-in)
```

## Before the first use: a license

Measure Killer checks its license before every analysis, so the plugin does nothing without one. The license is added once, in the Measure Killer app itself, not in Claude.

1. Install [Measure Killer](https://measurekiller.com/download) 3.0.3 or newer on your Windows PC.
2. Get a license. A [free trial](https://measurekiller.com/trial) is enough: the license key and its signature come by e-mail.
3. Open the Measure Killer app once and enter the key and the signature under License. The steps are in [License keys](https://measurekiller.com/docs/reference/license-keys).
4. Add the plugin and ask Claude: "Check my access with Measure Killer."

A key is never typed into the chat. If your company bought Measure Killer and you have a `license.json` file, Claude can save it for you without the app: give it the path of the file.

## Requirements

- **Windows.** Measure Killer runs on Windows only. On another system every tool answers that it needs a Windows PC.
- **Measure Killer 3.0.3 or newer**, installed, with a license saved on the PC. The plugin reads the installed version: a tool that needs a newer Measure Killer says which one, and nothing breaks when Measure Killer is updated first. A [free trial](https://measurekiller.com/trial) is enough. The free version of Measure Killer alone is not: without a license every analysis stops, and Claude points you to the trial.
- **Node.js 18 or newer** on the `PATH` for Claude Code and Cowork. Claude Desktop brings its own.
- For anything in the Power BI service: an account that can open the workspace. You sign in yourself, in a browser window, once per session.

## Install

**Claude Code and Cowork (plugin):**

```
/plugin marketplace add Measure-Killer/claude
/plugin install measure-killer@measure-killer
```

**Claude Desktop chat (extension):** download [`measure-killer.mcpb`](https://github.com/Measure-Killer/claude/raw/downloads/measure-killer.mcpb) and double-click it, or go to Settings → Extensions → Install extension. The file is signed by Brunner BI GmbH.

**Any MCP client, from a checkout:**

```powershell
claude mcp add measure-killer -- node "C:\path\to\measure-killer-connector\server\index.js"
```

## Try it

- "Check my access with Measure Killer." (finds the installation and checks the license)
- "What is unused in the file I have open in Power BI Desktop? The reports that use it are in C:\Reports."
- "Is any DAX broken in the Sales model in the Finance workspace?"
- "Where does the column Sales[Amount] come from, and which visuals use it?"
- "Which reports and models are built on the semantic model Sales, across all workspaces?"
- "Which reports in the Finance workspace did nobody open?"

## Tools

No tool changes anything in Power BI or Fabric. Seventeen of the 20 tools only read. The other three act on your own PC: `license_activate` saves a license, `cancel_job` stops a run, and `service_sign_out` ends the sign-in. The first tool that starts with `service_` opens a browser sign-in, and the ones after it use that sign-in again.

| Tool | What it does | CLI command |
|---|---|---|
| `mk_status` | Finds the installation and checks the license | `--version`, `license check` |
| `license_activate` | Saves a license from a `license.json` file, which a company gets when it buys Measure Killer. A trial key and its signature are entered in the Measure Killer app instead | `license activate --file` (never `--key`, so the key never reaches the chat) |
| `get_cli_guide` | The guide of the installed command line, one section at a time | `guide` |
| `local_list_open_files`, `local_analyze_open_file` | A model open in Power BI Desktop, with the report files or folder you name | `local models`, `local analyze` |
| `service_list_workspaces`, `service_list_workspace_items` | What you can open in the service | `service workspaces`, `service items` |
| `service_analyze_semantic_model` | One semantic model and everything built on it | `service model` |
| `service_check_report` | Best-practice rules of one report | `service report` |
| `service_report_usage` | Opens, users and load times per report of a workspace | `service report-usage` |
| `service_analyze_fabric_item` | A dataflow, lakehouse, warehouse or Fabric SQL database | `service dataflow / lakehouse / warehouse / sql-database` |
| `service_analyze_data_source` | Which columns of one data source are read | `service datasource` |
| `service_downstream_lineage` | Every item that uses an item | `service lineage` |
| `service_sign_out` | Ends the sign-in of the session | closes the `shell` process |
| `get_job`, `cancel_job` | Wait for a long run, or stop it | |
| `list_runs`, `query_results`, `get_suggestions` | Read the saved result files | |
| `get_column_lineage` | The path of one column or measure, from the lineage a run saved. No new analysis | |

One run covers **one semantic model or one data source**, with the rights of the signed-in user. The plugin does not scan a whole workspace or tenant and does not run unattended.

How it works:

- **Every analysis saves its result to files** in a run folder of its own. Claude gets a compact summary: how much of the model is used (size and percent), broken DAX, the Measure Killer suggestions as a numbered guide, counts by status, the 25 largest unused objects, violated rules, and what is missing from the result. To dig deeper, Claude filters the saved files with `query_results`.
- **The suggestions are the guide.** After a semantic model analysis Claude gives you the "Clean your model" suggestions as next steps, in the order of the app. The first step is removing what is unused, and each step says what it saves.
- **Lineage in the chat.** Every semantic model analysis comes with the item lineage (what feeds the model and which reports and models are built on it) and the column lineage from the source tables to the report pages. Claude prints both in the chat, so there is no file to open. A web page of the lineage is saved only when you ask for one.
- **Long runs and sign-ins.** A tool waits up to 40 seconds. If the run is still going, it answers `running` with a `job_id` and any line you have to act on, such as the sign-in. Claude then calls `get_job`.
- **One sign-in per session.** The `service_` tools share one `measurekiller-cli.exe shell` process, so you sign in once and the later calls open no window. The sign-in ends when you ask Claude to sign out, when a run is cancelled, after 60 minutes without a service call, or when Claude closes. A model on a capacity can open a second Microsoft sign-in window the first time.
- **Models on a capacity, and XMLA.** A semantic model on a Premium or Fabric capacity is read through XMLA, which is the second sign-in window. If you close that window, or the model is in a Pro workspace, Measure Killer reads the model with the DAX INFO functions on its own, and the result is the same. If the Power BI service refuses those queries too, your tenant is not enabled for them yet: [contact us](https://measurekiller.com/contact?topic=support#form) with your tenant ID. Only a clean TMDL copy needs XMLA. Without it you follow the guide by hand, and Claude gives you the full list of what is unused, in the chat or as `unused_objects.csv`.
- **Guardrails.** `local_analyze_open_file` refuses to run without report files unless you confirm, because everything only a visual uses would read as unused. A clean TMDL copy is never written into a PBIP project folder unless you ask for exactly that. Paths must be absolute.

## What the plugin runs, sends and fetches

Everything runs on your PC. The server itself opens no network connection.

- **Programs it starts:**
  - `measurekiller-cli.exe` from your Measure Killer installation, for every analysis. For the `service_` tools one such process stays open while you are signed in.
  - `reg.exe query`, to read the install folder of Measure Killer from the registry when the `MEASUREKILLER_CLI` variable is not set.
  - `powershell.exe` with one fixed command, `[Environment]::GetFolderPath('MyDocuments')`, to find your Documents folder for the results.
- **A second try when the Power BI service stumbles.** The service sometimes answers "Tenant not authorized for cluster" for a workspace and is fine a moment later. A `service_` run that sees this answer runs a second time, once. If the second try sees it again, Claude gets the result with a line that names the workspaces it does not cover.
- **What Measure Killer connects to:** its license service (license check), and Microsoft's sign-in, Power BI and Fabric endpoints for the `service_` tools. The addresses are listed in the [network requirements](https://measurekiller.com/docs/getting-started/install#network-requirements). The server of this plugin makes no network call itself. The local tools only talk to Power BI Desktop on your own machine.
- **Files it writes:** result files (JSON, and an HTML lineage page or a clean TMDL copy when you ask for one) in the results folder, by default `Documents\Measure Killer\Claude`. If your Documents folder syncs to OneDrive, so do these files.
- **What goes to Claude:** the summaries and whatever Claude reads from the result files. That includes names of workspaces, models, tables, columns and measures, DAX and M code, and error messages. `service_report_usage` saves its detail files, which hold e-mail addresses, only on request.
- **What it never touches:** your license key and `auth.json` are never read or passed through the server, and it holds no credentials. You sign in to Microsoft yourself, in the browser. The sign-in is kept in the memory of the Measure Killer process only: no token is written to a file, and the server never sees it.
- **Dependencies:** two npm packages, `@modelcontextprotocol/sdk` and `zod`, and the six packages those two need. Their code is shipped with the plugin in `server/vendor/`, one readable file per module, so nothing is downloaded or installed when you add the plugin. The exact versions and the license texts are in [`server/vendor/THIRD-PARTY-LICENSES.md`](server/vendor/THIRD-PARTY-LICENSES.md).

## Settings

The plugin works without any setting. All three are optional.

| Setting | Default | Environment variable |
|---|---|---|
| Results folder | `Documents\Measure Killer\Claude` | `MK_OUTPUT_DIR` |
| Path to `measurekiller-cli.exe` | Found through the `MEASUREKILLER_CLI` variable, the registry or the default install folders | `MK_CLI_PATH` |
| Sign in with a device code | Off: a browser window opens on this PC | `MK_DEVICE_CODE` (`true`) |

- **Claude Desktop extension:** the three settings are in the extension's own settings dialog.
- **Plugin (Claude Code and Cowork):** set the Windows environment variable, then start Claude again. For example, in PowerShell: `setx MK_OUTPUT_DIR "D:\Measure Killer results"`. The plugin has no settings dialog, because the Claude desktop app does not start a plugin's server that depends on plugin settings.

## Troubleshooting

- **Start with "Check my access with Measure Killer."** Claude calls `mk_status`, which says whether the installation was found, which version it is and whether a license is saved.
- **"measurekiller-cli.exe was not found":** install Measure Killer 3.0.3 or newer, or set the path to `measurekiller-cli.exe` (see [Settings](#settings)).
- **No license (exit code 4):** request a [free trial](https://measurekiller.com/trial) and enter the license key and the signature in the Measure Killer app under License. The steps are in [License keys](https://measurekiller.com/docs/reference/license-keys).
- **A `service_` run seems to hang:** look for the sign-in window. The second one, "Sign in to your account", can open behind other windows.
- **"The Power BI service refused the DAX query":** your tenant is not enabled for the DAX INFO functions yet. [Contact us](https://measurekiller.com/contact?topic=support#form) with your tenant ID.
- **The server does not start in Claude Code or Cowork:** check that `node --version` prints 18 or newer in a terminal.
- **Anything else:** Measure Killer writes its log to `%APPDATA%\Measure Killer\log\measurekiller.log`, and [support](https://measurekiller.com/contact?topic=support#form) answers within one business day.

## For reviewers

To test the plugin you need a Windows PC with Measure Killer 3.0.3 or newer and a license.

- **License:** request a [free trial](https://measurekiller.com/trial), or write to us through the [contact form](https://measurekiller.com/contact?topic=support#form), and mention the directory review. The license key and the signature come by e-mail, and [License keys](https://measurekiller.com/docs/reference/license-keys) shows where to enter them.
- **Without a Power BI tenant:** open any `.pbix` file in Power BI Desktop (Microsoft publishes [sample files](https://learn.microsoft.com/en-us/power-bi/create-reports/sample-datasets)) and ask "What is unused in the file I have open in Power BI Desktop?". The `local_` tools, `query_results`, `get_suggestions` and `get_column_lineage` need no sign-in.
- **With a Power BI tenant:** the `service_` tools sign in with your own account in a browser window and read the workspaces that account can open. If you need an account with sample data for the review, tell us in the same message.

## Privacy, support and security

- Privacy policy: https://measurekiller.com/privacy-policy
- Documentation: this README, and the [Measure Killer command line docs](https://measurekiller.com/docs/getting-started/ai-and-the-cli)
- Support: https://measurekiller.com/contact?topic=support#form
- Security reports: gregor@brunner.bi

## License

The plugin is under the [MIT License](LICENSE). That covers the code in this repository only. Measure Killer itself, which the plugin starts, is a separate product with its own license, and the plugin does not work without it. "Measure Killer" is a name of Brunner BI GmbH. Power BI and Microsoft Fabric are trademarks of Microsoft; this plugin is not affiliated with or endorsed by Microsoft.

## Develop

```powershell
node server/index.js                  # the server, on standard input and output
claude plugin validate .              # the plugin and its marketplace file
claude --plugin-dir . -p "Check my access with Measure Killer"   # load the plugin for one session
```

This repository holds the plugin for Claude Code and Cowork: `.claude-plugin/plugin.json`, `.mcp.json` and the server in `server/`. The server runs as it is, with Node.js alone: `server/index.js` and `server/lib/` are our code, and `server/vendor/` is the code of the npm packages, written there by a build step. The Claude Desktop extension on the `downloads` branch is built from the same server code.
