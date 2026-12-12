import { invalid, checkKeys, items, readOwnDataProperty } from "./policy-record.ts";
import { canonicalizeStyleProperty } from "./validators.ts";
import { compileURLPolicy, type SafeURLPolicy } from "./url-policy.ts";
export type { SafeURLPolicy, SafeURLDecision, URLProtocol, URLSink, URLSinkPolicy } from "./url-policy.ts";

export function createURLPolicy(policy?: SafeURLPolicy) {
  return compileURLPolicy(policy, URL);
}

export type SafeStylePolicy =
  | { readonly allowedProperties: readonly string[]; readonly denyAll?: undefined }
  | { readonly denyAll: true; readonly allowedProperties?: undefined };

export function createStylePolicy(policy?: SafeStylePolicy) {
  let allowed: Set<string> | undefined;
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
          const prop = canonicalizeStyleProperty(value);
          if (!prop) invalid(op);
          allowed.add(prop);
        }
      }
    } catch {
      invalid(op);
    }
  }
  return Object.freeze({
    allows(value: unknown) {
      const prop = canonicalizeStyleProperty(value);
      return !!prop && (!allowed || allowed.has(prop));
    },
  });
}
