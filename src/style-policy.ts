import { invalid, checkKeys, items, readOwnDataProperty } from "./policy-record.ts";
import { canonicalProperty, type CanonicalStyleProperty } from "./style-property.ts";

export type SafeStylePolicy =
  | { readonly allowedProperties: readonly string[]; readonly denyAll?: undefined }
  | { readonly denyAll: true; readonly allowedProperties?: undefined };

export function compileStylePolicy(policy?: SafeStylePolicy) {
  let allowed: Set<CanonicalStyleProperty> | undefined;
  if (policy !== undefined) {
    const op = "stylePolicy";
    try {
      checkKeys(policy, ["allowedProperties", "denyAll"], op);
      allowed = new Set();
      const denyAll = readOwnDataProperty(policy, "denyAll", op);
      const properties = readOwnDataProperty(policy, "allowedProperties", op);
      if (denyAll !== undefined) {
        if (denyAll !== true || properties !== undefined) invalid(op);
      } else {
        for (const value of items(properties, op)) {
          const prop = canonicalProperty(value);
          if (!prop) invalid(op);
          allowed.add(prop);
        }
      }
    } catch {
      invalid(op);
    }
  }
  return {
    resolve(key: unknown): CanonicalStyleProperty | undefined {
      const name = canonicalProperty(key);
      return name && (!allowed || allowed.has(name)) ? name : undefined;
    },
  };
}
