import { owners } from "../src/registry.ts";
import { expect, spyOn, test } from "bun:test";
import { fixture, fails } from "./helpers.ts";
import { getRealNode } from "../src/host.ts";
import { createSafeDomain } from "../src/index.ts";
import type { SafeEvent } from "../src/index.ts";

test("pointer movement projects three IDs without probing any control", () => {
  const { win, root, document } = fixture(),
    restorers: (() => void)[] = [];
  let reads = 0;
  try {
    for (const [proto, key] of [
      [win.HTMLInputElement.prototype, "value"],
      [win.HTMLInputElement.prototype, "checked"],
      [win.HTMLTextAreaElement.prototype, "value"],
      [win.HTMLSelectElement.prototype, "value"],
      [win.HTMLOptionElement.prototype, "value"],
      [win.HTMLButtonElement.prototype, "value"],
      [win.HTMLOutputElement.prototype, "value"],
    ] as const) {
      let holder: object = proto;
      while (!Object.hasOwn(holder, key)) holder = Object.getPrototypeOf(holder);
      const d = Object.getOwnPropertyDescriptor(holder, key)!;
      Object.defineProperty(holder, key, {
        ...d,
        get() {
          reads++;
          return d.get!.call(this);
        },
      });
      restorers.push(() => Object.defineProperty(holder, key, d));
    }
    const domain = createSafeDomain(document),
      doc = domain.mount(root());
    const div = doc.createDiv(),
      span = doc.createSpan();
    div.setId("div");
    span.setId("span");
    doc.appendChild(div);
    div.appendChild(span);
    let snapshot: unknown;
    div.onMouseMove((e) => {
      snapshot = e;
    });
    const raw = getRealNode(domain, span)!;
    raw.dispatchEvent(
      new win.MouseEvent("mousemove", {
        bubbles: true,
        relatedTarget: getRealNode(domain, div) as never,
      }) as unknown as Event,
    );
    expect(snapshot).toMatchObject({
      target: { id: "span" },
      currentTarget: { id: "div" },
      relatedTarget: { id: "div" },
    });
    expect(reads).toBe(0);
  } finally {
    restorers.reverse().forEach((restore) => restore());
  }
});

test("control snapshots use the matching getter and cancellation expires", () => {
  const { win, domain, root } = fixture(),
    doc = domain.mount(root());
  const input = doc.createInput();
  input.setValue("typed");
  input.setChecked(true);
  const option = doc.createOption();
  option.setText("derived");
  const output = doc.createOutput();
  output.setValue("computed");
  for (const [control, value] of [
    [input, "typed"],
    [option, "derived"],
    [output, "computed"],
  ] as const) {
    doc.appendChild(control);
    let snapshot: SafeEvent | undefined;
    const off = control.addEventListener(
      "change",
      (e) => {
        snapshot = e;
      },
      { preventDefault: true },
    );
    const native = new win.Event("change", { cancelable: true });
    getRealNode(domain, control)!.dispatchEvent(native as unknown as Event);
    expect(snapshot?.target.value).toBe(value);
    expect(snapshot?.target.checked).toBe(control === input ? true : undefined);
    expect(snapshot?.ctrlKey).toBe(false);
    expect(snapshot?.defaultPrevented).toBe(true);
    expect(snapshot?.preventDefault()).toBe(false);
    expect(Object.isFrozen(snapshot?.target)).toBe(true);
    off();
  }
  fails("UNSUPPORTED_EVENT", () => input.addEventListener("submit" as never, () => {}));
});
test("foreign ancestry redacts bubbling target, relatedTarget and every touch target", () => {
  const { win, domain, root, document } = fixture(),
    doc = domain.mount(root());
  const outer = doc.createDiv();
  doc.appendChild(outer);
  const host = document.createElement("div");
  getRealNode(domain, outer)!.appendChild(host);
  let calls = 0;
  const foreign = () => {
    const input = doc.createInput();
    input.onMouseMove(() => {
      calls++;
    });
    input.setId("hidden");
    input.setValue("private");
    const raw = getRealNode(domain, input)!;
    host.appendChild(raw);
    return raw;
  };
  const raw = foreign(),
    related = foreign(),
    touchTarget = foreign();
  let mouse: unknown, touches: unknown;
  outer.onMouseMove((e) => {
    mouse = e;
  });
  raw.dispatchEvent(
    new win.MouseEvent("mousemove", {
      bubbles: true,
      relatedTarget: related as never,
    }) as unknown as Event,
  );
  expect(calls).toBe(0);
  expect((mouse as any).target).toEqual({ id: "" });
  expect((mouse as any).relatedTarget).toEqual({ id: "" });
  outer.onTouchMove((e) => {
    touches = e.touches;
  });
  const points = Array.from(
    { length: 257 },
    (_, identifier) => new win.Touch({ identifier, target: touchTarget as never }),
  );
  getRealNode(domain, outer)!.dispatchEvent(
    new win.TouchEvent("touchmove", { touches: points }) as unknown as Event,
  );
  expect(touches).toHaveLength(257);
  expect((touches as any[])[256]).toMatchObject({
    identifier: 256,
    target: { id: "" },
  });
  expect(touchTarget.parentNode).toBe(host);
});
test("each iframe domain captures the prototype as it exists at construction", () => {
  const { win } = fixture();
  const iframe = win.document.createElement("iframe");
  iframe.srcdoc = "<body></body>";
  win.document.body.appendChild(iframe);
  const doc = iframe.contentDocument! as unknown as Document;
  const view = doc.defaultView!;
  const proto = view.HTMLInputElement.prototype;
  const orig = Object.getOwnPropertyDescriptor(proto, "value");
  function capture(value: string) {
    Object.defineProperty(proto, "value", {
      configurable: true,
      get: () => value,
    });
    const domain = createSafeDomain(doc),
      mount = domain.mount(doc.body.appendChild(doc.createElement("div")));
    const input = mount.createInput(),
      raw = getRealNode(domain, input)!;
    Object.defineProperty(raw, "value", {
      get() {
        throw Error("own getter");
      },
    });
    return input;
  }
  try {
    const a = capture("A"),
      b = capture("B");
    expect(a.getValue()).toBe("A");
    expect(b.getValue()).toBe("B");
  } finally {
    if (orig) Object.defineProperty(proto, "value", orig);
    else Reflect.deleteProperty(proto, "value");
  }
});

test("foreign input snapshots contain neutral keyboard and text fields", () => {
  const { document, domain, root, win } = fixture();
  const mount = domain.mount(root()),
    ancestor = mount.createDiv();
  mount.appendChild(ancestor);
  const leaf = getRealNode(domain, ancestor)!.appendChild(document.createElement("span"));
  let keyboard, input;
  ancestor.onKeyDown((e) => {
    keyboard = e;
  });
  ancestor.onInput((e) => {
    input = e;
  });
  leaf.dispatchEvent(
    new win.KeyboardEvent("keydown", {
      bubbles: true,
      key: "x",
      code: "KeyX",
    }) as unknown as Event,
  );
  leaf.dispatchEvent(
    new win.InputEvent("input", {
      bubbles: true,
      data: "x",
      inputType: "insertText",
    }) as unknown as Event,
  );
  expect(keyboard).toMatchObject({ key: "", code: "", target: { id: "" } });
  expect(input).toMatchObject({
    data: null,
    inputType: "",
    target: { id: "" },
  });
});

test("unreadable control value leaves the rest of a frozen event available", () => {
  const { document, root, win } = fixture();
  const proto = win.HTMLOutputElement.prototype;
  const desc = Object.getOwnPropertyDescriptor(proto, "value")!;
  Object.defineProperty(proto, "value", {
    ...desc,
    get() {
      throw Error();
    },
  });
  try {
    const domain = createSafeDomain(document),
      control = domain.mount(root()).createOutput();
    control.setId("answer");
    let event: SafeEvent | undefined;
    control.onChange((e) => {
      event = e;
    });
    getRealNode(domain, control)!.dispatchEvent(new win.Event("change") as unknown as Event);
    expect(event?.target).toEqual({ id: "answer" });
    expect(Object.isFrozen(event)).toBe(true);
  } finally {
    Object.defineProperty(proto, "value", desc);
  }
});

test.each([
  { count: 100, explicit: true },
  { count: 10, explicit: false },
  { count: 100, explicit: false },
])("select mousemove with $count options and explicit=$explicit reads one selection", ({ count, explicit }) => {
  const { domain, root, win } = fixture();
  const doc = domain.mount(root()), select = doc.createSelect();
  doc.appendChild(select);
  for (let i = 0; i < count; i++) {
    const option = doc.createOption();
    option.setText(`label ${i}`);
    if (explicit) option.setValue(`value ${i}`);
    select.appendChild(option);
  }
  const raw = getRealNode(domain, select) as HTMLSelectElement;
  raw.selectedIndex = count - 1;
  const selected = raw.options.item(count - 1)!;
  const p = owners.get(domain)!.platform;
  const first = spyOn(p, "firstChild"), next = spyOn(p, "nextSibling");
  const index = spyOn(p, "selectedIndex"), values = spyOn(p, "readValue");
  const requiredValue = spyOn(p, "value");
  let target: unknown;
  select.onMouseMove(event => { target = event.target; });
  raw.dispatchEvent(new win.MouseEvent("mousemove") as unknown as Event);
  expect(target).toEqual({ id: "", value: `${explicit ? "value" : "label"} ${count - 1}` });
  expect(values.mock.calls.map(([kind]) => kind)).toEqual(explicit ? [] : ["option"]);
  expect(requiredValue).not.toHaveBeenCalled();
  expect(index).toHaveBeenCalledTimes(1);
  const descendantsRead = [...first.mock.calls, ...next.mock.calls].map(([receiver]) => receiver);
  expect(descendantsRead.length).toBe(explicit ? 0 : 3);
  for (const receiver of descendantsRead) expect(selected.contains(receiver)).toBe(true);
});

test("multiple select change snapshots use the first selected option", () => {
  const { domain, root, win } = fixture();
  const doc = domain.mount(root()), select = doc.createSelect();
  select.setMultiple(true);
  doc.appendChild(select);
  const first = doc.createOption(), second = doc.createOption();
  first.setValue("first");
  second.setValue("chosen");
  select.appendChild(first);
  select.appendChild(second);
  let event: SafeEvent | undefined;
  select.onChange(e => { event = e; });
  function check(expected: string) {
    getRealNode(domain, select)!.dispatchEvent(new win.Event("change") as unknown as Event);
    expect(select.getValue()).toBe(expected);
    expect(event?.target.value).toBe(select.getValue());
  }
  second.setSelected(true);
  check("chosen");
  first.setSelected(true);
  check("first");
  first.setSelected(false);
  second.setSelected(false);
  check("");
  select.setValue("chosen");
  check("chosen");
  second.setSelected(false);
  check("");
});

test.each(["", "   ", "secret"])("implicit option values require owned text (%j)", text => {
  const { domain, root, win, document } = fixture();
  const doc = domain.mount(root()), select = doc.createSelect(), option = doc.createOption();
  select.appendChild(option);
  doc.appendChild(select);
  const rawOption = getRealNode(domain, option) as HTMLOptionElement;
  rawOption.appendChild(document.createTextNode(text));
  const raw = getRealNode(domain, select)!;
  let target: unknown;
  select.onChange(event => { target = event.target; });
  raw.dispatchEvent(new win.Event("change") as unknown as Event);
  expect(target).toEqual({ id: "" });
  rawOption.value = "";
  raw.dispatchEvent(new win.Event("change") as unknown as Event);
  expect(target).toEqual({ id: "", value: "" });
});

test("select snapshots check only the option supplying the value", () => {
  const { domain, root, document, win } = fixture();
  const doc = domain.mount(root()), select = doc.createSelect(), owned = doc.createOption();
  doc.appendChild(select);
  owned.setText("owned label");
  select.appendChild(owned);
  const raw = getRealNode(domain, select) as HTMLSelectElement;
  raw.appendChild(document.createElement("option"));
  let target: unknown;
  select.onChange(event => { target = event.target; });
  function project(index: number) {
    raw.selectedIndex = index;
    raw.dispatchEvent(new win.Event("change") as unknown as Event);
    return target;
  }
  expect(project(0)).toEqual({ id: "", value: "owned label" });
  expect(project(1)).toEqual({ id: "" });
  expect(project(-1)).toEqual({ id: "", value: "" });
  const rawOption = getRealNode(domain, owned) as HTMLOptionElement;
  rawOption.appendChild(document.createTextNode("label"));
  expect(project(0)).toEqual({ id: "" });

  rawOption.value = "explicit";
  raw.appendChild(document.createElement("optgroup")).appendChild(rawOption);
  expect(raw.options.item(1)).toBe(rawOption);
  expect(project(1)).toEqual({ id: "" });
});

test.each(["domain", "button", "bubbling target"] as const)("snapshot hardener can dispose the %s before click delivery", mode => {
  let dispose = () => {};
  const { domain, win, root } = fixture({
    harden(value) {
      if (value && typeof value === "object") {
        if ("nested" in value) Object.freeze(value.nested);
        if ("type" in value && value.type === "click") dispose();
      }
      return Object.freeze(value);
    },
  });
  const doc = domain.mount(root()), button = doc.createButton(), parent = doc.createDiv();
  doc.appendChild(parent);
  parent.appendChild(button);
  dispose = mode === "domain" ? domain.dispose : () => button.dispose();
  let calls = 0;
  const listener = mode === "bubbling target" ? parent : button;
  listener.onClick(() => calls++);
  getRealNode(domain, button)!.dispatchEvent(new win.MouseEvent("click", { bubbles: true }) as unknown as Event);
  expect(calls).toBe(0);
});

test("unsubscribing during snapshot hardening cancels this click and subsequent clicks", () => {
  let unsubscribe = () => {};
  let snapshots = 0;
  const { domain, root, win } = fixture({
    harden(value) {
      if (value && typeof value === "object") {
        if ("nested" in value) Object.freeze(value.nested);
        if ("type" in value && value.type === "click") {
          snapshots++;
          unsubscribe();
        }
      }
      return Object.freeze(value);
    },
  });
  const button = domain.mount(root()).createButton();
  let calls = 0;
  unsubscribe = button.onClick(() => calls++);
  const raw = getRealNode(domain, button)!;
  for (let i = 0; i < 2; i++) raw.dispatchEvent(new win.Event("click") as unknown as Event);
  expect(snapshots).toBe(1);
  expect(calls).toBe(0);
});

test("a target placement getter failure leaves the bubbling event available", () => {
  const { domain, root, win } = fixture();
  const doc = domain.mount(root()), outer = doc.createDiv(), target = doc.createButton();
  outer.appendChild(target);
  doc.appendChild(outer);
  const raw = getRealNode(domain, target)!;
  const p = owners.get(domain)!.platform, { parentNode } = p;
  let failed = false;
  p.parentNode = receiver => {
    if (receiver === raw) {
      failed = true;
      throw Error();
    }
    return parentNode(receiver);
  };
  let delivered: SafeEvent | undefined;
  outer.onClick(e => { delivered = e; });
  raw.dispatchEvent(new win.MouseEvent("click", { bubbles: true }) as unknown as Event);
  expect(failed).toBe(true);
  expect(delivered?.target).toEqual({ id: "" });
  expect(Object.isFrozen(delivered)).toBe(true);
});

test("touch snapshots support indexed and item-based lists when the realm hides TouchList", () => {
  const { win, document, root } = fixture();
  Reflect.deleteProperty(win, "TouchList");
  expect(Reflect.get(win, "TouchList")).toBeUndefined();
  const domain = createSafeDomain(document), mount = domain.mount(root()), div = mount.createDiv();
  div.setId("pad");
  const raw = getRealNode(domain, div)!;
  const point = new win.Touch({ identifier: 17, target: raw as never });
  const indexed = Object.assign(Object.create({ get length() { return 1; } }), { 0: point });
  const byItem = { length: 1, item(i: number) { return i === 0 ? point : null; } };
  let snapshot: unknown;
  div.onTouchStart(event => { snapshot = event; });
  raw.dispatchEvent(new win.TouchEvent("touchstart", {
    touches: indexed,
    changedTouches: byItem as never,
  }) as unknown as Event);
  const expected = [{ identifier: 17, target: { id: "pad" } }];
  expect(snapshot).toMatchObject({ touches: expected, changedTouches: expected, targetTouches: [] });
});

test("scalar projection uses own data only for missing getters", () => {
  const { win, document, root } = fixture();
  const raw = new win.Event("input");
  let getterCalled = false;
  Object.defineProperties(raw, {
    inputType: { value: "insertText" },
    data: { value: "ignored" },
    isComposing: { get() { getterCalled = true; throw Error("own accessor"); } },
  });
  const proto = win.InputEvent.prototype;
  const previous = Object.getOwnPropertyDescriptor(proto, "data");
  Object.defineProperty(proto, "data", { configurable: true, get() { throw Error("unavailable"); } });
  let domain;
  try {
    domain = createSafeDomain(document);
  } finally {
    if (previous) Object.defineProperty(proto, "data", previous);
    else Reflect.deleteProperty(proto, "data");
  }
  const input = domain.mount(root()).createInput();
  let snapshot: unknown;
  input.onInput(event => { snapshot = event; });
  getRealNode(domain, input)!.dispatchEvent(raw as unknown as Event);
  expect(getterCalled).toBe(false);
  expect(snapshot).toMatchObject({ inputType: "insertText", data: null, isComposing: false });
});

test("pointer projection includes inherited mouse fields and modifiers", () => {
  const { win, domain, root } = fixture();
  const pad = domain.mount(root()).createDiv();
  let snapshot: unknown;
  pad.onPointerMove(event => { snapshot = event; });
  const fields = { pointerId: 7, pointerType: "pen", clientX: 123, ctrlKey: true };
  getRealNode(domain, pad)!.dispatchEvent(new win.PointerEvent("pointermove", fields) as unknown as Event);
  expect(snapshot).toMatchObject({ ...fields, kind: "pointer", altKey: false });
});

test("event actions are inactive during hardening and after each nested delivery", () => {
  const before: boolean[] = [], during: boolean[] = [];
  const { domain, root, win } = fixture({
    harden(value) {
      if (value && typeof value === "object") {
        if ("nested" in value) Object.freeze(value.nested);
        if ("kind" in value) {
          const e = value as unknown as SafeEvent;
          before.push(e.preventDefault(), e.stopPropagation(), e.stopImmediatePropagation());
        }
      }
      return Object.freeze(value);
    },
  });
  const pad = domain.mount(root()).createDiv(), raw = getRealNode(domain, pad)!;
  const first = new win.Event("click", { cancelable: true });
  const second = new win.Event("click", { cancelable: true });
  let outer!: SafeEvent, inner!: SafeEvent;
  pad.onClick(event => {
    if (!outer) {
      outer = event;
      raw.dispatchEvent(second as unknown as Event);
      during.push(inner.preventDefault(), outer.stopPropagation());
    } else {
      inner = event;
      during.push(outer.preventDefault(), event.stopImmediatePropagation());
    }
  });
  raw.dispatchEvent(first as unknown as Event);
  expect(before).toEqual(Array(6).fill(false));
  expect(during).toEqual([true, true, false, true]);
  expect(first.defaultPrevented).toBe(true);
  expect(second.defaultPrevented).toBe(false);
  expect(Object.getPrototypeOf(outer)).toBe(Object.getPrototypeOf(inner));
  for (const e of [outer, inner]) {
    expect(Object.isFrozen(Object.getPrototypeOf(e))).toBe(true);
    expect(Object.hasOwn(e, "type")).toBe(true);
    expect(Object.values(e).some(v => typeof v === "function")).toBe(false);
    expect([e.preventDefault(), e.stopPropagation(), e.stopImmediatePropagation()]).toEqual([false, false, false]);
  }
});

test("event actions require a genuine snapshot of the same kind and domain", () => {
  const { domain, document, root, win } = fixture();
  const foreign = createSafeDomain(document);
  const a = domain.mount(root()).createDiv(), b = foreign.mount(root()).createDiv();
  let mouse!: SafeEvent, pointer!: SafeEvent, other!: SafeEvent;
  a.onClick(e => { mouse = e; });
  a.onPointerMove(e => { pointer = e; });
  b.onClick(e => { other = e; });
  const raw = getRealNode(domain, a)!;
  raw.dispatchEvent(new win.Event("click") as unknown as Event);
  raw.dispatchEvent(new win.PointerEvent("pointermove") as unknown as Event);
  getRealNode(foreign, b)!.dispatchEvent(new win.Event("click") as unknown as Event);
  for (const action of [mouse.preventDefault, mouse.stopPropagation, mouse.stopImmediatePropagation]) {
    expect(Object.isFrozen(action)).toBe(true);
    expect(() => action()).toThrow(TypeError);
    for (const receiver of [null, 1, {}, Object.create(mouse), a, pointer, other])
      expect(() => action.call(receiver)).toThrow(TypeError);
  }
});

test("throwing listeners also expire event actions", () => {
  const { domain, root, win } = fixture();
  win.happyDOM.settings.disableErrorCapturing = true;
  const pad = domain.mount(root()).createDiv();
  let snapshot!: SafeEvent;
  pad.onClick(event => {
    snapshot = event;
    throw Error("listener failed");
  });
  const raw = getRealNode(domain, pad)!;
  const native = new win.Event("click", { cancelable: true });
  expect(() => raw.dispatchEvent(native as unknown as Event)).toThrow("listener failed");
  expect(snapshot.preventDefault()).toBe(false);
  expect(native.defaultPrevented).toBe(false);
});
