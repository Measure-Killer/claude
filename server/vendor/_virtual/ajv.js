import { getDefaultExportFromCjs } from './_commonjsHelpers.js';
import { __require as requireAjv } from '../ajv/dist/ajv.js';

var ajvExports = /*@__PURE__*/ requireAjv();
const Ajv = /*@__PURE__*/getDefaultExportFromCjs(ajvExports);

export { Ajv as default };
