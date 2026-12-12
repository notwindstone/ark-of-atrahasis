import type { Owner } from "./owner.ts";
import type { SafeDomain } from "./types.ts";

export const owners = new WeakMap<SafeDomain, Owner>();
