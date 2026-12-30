function parseEnumDef(def) {
    return {
        type: "string",
        enum: Array.from(def.values),
    };
}

export { parseEnumDef };
