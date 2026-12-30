import { __exports as uri } from '../../../_virtual/uri.js';
import { __require as requireFastUri } from '../../../fast-uri/index.js';

var hasRequiredUri;

function requireUri () {
	if (hasRequiredUri) return uri;
	hasRequiredUri = 1;
	Object.defineProperty(uri, "__esModule", { value: true });
	const uri$1 = requireFastUri();
	uri$1.code = 'require("ajv/dist/runtime/uri").default';
	uri.default = uri$1;
	
	return uri;
}

export { requireUri as __require };
