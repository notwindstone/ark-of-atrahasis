import { error, type SafeDOMError } from "./errors.ts";
import { invalid, checkKeys, items, readOwnDataProperty } from "./policy-record.ts";

const sinks = [
  "anchor.href",
  "image.src",
  "video.src",
  "video.poster",
  "audio.src",
  "source.src",
] as const;
export type URLSink = (typeof sinks)[number];
export type URLProtocol = "https:" | "http:";
export interface URLSinkPolicy {
  readonly allowedOrigins?: readonly string[] | undefined;
  readonly allowedScopes?: readonly string[] | undefined;
  readonly allowedProtocols?: readonly URLProtocol[] | undefined;
  readonly allowCredentials?: boolean | undefined;
  readonly allowQuery?: boolean | undefined;
  readonly allowFragment?: boolean | undefined;
  readonly maxLength?: number | undefined;
}
export interface SafeURLPolicy {
  readonly baseURL?: string | undefined;
  readonly sinks: Readonly<Partial<Record<URLSink, URLSinkPolicy | undefined>>>;
}
export type SafeURLDecision =
  Readonly<{ allowed: true; url: string }> | Readonly<{ allowed: false; error: SafeDOMError }>;
type URLConstructor = new (url: string, base?: string) => URL;
function httpURL(value: unknown, URLImpl: URLConstructor, op: string) {
  if (typeof value !== "string") invalid(op);
  const url = new URLImpl(value);
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) invalid(op);
  return url;
}
function compileSink(rule: unknown, URLImpl: URLConstructor, op: string) {
  checkKeys(
    rule,
    ["allowedOrigins", "allowedScopes", "allowedProtocols", "allowCredentials", "allowQuery", "allowFragment", "maxLength"],
    op,
  );
  const field = (key: string) => readOwnDataProperty(rule, key, op);
  const flag = (key: string) => {
    const value = field(key);
    if (value === undefined) return false;
    if (typeof value !== "boolean") invalid(op);
    return value;
  };
  const protocols = new Set<string>();
  const configured = field("allowedProtocols");
  for (const protocol of items(configured === undefined ? ["https:"] : configured, op)) {
    if (protocol !== "https:" && protocol !== "http:") invalid(op);
    protocols.add(protocol);
  }
  const grants = new Map<string, true | string | string[]>();
  for (const key of ["allowedOrigins", "allowedScopes"] as const) {
    const values = field(key);
    if (values === undefined) continue;
    for (const value of items(values, op)) {
      const url = httpURL(value, URLImpl, op);
      if (!protocols.has(url.protocol) || /[?#]/.test(url.href)) invalid(op);
      const { origin, pathname } = url;
      if (key === "allowedOrigins") {
        if (pathname !== "/") invalid(op);
        grants.set(origin, true);
      } else {
        const paths = grants.get(origin);
        if (paths === true) continue;
        if (paths === undefined) grants.set(origin, pathname);
        else if (typeof paths === "string") grants.set(origin, [paths, pathname]);
        else paths.push(pathname);
      }
    }
  }
  if (!grants.size) invalid(op);
  const length = field("maxLength");
  const maxLength = length === undefined ? 2048 : length;
  if (typeof maxLength !== "number" || !Number.isInteger(maxLength) || maxLength < 1 || maxLength > 65536)
    invalid(op);
  return {
    grants: grants as ReadonlyMap<string, true | string | readonly string[]>,
    protocols,
    maxLength,
    credentials: flag("allowCredentials"),
    query: flag("allowQuery"),
    fragment: flag("allowFragment"),
  };
}

function matchesPath(pathname: string, scope: string) {
  return pathname.startsWith(scope) &&
    (pathname.length === scope.length || scope.endsWith("/") || pathname[scope.length] === "/");
}

function matchesScope(pathname: string, paths: string | readonly string[]) {
  if (typeof paths === "string") return matchesPath(pathname, paths);
  for (const path of paths) if (matchesPath(pathname, path)) return true;
  return false;
}

export function compileURLPolicy(policy: SafeURLPolicy | undefined, URLImpl: URLConstructor) {
  const rules = new Map<URLSink, ReturnType<typeof compileSink>>();
  let base: string | undefined;
  if (policy !== undefined) {
    const op = "urlPolicy";
    try {
      checkKeys(policy, ["baseURL", "sinks"], op);
      const configuredBase = readOwnDataProperty(policy, "baseURL", op);
      if (configuredBase !== undefined) base = httpURL(configuredBase, URLImpl, op).href;
      const configured = readOwnDataProperty(policy, "sinks", op);
      checkKeys(configured, sinks, op);
      for (const sink of sinks) {
        const rule = readOwnDataProperty(configured, sink, op);
        if (rule !== undefined) rules.set(sink, compileSink(rule, URLImpl, sink));
      }
    } catch {
      invalid(op);
    }
  }
  return Object.freeze({
    decide(sink: URLSink, input: unknown): SafeURLDecision {
      const rule = rules.get(sink);
      const deny = () =>
        Object.freeze({
          allowed: false as const,
          error: error("URL_DENIED", rule ? sink : "urlPolicy"),
        });
      if (!rule || typeof input !== "string") return deny();
      let url: URL;
      try {
        url = new URLImpl(input, base);
      } catch {
        return deny();
      }
      const { href, protocol, origin } = url;
      const grant = rule.grants.get(origin);
      if (href.length > rule.maxLength || !rule.protocols.has(protocol) || grant === undefined) return deny();
      const hash = href.indexOf("#");
      const query = href.indexOf("?");
      if (
        (!rule.fragment && hash !== -1) ||
        (!rule.query && query !== -1 && (hash === -1 || query < hash)) ||
        (!rule.credentials && (url.username || url.password)) ||
        (grant !== true && !matchesScope(url.pathname, grant))
      )
        return deny();
      return Object.freeze({ allowed: true, url: href });
    },
  });
}
