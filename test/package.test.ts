import { expect, test } from "bun:test";
import { Window } from "happy-dom";
import ts from "typescript";
import { readdirSync, readFileSync } from "node:fs";
import { basename } from "node:path";

test("packed entry points expose distinct capabilities and share domain identity", async () => {
  const name = "ark-of-atrahasis";
  const api = await import(name),
    host = await import(name + "/host");
  expect(Object.keys(api).sort()).toEqual([
    "createSafeDocument",
    "createSafeDomain",
    "createStylePolicy",
    "createURLPolicy",
    "isSafeDOMError",
  ]);
  expect(Object.keys(host)).toEqual(["getRealNode"]);
  const validators = await import(name + "/validators");
  expect(Object.keys(validators).sort()).toEqual([
    "ALLOWED_BUTTON_TYPES",
    "ALLOWED_INPUT_TYPES",
    "FACTORY_TAGS",
    "FORMATTING_TAGS",
    "FORM_CONTROL_TAGS",
    "LIST_TYPES",
    "PUBLIC_EVENT_CATALOG",
    "SAFE_STYLE_PROPERTIES",
    "VOID_TAGS",
    "canonicalizeStyleProperty",
    "isAttrKeySafe",
    "isButtonTypeAllowed",
    "isInputTypeAllowed",
    "isValidMimeType",
    "requireBoolean",
    "requireFiniteNumber",
    "requireIntegerInRange",
    "requireString",
    "scanCSSNetworkRisk",
    "validStyle",
    "validateFactory",
  ]);
  expect(typeof globalThis.document).toBe("undefined");
  const policies = await import(name + "/policies");
  expect(Object.keys(policies).sort()).toEqual(["createStylePolicy", "createURLPolicy"]);
  expect(policies.createStylePolicy).toBe(api.createStylePolicy);
  expect(policies.createURLPolicy).toBe(api.createURLPolicy);
  expect(Object.isFrozen(validators.VOID_TAGS)).toBe(true);
  expect(Object.isFrozen(validators.FORM_CONTROL_TAGS)).toBe(true);
  expect(validators.VOID_TAGS).toContain("img");
  expect(validators.FORM_CONTROL_TAGS).toContain("textarea");
  expect(validators.isButtonTypeAllowed("submit")).toBe(false);
  const doc = new Window().document,
    a = api.createSafeDomain(doc),
    b = api.createSafeDomain(doc);
  const wrap = a.mount(doc.body).createDiv();
  expect(host.getRealNode(a, wrap).ownerDocument).toBe(doc);
  expect(host.getRealNode(b, wrap)).toBeUndefined();
});
test("real SES lockdown and Compartment exercise guest capabilities", () => {
  const run = Bun.spawnSync([process.execPath, "test/ses-fixture.ts"]);
  expect(run.exitCode, run.stderr.toString()).toBe(0);
});
test("source dependency graph is acyclic, including type imports and re-exports", () => {
  const files = readdirSync("src").filter((f) => f.endsWith(".ts")),
    done = new Set<string>();
  function visit(file: string, path: string[]) {
    if (path.includes(file)) throw new Error([...path, file].join(" -> "));
    if (done.has(file)) return;
    const info = ts.preProcessFile(readFileSync("src/" + file, "utf8"), true, true);
    for (const { fileName } of info.importedFiles)
      if (fileName.startsWith(".")) visit(basename(fileName), [...path, file]);
    done.add(file);
  }
  files.forEach((f) => visit(f, []));
  expect(done.size).toBe(files.length);
});

test("built JavaScript contains no private field syntax or class field helpers", () => {
  const bundles = readdirSync("dist").filter(file => file.endsWith(".js"));
  expect(bundles.length).toBeGreaterThan(0);
  function check(node: ts.Node) {
    if (ts.isPrivateIdentifier(node) || (ts.isIdentifier(node) && node.text === "__publicField"))
      throw Error(`Unexpected ${node.text} in ${node.getSourceFile().fileName}`);
    ts.forEachChild(node, check);
  }
  for (const file of bundles)
    check(ts.createSourceFile(file, readFileSync("dist/" + file, "utf8"), ts.ScriptTarget.Latest, true));
});

test("host bundle depends only on the shared registry", () => {
  const seen = new Set<string>();
  function visit(file: string) {
    if (seen.has(file)) return;
    seen.add(file);
    const source = readFileSync("dist/" + file, "utf8");
    expect(source).not.toMatch(/\bOwner\b|SAFE_STYLE_PROPERTIES|__publicField/);
    for (const { fileName } of ts.preProcessFile(source, true, true).importedFiles)
      visit(basename(fileName));
  }
  visit("host.js");
});
