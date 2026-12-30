import { parseDef } from '../parseDef.js';

function parseDefaultDef(_def, refs) {
    return {
        ...parseDef(_def.innerType._def, refs),
        default: _def.defaultValue(),
    };
}

export { parseDefaultDef };
