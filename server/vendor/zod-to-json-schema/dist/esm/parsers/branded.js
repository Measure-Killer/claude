import { parseDef } from '../parseDef.js';

function parseBrandedDef(_def, refs) {
    return parseDef(_def.type._def, refs);
}

export { parseBrandedDef };
