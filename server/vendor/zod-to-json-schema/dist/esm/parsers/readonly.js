import { parseDef } from '../parseDef.js';

const parseReadonlyDef = (def, refs) => {
    return parseDef(def.innerType._def, refs);
};

export { parseReadonlyDef };
