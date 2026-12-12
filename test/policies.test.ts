import { expect, test } from "bun:test";
import { Window } from "happy-dom";
import { createSafeDomain, createStylePolicy, createURLPolicy } from "../src/index.ts";
import { getRealNode } from "../src/host.ts";
import { error } from "../src/errors.ts";
import * as v from "../src/validators.ts";
import { fixture, fails } from "./helpers.ts";

test("style commits use an empty scratch declaration and preserve valid CSS", () => {
  const { domain, root } = fixture(),
    doc = domain.mount(root()),
    s = doc.createDiv().style;
  expect(s.set("color", "red")).toBe(true);
  expect(s.set("color", "not-a-color")).toBe(false);
  expect(s.get("color")).toBe("red");
  expect(s.set("color", "red")).toBe(true);
  for (const [name, value] of Object.entries({
    display: "grid",
    fontFamily: "serif",
    "font-weight": "bold",
    fontStyle: "italic",
    animationName: "slide",
    animationDuration: "2s",
  })) {
    expect(s.set(name, value)).toBe(true);
    expect(s.get(name)).toBe(value);
  }
  expect(s.remove("color")).toBe(true);
  expect(s.get("color")).toBe("");
  expect(
    createStylePolicy({
      allowedProperties: Array(500).fill("fontWeight"),
    }).allows("font-weight"),
  ).toBe(true);
  expect(createStylePolicy({ denyAll: true }).allows("color")).toBe(false);
  for (const name of [" color", "--a", "-webkit-appearance", "cssText"])
    fails("INVALID_POLICY", () => createStylePolicy({ allowedProperties: [name] }));
});
test("stylesheets require host opt-in, filter network syntax and follow the mount lifetime", () => {
  const { document, domain, root } = fixture();
  fails("POLICY_DENIED", () => domain.mount(root()).createStyle());
  const enabled = createSafeDomain(document, { allowStylesheet: true });
  for (const shadow of [true, false]) {
    const r = shadow ? root().attachShadow({ mode: "closed" }) : root(),
      doc = enabled.mount(r),
      sheet = doc.createStyle();
    const parent = shadow ? r : document.head;
    expect(parent.querySelector("style")).not.toBeNull();
    const safe = "div {color: var(--text)}";
    sheet.setCSS(safe);
    for (const css of [
      "@import 'foo'",
      "u/**/rl(x)",
      "u\\72 l(x)",
      "im\\\nage(x)",
      "src(x)",
      "-webkit-image-set(x)",
      "/*",
    ]) {
      expect(v.scanCSSNetworkRisk(css)).toBe(true);
      fails("URL_DENIED", () => sheet.setCSS(css));
      expect(sheet.getCSS()).toBe(safe);
    }
    doc.dispose();
    expect(parent.querySelector("style")).toBeNull();
  }
  const doc = enabled.mount(root());
  doc.createStyle().dispose();
  doc.createStyle();
  enabled.dispose();
  expect(document.head.querySelector("style")).toBeNull();
});
test("strict primitive and policy parsing, canonical decisions and media parameters", () => {
  const obj = {
    valueOf() {
      throw Error("coerced");
    },
    toString() {
      throw Error("coerced");
    },
  };
  for (const f of [v.requireString, v.requireBoolean, v.requireFiniteNumber])
    fails("INVALID_ARGUMENT", () => f(obj));
  for (const val of [obj, 1.5, NaN, "1", 0, 7])
    fails("INVALID_ARGUMENT", () => v.validateFactory("createHeading", val));
  expect(v.isValidMimeType('video/mp4; codecs="avc1.42E01E"')).toBe(true);
  const baseURL = "https://cdn.example/app/";
  const origins = ["https://cdn.example"];
  Object.defineProperty(origins, Symbol.iterator, {
    get() {
      throw Error("iterator");
    },
  });
  const policy = {
    baseURL,
    sinks: { "image.src": { allowedOrigins: origins } },
  };
  const urls = createURLPolicy(policy);
  expect(urls.decide("image.src", "../a")).toEqual({
    allowed: true,
    url: "https://cdn.example/a",
  });
  for (const value of ["http://cdn.example", "?x", "#", "//user@cdn.example", "//different.example", obj])
    expect(urls.decide("image.src", value).allowed).toBe(false);
  expect(urls.decide("video.src", "a").allowed).toBe(false);
  fails("INVALID_POLICY", () => createURLPolicy({ ...policy, anything: true } as never));
  fails("INVALID_POLICY", () => createURLPolicy({ baseURL, sinks: { "img.src": {} } } as never));
  fails("INVALID_POLICY", () =>
    createURLPolicy({
      baseURL,
      sinks: {
        "image.src": {
          get allowedOrigins(): never {
            throw Error();
          },
        },
      },
    }),
  );
});
test("native control state, safe defaults and rollback of input type and autocomplete", () => {
  const { domain, root, document, win } = fixture(),
    doc = domain.mount(root());
  const input = doc.createInput(),
    raw = getRealNode(domain, input) as HTMLInputElement;
  expect(raw.autocomplete).toBe("off");
  expect((getRealNode(domain, doc.createButton()) as HTMLButtonElement).type).toBe("button");
  fails("INVALID_ARGUMENT", () => input.setType("password" as never));
  fails("INVALID_ARGUMENT", () => input.setAutofocus(true as never));
  input.setType("number");
  input.setValue("invalid");
  expect(input.getValue()).toBe(raw.value);
  const d = Object.getOwnPropertyDescriptor(win.Element.prototype, "setAttribute")!;
  let reject = false;
  Object.defineProperty(win.Element.prototype, "setAttribute", {
    ...d,
    value: function (k: string, val: string) {
      if (reject && k === "autocomplete") {
        reject = false;
        throw Error("injected failure");
      }
      return d.value.call(this, k, val);
    },
  });
  try {
    const owner = createSafeDomain(document),
      node = owner.mount(root()).createInput(),
      real = getRealNode(owner, node) as HTMLInputElement;
    reject = true;
    fails("DOM_OPERATION_FAILED", () => node.setType("number"));
    expect(real.type).toBe("text");
    expect(real.getAttribute("type")).toBeNull();
    expect(real.autocomplete).toBe("off");
  } finally {
    Object.defineProperty(win.Element.prototype, "setAttribute", d);
  }
});

test("quoted MIME parameters use HTTP quoted-string code points", () => {
  for (const name of ["café", "avc1.42E01E"])
    expect(v.isValidMimeType('video/mp4; codecs="' + name + '"')).toBe(true);
  expect(v.isValidMimeType('video/mp4; name="😀"')).toBe(false);
  const mixed = { denyAll: true, allowedProperties: [] } as const;
  // @ts-expect-error The two policy variants are mutually exclusive.
  fails("INVALID_POLICY", () => createStylePolicy(mixed));
});

test("CSS network syntax is checked outside quoted literals", () => {
  for (const safe of [
    'font-family: "Image (Sans)"',
    '.label::after { content: "@important"; }',
    'content: "/*"',
    "@important",
  ]) {
    expect(v.scanCSSNetworkRisk(safe)).toBe(false);
  }
  for (const blocked of [
    '@import "https://example.test/x.css"',
    String.raw`@imp\6frt "x"`,
    String.raw`u\72l(x)`,
    "u/**/rl(x)",
    "image(x)",
    "src(x)",
    "image-set(x)",
    "/*",
  ]) {
    expect(v.scanCSSNetworkRisk(blocked)).toBe(true);
  }
});

test("undefined policy values act like omitted properties", () => {
  const baseURL = "https://a.test/";
  expect(createURLPolicy({ baseURL, sinks: { "image.src": undefined } }).decide("image.src", "/").allowed).toBe(false);
  expect(createStylePolicy({ denyAll: true, allowedProperties: undefined }).allows("color")).toBe(false);
  expect(createStylePolicy({ denyAll: undefined, allowedProperties: ["color"] }).allows("color")).toBe(true);
  fails("INVALID_POLICY", () => createStylePolicy({ denyAll: undefined } as never));
  fails("INVALID_POLICY", () => createURLPolicy({ baseURL, sinks: { unknown: undefined } } as never));
});

test("URL-capable inline properties reject deferred substitutions", () => {
  const { domain, root } = fixture();
  const style = domain.mount(root()).createDiv().style;
  for (const property of ["cursor", "clip-path", "clipPath"]) {
    for (const value of ["var(--icon)", "env(shape)", String.raw`a\74tr(shape)`]) {
      expect(v.validStyle(property, value)).toBe(false);
      expect(style.set(property, value)).toBe(false);
    }
  }
  expect(v.validStyle("color", "var(--accent)")).toBe(true);
});

test("factory preflight recognizes mounted factories and matches text node errors", async () => {
  const { domain, root } = fixture();
  const mount = domain.mount(root());
  const argsByName = new Map<string, unknown>([
    ["createFormatting", "em"], ["createHeading", 1], ["createList", "ordered"],
  ]);
  for (const name of Object.keys(mount).filter(name => name.startsWith("create"))) {
    expect(v.validateFactory(name, argsByName.get(name))).toBeUndefined();
  }
  for (const name of ["createRawText", "createDvi", "constructor", "toString", "__proto__", 42, null]) {
    await expect(Promise.resolve().then(() => v.validateFactory(name as string))).rejects.toMatchObject({
      code: "INVALID_ARGUMENT", operation: "factory",
    });
  }
  for (const args of [[], [undefined], ["text"]] as const) {
    expect(v.validateFactory("createTextNode", ...args)).toBeUndefined();
    expect(mount.createTextNode(...args).getText()).toBe(args[0] ?? "");
  }
  for (const value of [42, null, {}]) {
    const record = error("INVALID_ARGUMENT", "createTextNode");
    await expect(Promise.resolve().then(() => v.validateFactory("createTextNode", value))).rejects.toEqual(record);
    await expect(Promise.resolve().then(() => mount.createTextNode(value as never))).rejects.toEqual(record);
  }
});

test("CSS function names respect identifier boundaries and escaped delimiters", () => {
  expect(v.scanCSSNetworkRisk(".a { --label: my-image(); }")).toBe(false);
  expect(v.scanCSSNetworkRisk(String.raw`.a { --label: image\a0 (Sans); }`)).toBe(false);
  for (const value of [String.raw`URL\(`, String.raw`url\28`, String.raw`\@import`, "éimage()"])
    expect(v.validStyle("fontFamily", value)).toBe(true);
  expect(v.validStyle("cursor", "my-var()")).toBe(true);
  expect(v.validStyle("cursor", String.raw`var\a0 (--x)`)).toBe(true);
  expect(v.validStyle("cursor", "var(--x)")).toBe(false);
  for (const css of [String.raw`\75\72\6c(`, String.raw`\2d webkit-image-set(`, String.raw`@\69mport`,
    "url/**/(", "prefix/**/image(", "prefix/**/url(x)", "<!--url(x)"]) {
    expect(v.scanCSSNetworkRisk(css)).toBe(true);
  }
});

test("table span bounds and scope follow the cell kind", () => {
  const { domain, root } = fixture();
  const doc = domain.mount(root());
  const td = doc.createTd(), th = doc.createTh();
  for (const cell of [td, th]) {
    const element = getRealNode(domain, cell) as Element;
    for (const n of [1, 1000]) {
      cell.setColspan(n);
      expect(element.getAttribute("colspan")).toBe(String(n));
    }
    for (const n of [0, 1001]) fails("INVALID_ARGUMENT", () => cell.setColspan(n));
    for (const n of [0, 65534]) {
      cell.setRowspan(n);
      expect(element.getAttribute("rowspan")).toBe(String(n));
    }
    for (const n of [-1, 65535]) fails("INVALID_ARGUMENT", () => cell.setRowspan(n));
  }
  th.setScope("row");
  expect((getRealNode(domain, th) as Element).getAttribute("scope")).toBe("row");
  // @ts-expect-error Only header cells expose scope.
  expect(td.setScope).toBeUndefined();
});

test("an element mount in a closed shadow tree inserts and removes styles in that tree", () => {
  const { domain, root, document } = fixture({ allowStylesheet: true });
  const shadow = root().attachShadow({ mode: "closed" });
  const section = shadow.appendChild(document.createElement("section"));
  const doc = domain.mount(section.appendChild(document.createElement("div")));
  const sheet = doc.createStyle();
  sheet.setCSS("p { color: red }");
  expect(shadow.querySelector("style")?.textContent).toBe(sheet.getCSS());
  expect(document.head.querySelector("style")).toBeNull();
  doc.dispose();
  expect(shadow.querySelector("style")).toBeNull();
});

test("inline style writes replace important declarations with ordinary declarations", () => {
  const { domain, root } = fixture();
  const div = domain.mount(root()).createDiv();
  const raw = getRealNode(domain, div) as HTMLElement;
  raw.style.setProperty("color", "red", "important");
  expect(div.style.set("color", "blue")).toBe(true);
  expect(raw.style.getPropertyValue("color")).toBe("blue");
  expect(raw.style.getPropertyPriority("color")).toBe("");
  expect(div.style.set("color", "red !important")).toBe(false);
  expect(raw.style.getPropertyValue("color")).toBe("blue");
  expect(raw.style.getPropertyPriority("color")).toBe("");
});

test("URL scopes grant exact paths and descendants on the configured origin", () => {
  const urls = createURLPolicy({ sinks: { "anchor.href": {
    allowedOrigins: ["https://whole.test"],
    allowedScopes: ["https://one.test/a", "https://one.test/x/", "https://two.test/"],
  } } });
  for (const url of ["https://one.test/a", "https://one.test/a/", "https://one.test/a/b",
    "https://one.test/x/", "https://one.test/x/y", "https://two.test/any", "https://whole.test/path"]) {
    expect(urls.decide("anchor.href", url)).toEqual({ allowed: true, url });
  }
  for (const url of ["/a", "//one.test/a", "https://one.test/ab", "https://one.test/x",
    "https://one.test/a/../outside", "https://one.test/a%2Fb", "https://other.test/a",
    "http://one.test/a", "https://one.test:444/a", "https://one.test/a?", "https://one.test/a#",
    "https://user@one.test/a", "blob:https://two.test/path"]) {
    expect(urls.decide("anchor.href", url).allowed).toBe(false);
  }
  const opts = { baseURL: "http://local.test/app/", sinks: { "image.src": {
    allowedProtocols: ["http:"], allowedScopes: ["http://local.test/app"], allowQuery: true, allowFragment: true,
  } } } as const;
  expect(createURLPolicy(opts).decide("image.src", "file?q#f")).toEqual({
    allowed: true, url: "http://local.test/app/file?q#f",
  });
});

test("URL policy compilation rejects invalid grants even alongside a valid origin", () => {
  const allowedOrigins = ["https://host.test"];
  for (const rule of [{}, { allowedOrigins: [], allowedScopes: [] }, { allowedOrigins: ["http://localhost:3000"] },
    ...["/relative", "http://host.test", "ftp://host.test", "https://user@host.test",
      "https://u:p@host.test", "https://host.test/path?", "https://host.test/path?q", "https://host.test/path#",
      "https://host.test/path#fragment"].map(scope => ({ allowedOrigins, allowedScopes: [scope] }))]) {
    fails("INVALID_POLICY", () => createURLPolicy({ sinks: { "anchor.href": rule } }));
  }
});

test("host policy replacement applies atomically to existing wrappers across mounts", () => {
  const { domain, root } = fixture();
  const first = domain.mount(root()), second = domain.mount(root());
  const a = first.createAnchor(), b = second.createAnchor();
  expect("setURLPolicy" in first).toBe(false);
  domain.setURLPolicy({ sinks: { "anchor.href": { allowedScopes: ["https://a.test/p"] } } });
  a.setHref("https://a.test/p");
  fails("URL_DENIED", () => a.setHref("/p"));
  fails("INVALID_POLICY", () => domain.setURLPolicy({ sinks: { "anchor.href": {} } }));
  b.setHref("https://a.test/p/child");
  domain.setURLPolicy({ baseURL: "https://b.test/", sinks: { "anchor.href": { allowedOrigins: ["https://b.test"] } } });
  for (const node of [a, b]) {
    fails("URL_DENIED", () => node.setHref("https://a.test/p"));
    node.setHref("next");
    expect((getRealNode(domain, node) as Element).getAttribute("href")).toBe("https://b.test/next");
  }
  domain.setURLPolicy();
  fails("URL_DENIED", () => a.setHref("https://b.test/"));
  const closingPolicy = new Proxy({ sinks: {} }, {
    ownKeys(target) { domain.dispose(); return Reflect.ownKeys(target); },
  });
  fails("DOCUMENT_DISPOSED", () => domain.setURLPolicy(closingPolicy));
  fails("DOCUMENT_DISPOSED", () => domain.setURLPolicy());
});

test.each(["native", "hidden"])("dialog open reflects presence with %s HTMLDialogElement", mode => {
  const win = new Window();
  const exposed = mode === "native";
  if (!exposed) Object.defineProperty(win, "HTMLDialogElement", { value: undefined });
  expect(typeof win.HTMLDialogElement).toBe(exposed ? "function" : "undefined");
  const document = win.document as unknown as Document;
  const domain = createSafeDomain(document);
  const dialog = domain.mount(document.body).createDialog();
  const raw = getRealNode(domain, dialog) as HTMLDialogElement;
  for (const open of [true, false]) {
    dialog.setOpen(open);
    expect(raw.hasAttribute("open")).toBe(open);
    if (exposed) expect(raw.open).toBe(open);
  }
  fails("INVALID_ARGUMENT", () => dialog.setOpen("false" as never));
});

test("track factories and URL grants are unavailable", () => {
  const { domain, root } = fixture();
  // @ts-expect-error Track is absent from both the type and the runtime facade.
  expect(domain.mount(root()).createTrack).toBeUndefined();
  expect(v.VOID_TAGS).not.toContain("track");
  fails("INVALID_ARGUMENT", () => v.validateFactory("createTrack"));
  fails("INVALID_POLICY", () => createURLPolicy({
    // @ts-expect-error A removed sink must also be rejected in JavaScript.
    sinks: { "track.src": { allowedOrigins: ["https://example.test"] } },
  }));
});

test("query and fragment permissions distinguish empty markers and fragment content", () => {
  const baseURL = "https://a.test/p";
  for (const allowQuery of [true, false]) {
    for (const allowFragment of [true, false]) {
      const urls = createURLPolicy({ baseURL, sinks: { "image.src": {
        allowedScopes: [baseURL], allowQuery, allowFragment,
      } } });
      for (const suffix of ["?", "?x"]) expect(urls.decide("image.src", suffix).allowed).toBe(allowQuery);
      for (const suffix of ["#", "#?", "#a?b"]) expect(urls.decide("image.src", suffix).allowed).toBe(allowFragment);
      expect(urls.decide("image.src", "?#").allowed).toBe(allowQuery && allowFragment);
    }
  }
});

test("whole-origin grants override path scopes while denials stay fresh and frozen", () => {
  const urls = createURLPolicy({ sinks: { "anchor.href": {
    allowedOrigins: ["https://a.test"], allowedScopes: ["https://a.test/path", "https://b.test/path/"],
  } } });
  expect(urls.decide("anchor.href", "https://a.test/else").allowed).toBe(true);
  const deny = () => urls.decide("anchor.href", "https://b.test/path");
  const result = deny();
  expect(result).toMatchObject({ allowed: false, error: { code: "URL_DENIED", operation: "anchor.href" } });
  expect(Object.isFrozen(result)).toBe(true);
  expect(result).not.toBe(deny());
});

test("style policy and inline operations share canonical validation", () => {
  const stylePolicy = { allowedProperties: ["fontFamily"] };
  const compiled = createStylePolicy(stylePolicy);
  const { domain, root } = fixture({ stylePolicy });
  const style = domain.mount(root()).createDiv().style;
  expect(style.set("font-family", "serif")).toBe(true);
  for (const key of [null, {}, false, new String("fontFamily"), "FontFamily", "font_family", "fontFamily "]) {
    expect(v.canonicalizeStyleProperty(key)).toBeUndefined();
    expect(v.validStyle(key, "serif")).toBe(false);
    expect(compiled.allows(key)).toBe(false);
    expect(style.get(key as string)).toBeUndefined();
    expect(style.set(key as string, "sans-serif")).toBe(false);
    expect(style.remove(key as string)).toBe(false);
  }
  expect(style.set("color", "red")).toBe(false);
  expect(style.get("fontFamily")).toBe("serif");
  expect(style.remove("fontFamily")).toBe(true);
  expect(style.get("font-family")).toBe("");
});
