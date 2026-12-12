import { canonicalProperty, type CanonicalStyleProperty } from "./style-property.ts";

const networkSyntax = /@import(?![a-z0-9_\x80-\uffff-])|(?:^|<!--|[^a-z0-9_\x80-\uffff-])(?:url|(?:-webkit-)?image-set|image|src)[ \t\n\r\f]*\(/i;
const deferredSyntax = /(?:^|<!--|[^a-z0-9_\x80-\uffff-])(?:var|env|attr)[ \t\n\r\f]*\(/i;

interface State {
  next: Record<string, State>;
  call?: "network" | "deferred";
}
function state(): State {
  return { next: Object.create(null) };
}
function spell(start: State, name: string) {
  let current = start;
  for (const c of name) {
    const next = current.next[c] ??= state();
    current.next[c.toUpperCase()] = next;
    current = next;
  }
  return current;
}

const boundary = state(), afterAt = state(), identifier = state(), matched = state();
const afterImport = spell(afterAt, "import");
for (const start of [boundary, afterAt]) {
  for (const name of ["url", "image", "image-set", "-webkit-image-set", "src"])
    spell(start, name).call = "network";
  for (const name of ["var", "env", "attr"]) spell(start, name).call = "deferred";
}
// Whitespace ends a name but still permits its opening parenthesis.
const waiting: State = { next: boundary.next, call: "network" };
// A complete <!-- starts a new name. Its first dash can also start -webkit-image-set.
const less: State = { next: boundary.next };
const bang: State = { next: boundary.next };
const dash: State = { next: boundary.next["-"].next };

const asciiLowerBit = 0x20, nonASCII = 0x80;
const zero = 48, nine = 57, a = 97, f = 102, z = 122;
const maxEscapeDigits = 6;
function nameChar(c: string) {
  const code = c.charCodeAt(0);
  const lower = code | asciiLowerBit;
  return (lower >= a && lower <= z) || (code >= zero && code <= nine) || code >= nonASCII || c === "-" || c === "_";
}
function hexDigit(code: number) {
  if (code >= zero && code <= nine) return code - zero;
  const lower = code | asciiLowerBit;
  return lower >= a && lower <= f ? lower - a + 10 : -1;
}
const whitespace = /[ \t\n\r\f]/;

function advance(current: State, c: string, deferred: boolean): State {
  if (nameChar(c)) {
    if (current === bang && c === "-") return dash;
    if (current === dash && c === "-") return boundary;
    return current === identifier ? identifier : current.next[c] ?? identifier;
  }
  if (current === afterImport) return matched;
  if (current.call === "network" || (deferred && current.call === "deferred")) {
    if (c === "(") return matched;
    if (whitespace.test(c)) return waiting;
  }
  if (c === "@") return afterAt;
  if (c === "<") return less;
  if (current === less && c === "!") return bang;
  return boundary;
}

function unsafeCSS(value: unknown, blockDeferred: boolean): boolean {
  if (typeof value !== "string") return true;
  if (!/["'\\]|\/\*/.test(value))
    return networkSyntax.test(value) || (blockDeferred && deferredSyntax.test(value));

  // Each interpretation must be consistent across every comment and continuation.
  let joined = boundary, spaced = boundary, quote = "";
  for (let i = 0; i < value.length; i++) {
    let c = value[i], separator = false;
    if (c === "\\") {
      c = value[++i] ?? "\ufffd";
      if (c === "\r" || c === "\n" || c === "\f") {
        if (c === "\r" && value[i + 1] === "\n") i++;
        if (quote) continue;
        separator = true;
      } else {
        let code = hexDigit(c.charCodeAt(0));
        if (code >= 0) {
          const end = i + maxEscapeDigits;
          while (i + 1 < end) {
            const digit = hexDigit(value.charCodeAt(i + 1));
            if (digit < 0) break;
            code = code * 16 + digit;
            i++;
          }
          if (value[i + 1] === "\r" && value[i + 2] === "\n") i += 2;
          else if (whitespace.test(value[i + 1])) i++;
          if (quote) continue;
          c = String.fromCodePoint(!code || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) ? 0xfffd : code);
        }
        if (quote) continue;
        // An escaped delimiter is part of the identifier.
        if (!nameChar(c)) c = "_";
      }
    } else if (quote) {
      if (c === quote || c === "\n" || c === "\r" || c === "\f") quote = "";
      continue;
    } else if (c === "'" || c === '"') {
      quote = c;
    } else if (c === "/" && value[i + 1] === "*") {
      const end = value.indexOf("*/", i + 2);
      if (end === -1) return true;
      i = end + 1;
      separator = true;
    }
    if (separator) {
      spaced = advance(spaced, " ", blockDeferred);
    } else {
      const next = advance(spaced, c, blockDeferred);
      joined = joined === spaced ? next : advance(joined, c, blockDeferred);
      spaced = next;
    }
    if (joined === matched || spaced === matched) return true;
  }
  return joined === afterImport || spaced === afterImport;
}
export function scanCSSNetworkRisk(value: unknown): boolean {
  return unsafeCSS(value, false);
}
export function validStyleValue(name: CanonicalStyleProperty, value: unknown): boolean {
  return typeof value === "string" && !!value.trim() &&
    !unsafeCSS(value, name === "cursor" || name === "clip-path");
}
export function validStyle(prop: unknown, value: unknown): boolean {
  const name = canonicalProperty(prop);
  return !!name && validStyleValue(name, value);
}
