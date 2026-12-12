import { error, hasOwn } from "./errors.ts";

export function invalid(op: string): never {
  throw error("INVALID_POLICY", op);
}

export function checkKeys(record: unknown, allowed: readonly string[], op: string): asserts record is object {
  try {
    if (
      !record ||
      typeof record !== "object" ||
      Array.isArray(record) ||
      Reflect.ownKeys(record).some((k) => typeof k !== "string" || !allowed.includes(k))
    )
      invalid(op);
  } catch {
    invalid(op);
  }
}
export function readOwnDataProperty(record: object, key: PropertyKey, op: string): unknown {
  try {
    const descriptor = Object.getOwnPropertyDescriptor(record, key);
    if (!descriptor) return undefined;
    if (!hasOwn(descriptor, "value")) invalid(op);
    return descriptor.value;
  } catch {
    invalid(op);
  }
}

export function* items(input: unknown, op: string) {
  if (!Array.isArray(input)) invalid(op);
  const length = readOwnDataProperty(input, "length", op);
  if (typeof length !== "number" || !Number.isSafeInteger(length) || length < 0) invalid(op);
  for (let i = 0; i < length; i++) yield readOwnDataProperty(input, i, op);
}
