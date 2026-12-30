import { parseAnyDef } from './any.js';

function parseUndefinedDef(refs) {
    return {
        not: parseAnyDef(refs),
    };
}

export { parseUndefinedDef };
