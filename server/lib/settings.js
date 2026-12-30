// The three settings of the connector reach the server as environment variables: MK_CLI_PATH, MK_OUTPUT_DIR
// and MK_DEVICE_CODE. The .mcpb for Claude Desktop sets them from its settings dialog. The plugin declares no
// settings: the Claude desktop app does not start a plugin's server whose configuration refers to a plugin
// setting, whether the setting has a default or not. With the plugin, a user who needs one of the three sets
// it as a Windows environment variable. Every name is written out: the server reads these three variables and
// no other setting.
const read = {
  CLI_PATH: () => process.env.MK_CLI_PATH,
  OUTPUT_DIR: () => process.env.MK_OUTPUT_DIR,
  DEVICE_CODE: () => process.env.MK_DEVICE_CODE,
};

/** The value of a setting (CLI_PATH, OUTPUT_DIR, DEVICE_CODE), or undefined. An unset one can arrive empty or as its placeholder. */
function setting(key) {
  const value = read[key]();
  return value && !value.startsWith("${") ? value : undefined;
}

export { setting };
