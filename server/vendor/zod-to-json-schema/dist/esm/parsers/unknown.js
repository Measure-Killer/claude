import { parseAnyDef } from './any.js';

function parseUnknownDef(refs) {
    return parseAnyDef(refs);
}

export { parseUnknownDef };
