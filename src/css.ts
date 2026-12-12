import { canonicalProperty, type CanonicalStyleProperty } from "./style-property.ts";

const networkSyntax = /@import(?![a-z0-9_\x80-\uffff-])|(?:^|<!--|[^a-z0-9_\x80-\uffff-])(?:url|(?:-webkit-)?image-set|image|src)[ \t\n\r\f]*\(/i;
const deferredSyntax = /(?:^|<!--|[^a-z0-9_\x80-\uffff-])(?:var|env|attr)[ \t\n\r\f]*\(/i;
function unsafeCSS(value: unknown, blockDeferred: boolean): boolean {
  const unsafe = (stream: string) => networkSyntax.test(stream) || (blockDeferred && deferredSyntax.test(stream));
  if (typeof value !== "string") return true;
  if (!/["'\\]|\/\*/.test(value)) return unsafe(value);
  const escape = /\\(?:(\r\n|[\n\r\f])|([\da-f]{1,6})(?:\r\n|[ \t\n\r\f])?|([\s\S])|$)/iy;
  // Check token boundaries at comments/continuations and the conservative joined spelling.
  const segments: string[] = [];
  let stream = "",
    quote = "";
  for (let i = 0; i < value.length; i++) {
    const c = value[i]!;
    if (c === "\\") {
      escape.lastIndex = i;
      const [, continuation, hex, literal] = escape.exec(value)!;
      i = escape.lastIndex - 1;
      if (quote) continue;
      if (continuation) {
        segments.push(stream);
        stream = "";
        continue;
      }
      let decoded = literal ?? "\ufffd";
      if (hex) {
        const code = parseInt(hex, 16);
        decoded = String.fromCodePoint(!code || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) ? 0xfffd : code);
      }
      // Escaped punctuation belongs to the identifier, even when it spells a delimiter.
      stream += /[a-z0-9_\x80-\uffff-]/i.test(decoded) ? decoded : "_";
    } else if (quote) {
      if (c === quote || c === "\n" || c === "\r" || c === "\f") quote = "";
    } else if (c === "'" || c === '"') {
      quote = c;
      stream += '""';
    } else if (c === "/" && value[i + 1] === "*") {
      const end = value.indexOf("*/", i + 2);
      if (end === -1) return true;
      segments.push(stream);
      stream = "";
      i = end + 1;
    } else stream += c;
  }
  if (!segments.length) return unsafe(stream);
  segments.push(stream);
  return unsafe(segments.join(" ")) || unsafe(segments.join(""));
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
