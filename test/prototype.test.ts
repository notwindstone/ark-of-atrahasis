import { expect, spyOn, test } from "bun:test";
import { createSafeDomain } from "../src/index.ts";
import { owners } from "../src/registry.ts";
import { FACTORY_TAGS } from "../src/validators.ts";
import { fixture, fails } from "./helpers.ts";

function checkPrototype(a: object, b: object, own: string[] = []) {
  const prototype = Object.getPrototypeOf(a);
  expect(Object.getPrototypeOf(b)).toBe(prototype);
  expect(Object.isFrozen(prototype)).toBe(true);
  expect(Object.isFrozen(a)).toBe(true);
  expect(Reflect.ownKeys(a)).toEqual(own);
  for (const method of Object.values(prototype)) {
    expect(typeof method).toBe("function");
    expect(Object.isFrozen(method)).toBe(true);
    expect(Object.hasOwn(method as object, "prototype")).toBe(false);
  }
}

test("text methods require a text receiver from the same domain", () => {
  const { domain, document, root } = fixture();
  const doc = domain.mount(root()), text = doc.createTextNode("a");
  const other = domain.mount(root()).createTextNode("b");
  const foreign = createSafeDomain(document).mount(root()).createTextNode("c");
  checkPrototype(text, other);
  const { setText } = text;
  expect(() => setText("x")).toThrow(TypeError);
  for (const invalid of [undefined, null, 1, {}, doc.createDiv(), foreign])
    expect(() => setText.call(invalid, "x")).toThrow(TypeError);
  setText.call(other, "d");
  expect([text.getText(), other.getText(), foreign.getText()]).toEqual(["a", "d", "c"]);
});

test("every element shape shares frozen methods across mounts and has only its style as own data", () => {
  const { domain, root } = fixture();
  const a = domain.mount(root()), b = domain.mount(root());
  for (const name of Object.keys(FACTORY_TAGS) as (keyof typeof FACTORY_TAGS)[]) {
    const first = a[name](), second = b[name]();
    checkPrototype(first, second, ["style"]);
    checkPrototype(first.style, second.style);
    expect(first.style).toBe(first.style);
    expect(first.style).not.toBe(second.style);
  }
  checkPrototype(a.createDiv(), b.createSpan(), ["style"]);
  checkPrototype(a.createHeading(1), b.createFormatting("em"), ["style"]);
  checkPrototype(a.createBr(), b.createHr(), ["style"]);
  checkPrototype(a.createList("ordered"), b.createList("unordered"), ["style"]);
  checkPrototype(a.createList("description"), b.createList("description"), ["style"]);
});

test("node and style brands reject invalid receivers before any placement check", () => {
  const { domain, document, root } = fixture();
  const foreign = createSafeDomain(document);
  const a = domain.mount(root()), b = foreign.mount(root());
  const input = a.createInput(), other = a.createInput(), div = a.createDiv(), text = a.createTextNode();
  const select = a.createSelect(), external = b.createInput();
  const reads = [domain, foreign].map(d => spyOn(owners.get(d)!.platform, "ownerDocument"));
  for (const [wrapper, invalid] of [
    [input, [external, div, text, select, input.style]],
    [div, [input, text, div.style]],
    [input.style, [input, external.style, text]],
    [text, [div, input, div.style]],
  ] as const) {
    const prototype = Object.getPrototypeOf(wrapper);
    for (const method of Object.values<Function>(prototype)) {
      for (const receiver of [undefined, null, 0, "x", {}, prototype, Object.create(prototype), ...invalid]) {
        expect(() => Reflect.apply(method, receiver, [])).toThrow(TypeError);
      }
    }
  }
  for (const read of reads) expect(read).not.toHaveBeenCalled();
  input.setValue.call(other, "typed");
  expect([input.getValue(), other.getValue(), external.getValue()]).toEqual(["", "typed", ""]);
  expect(input.style.set.call(div.style, "color", "red")).toBe(true);
  expect(div.style.get("color")).toBe("red");
  other.dispose();
  fails("NODE_DISPOSED", () => input.setValue.call(other, "revoked"));
  fails("NODE_DISPOSED", () => input.style.get.call(other.style, "color"));
});

test("spread and detached methods remain usable on domains, mounts and sheets", () => {
  const { domain, root } = fixture({ allowStylesheet: true });
  const { mount } = { ...domain };
  const { createDiv, appendChild, createStyle } = { ...mount(root()) };
  appendChild(createDiv());
  const { setCSS, getCSS, dispose } = { ...createStyle() };
  setCSS("div { color: red }");
  expect(getCSS()).toBe("div { color: red }");
  dispose();
});
