import { parseDef } from '../parseDef.js';

function parsePromiseDef(def, refs) {
    return parseDef(def.type._def, refs);
}

export { parsePromiseDef };
