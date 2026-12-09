// The three settings of the connector reach the server as environment variables. The plugin (Claude Code,
// Cowork) hands them over as CLAUDE_PLUGIN_OPTION_<KEY>, which is the name the plugin directory asks for.
// The .mcpb for Claude Desktop, and a setup by hand, use MK_<KEY>. Every name is written out: the server
// reads these six variables and no other setting.
const read = {
  CLI_PATH: () => [process.env.CLAUDE_PLUGIN_OPTION_CLI_PATH, process.env.MK_CLI_PATH],
  OUTPUT_DIR: () => [process.env.CLAUDE_PLUGIN_OPTION_OUTPUT_DIR, process.env.MK_OUTPUT_DIR],
  DEVICE_CODE: () => [process.env.CLAUDE_PLUGIN_OPTION_DEVICE_CODE, process.env.MK_DEVICE_CODE],
};

/** The value of a setting (CLI_PATH, OUTPUT_DIR, DEVICE_CODE), or undefined. An unset one can arrive empty or as its placeholder. */
export function setting(key) {
  for (const value of read[key]()) {
    if (value && !value.startsWith("${")) return value;
  }
  return undefined;
}
