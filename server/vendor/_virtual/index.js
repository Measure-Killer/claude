import { getDefaultExportFromCjs } from './_commonjsHelpers.js';
import { __require as requireDist } from '../ajv-formats/dist/index.js';

var distExports = requireDist();
const _addFormats = /*@__PURE__*/getDefaultExportFromCjs(distExports);

export { _addFormats as default };
