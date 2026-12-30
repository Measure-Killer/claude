import { __exports as format } from '../../../../_virtual/index10.js';
import { __require as requireFormat$1 } from './format.js';

var hasRequiredFormat;

function requireFormat () {
	if (hasRequiredFormat) return format;
	hasRequiredFormat = 1;
	Object.defineProperty(format, "__esModule", { value: true });
	const format_1 = /*@__PURE__*/ requireFormat$1();
	const format$1 = [format_1.default];
	format.default = format$1;
	
	return format;
}

export { requireFormat as __require };
