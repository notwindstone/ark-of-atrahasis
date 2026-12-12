import { expect, test } from "bun:test";
import { createSafeDomain } from "../src/index.ts";
import { getRealNode } from "../src/host.ts";
import { scanCSSNetworkRisk, validStyle } from "../src/validators.ts";
import { fixture } from "./helpers.ts";

function seeded(seed: number) {
  return (limit: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor(seed / 2 ** 32 * limit);
  };
}

test("seeded CSS spellings preserve network and deferred policy decisions", () => {
  const next = seeded(0x61726b);
  const names = ["url", "src", "image", "image-set", "-webkit-image-set", "attr", "env", "var"];
  for (let i = 0; i < 300; i++) {
    const index = next(names.length);
    const name = Array.from(names[index], c => [
      c, c.toUpperCase(), "\\" + c.charCodeAt(0).toString(16) + " ",
    ][next(3)]).join("");
    const prefix = ["", "my-", "界", ",", "x/**/"][next(5)];
    const open = ["(", "/**/(", String.raw`\(`, String.raw`\28 `][next(4)];
    const quote = ["", "", "'", '"'][next(4)];
    const value = quote + prefix + name + open + "x)" + quote;
    const callable = !quote && !["my-", "界"].includes(prefix) && open.endsWith("(") && !open.startsWith("\\");
    const network = callable && index < 5;
    expect(scanCSSNetworkRisk(value), value).toBe(network);
    expect(validStyle("cursor", value), value).toBe(!callable);
    expect(validStyle("fontFamily", value), value).toBe(!network);
  }
});

test("seeded mount lifecycles follow node placement and stylesheet ownership", () => {
  const { document, root, win } = fixture();
  const next = seeded(0x61747261);
  for (let sequence = 0; sequence < 12; sequence++) {
    const domains = [0, 1].map(() => createSafeDomain(document, { allowStylesheet: true }));
    const mounts = [0, 1, 2].map(i => {
      const host = root();
      const parent = i === 1 ? host.attachShadow({mode: "closed"}) : host;
      const domain = domains[i >> 1];
      const mount = domain.mount(parent);
      const sheet = mount.createStyle();
      const sheetNode = (i === 1 ? parent : document.head).lastChild!;
      const node = mount.createButton();
      mount.appendChild(node);
      const real = getRealNode(domain, node)!;
      let calls = 0;
      const off = node.onClick(() => calls++);
      return { host, parent, domain, mount, sheet, sheetNode, node, real, off, calls: () => calls,
        location: i, live: true, mounted: true, listening: true, styled: true };
    });
    for (let step = 0; step < 20; step++) {
      const m = mounts[next(3)], dest = next(3);
      switch (next(6)) {
        case 0:
          if (m.live && mounts[dest].mounted) {
            mounts[dest].parent.appendChild(m.real);
            m.location = dest;
            m.live = m.domain === mounts[dest].domain;
          }
          break;
        case 1:
          m.off();
          m.listening = false;
          break;
        case 2:
          m.sheet.dispose();
          m.styled = false;
          break;
        case 3:
          m.mount.dispose();
          m.mounted = m.styled = false;
          for (const n of mounts) if (mounts[n.location] === m) n.live = false;
          break;
        case 4:
          if (step > 9) {
            m.domain.dispose();
            for (const n of mounts) if (n.domain === m.domain) n.mounted = n.live = n.styled = false;
          }
          break;
        case 5:
          if (m.live) {
            m.node.dispose();
            m.live = false;
          }
          break;
      }
      for (const n of mounts) {
        const before = n.calls();
        n.real.dispatchEvent(new win.Event("click") as unknown as Event);
        expect(n.calls()).toBe(before + Number(n.listening && n.live));
        expect(getRealNode(n.domain, n.node)).toBe(n.live ? n.real : undefined);
        expect(n.sheetNode.isConnected).toBe(n.styled);
      }
    }
    for (const domain of domains) domain.dispose();
    for (const m of mounts) m.host.remove();
  }
});

// Independent reference: materialize both complete spellings before matching either one.
const networkSyntax = /@import(?![a-z0-9_\x80-\uffff-])|(?:^|<!--|[^a-z0-9_\x80-\uffff-])(?:url|(?:-webkit-)?image-set|image|src)[ \t\n\r\f]*\(/i;
const deferredSyntax = /(?:^|<!--|[^a-z0-9_\x80-\uffff-])(?:var|env|attr)[ \t\n\r\f]*\(/i;
function referenceRisk(value: string, blockDeferred: boolean): boolean {
  const unsafe = (stream: string) => networkSyntax.test(stream) || (blockDeferred && deferredSyntax.test(stream));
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

test("CSS scanning agrees with both complete reference streams", () => {
  function check(css: string) {
    expect(scanCSSNetworkRisk(css), JSON.stringify(css)).toBe(referenceRisk(css, false));
    expect(validStyle("cursor", css), JSON.stringify(css)).toBe(!!css.trim() && !referenceRisk(css, true));
  }
  for (const css of [
    "prefix/**/u/**/rl(", "prefix/**/url(", "u/**/rl(", "prefix\\\nu/**/rl(",
    "/**/@import", "@im/**/port", "@import/**/ant", "@i\\\r\nmport", "@\\69\r\nmport",
    "<!/**/--url(", "<!\\2d -image(", "<!-webkit-image-set(/**/", "<!---webkit-image-set(/**/",
    "url\\(", "url\\28 ", "url\\", "url/**/ \r\n\t\f(", "'\\\r\nurl('", "'\\a url('",
    "/*", "/**/ /*", "/*/*/url(", "u'ignored'rl(", "'x\r\nURL(", "url\\0 (",
    "\\000075\\000072\\00006c(", "\\75\r\nrl(", "\\110000url(", "\\D800url(", "\\10ffffurl(",
    "a/**/v/**/ar(", "a/**/var(", "e\\\rnv(", "at/**/tr(", "x/**/<!--env(", "@image(/**/",
  ]) check(css);
  const names = ["url", "src", "image", "image-set", "-webkit-image-set", "@import", "var", "env", "attr"];
  const gaps = ["", "/**/", "\\\n", "\\\r\n", "\\\f"];
  for (const name of names) {
    for (let i = 0; i <= name.length; i++) {
      for (const prefix of ["", "prefix/**/", "<!--", "é", "@", "'x'"]) {
        for (const gap of gaps) check(prefix + name.slice(0, i) + gap + name.slice(i) + " (");
      }
    }
  }
  const next = seeded(0x435353);
  const parts = [
    ...names, ...gaps, "(", " (", "/**/(", ")", "u", "rl(", "im", "port", "ge", "-set(",
    "@", "<", "!", "-", "--", "<!--", "'", '"', "\\'", '\\"', "/*", "*/", "a", "1", "_", "界",
    "\\", "\\(", "\\@", "\\2d ", "\\69", "\\72 ", "\\0", "\\000075", "\\000000", "\\a\r\n",
    " ", "\r", "\n", "\r\n", "\t", "\f", "\0", "\ud800", "😀",
  ];
  for (let i = 0; i < 10000; i++) {
    let css = "";
    const count = 1 + next(24);
    for (let j = 0; j < count; j++) css += parts[next(parts.length)];
    check(css);
  }
});
