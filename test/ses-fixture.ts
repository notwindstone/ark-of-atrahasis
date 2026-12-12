import "ses";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { createSafeDocument } from "../src/index.ts";

const win = new Window();
const document = win.document as unknown as Document;
lockdown();
const doc = createSafeDocument(document.body);
const compartment = new Compartment({ doc });
const readEvent = compartment.evaluate(`(() => {
  function check(wrapper) {
    const proto = Object.getPrototypeOf(wrapper);
    if (!Object.isFrozen(wrapper) || !Object.isFrozen(proto) || harden(wrapper) !== wrapper)
      throw Error("unhardened wrapper");
    for (const method of Object.values(proto)) {
      if (!Object.isFrozen(method) || Object.getOwnPropertyNames(method).includes("prototype") ||
          Object.getPrototypeOf(method) !== Function.prototype)
        throw Error("unexpected method shape");
    }
  }
  const gui = { ...doc };
  const div = gui.createDiv(), input = gui.createInput(), select = gui.createSelect();
  const text = gui.createTextNode("label");
  for (const wrapper of [div, input, select, text, div.style]) check(wrapper);
  if (!Object.isFrozen(doc) || gui.appendChild(div) !== undefined || "ownerDocument" in div)
    throw Error("invalid mount");
  div.appendChild(text);
  div.appendChild(input);
  div.appendChild(select);
  input.setValue("typed");
  if (input.getValue() !== "typed" || text.getText() !== "label" || div.style !== div.style)
    throw Error("invalid node state");
  let snapshot;
  div.onClick(event => {
    check(event);
    if (Object.isFrozen(event.target) && event.preventDefault()) snapshot = event;
  });
  try { div.setId({toString(){throw 'coercion'}}); } catch (e) {
    if (Object.isFrozen(e) && e.code === "INVALID_ARGUMENT" &&
        Object.getPrototypeOf(e) === Object.prototype && Reflect.ownKeys(e).length === 3 &&
        Object.values(e).every(v => typeof v === "string")) return () => snapshot;
  }
  throw Error("invalid error record");
})()`);
const native = new win.Event("click", { cancelable: true });
document.body.firstChild!.dispatchEvent(native as unknown as Event);
assert.equal(native.defaultPrevented, true);
assert.equal(readEvent().preventDefault(), false);
