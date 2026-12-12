import { compileStylePolicy, type SafeStylePolicy } from "./style-policy.ts";
export type { SafeStylePolicy } from "./style-policy.ts";
import { compileURLPolicy, type SafeURLPolicy } from "./url-policy.ts";
export type { SafeURLPolicy, SafeURLDecision, URLProtocol, URLSink, URLSinkPolicy } from "./url-policy.ts";

export function createURLPolicy(policy?: SafeURLPolicy) {
  return compileURLPolicy(policy, URL);
}

export function createStylePolicy(policy?: SafeStylePolicy) {
  const { resolve } = compileStylePolicy(policy);
  return Object.freeze({
    allows(value: unknown) {
      return resolve(value) !== undefined;
    },
  });
}
