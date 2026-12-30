import { __exports as validation } from '../../../../_virtual/index8.js';
import { __require as requireLimitNumber } from './limitNumber.js';
import { __require as requireMultipleOf } from './multipleOf.js';
import { __require as requireLimitLength } from './limitLength.js';
import { __require as requirePattern } from './pattern.js';
import { __require as requireLimitProperties } from './limitProperties.js';
import { __require as requireRequired } from './required.js';
import { __require as requireLimitItems } from './limitItems.js';
import { __require as requireUniqueItems } from './uniqueItems.js';
import { __require as require_const } from './const.js';
import { __require as require_enum } from './enum.js';

var hasRequiredValidation;

function requireValidation () {
	if (hasRequiredValidation) return validation;
	hasRequiredValidation = 1;
	Object.defineProperty(validation, "__esModule", { value: true });
	const limitNumber_1 = /*@__PURE__*/ requireLimitNumber();
	const multipleOf_1 = /*@__PURE__*/ requireMultipleOf();
	const limitLength_1 = /*@__PURE__*/ requireLimitLength();
	const pattern_1 = /*@__PURE__*/ requirePattern();
	const limitProperties_1 = /*@__PURE__*/ requireLimitProperties();
	const required_1 = /*@__PURE__*/ requireRequired();
	const limitItems_1 = /*@__PURE__*/ requireLimitItems();
	const uniqueItems_1 = /*@__PURE__*/ requireUniqueItems();
	const const_1 = /*@__PURE__*/ require_const();
	const enum_1 = /*@__PURE__*/ require_enum();
	const validation$1 = [
	    // number
	    limitNumber_1.default,
	    multipleOf_1.default,
	    // string
	    limitLength_1.default,
	    pattern_1.default,
	    // object
	    limitProperties_1.default,
	    required_1.default,
	    // array
	    limitItems_1.default,
	    uniqueItems_1.default,
	    // any
	    { keyword: "type", schemaType: ["string", "array"] },
	    { keyword: "nullable", schemaType: "boolean" },
	    const_1.default,
	    enum_1.default,
	];
	validation.default = validation$1;
	
	return validation;
}

export { requireValidation as __require };
