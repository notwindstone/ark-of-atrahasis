import { deepFreeze, type NodeEntry, type Owner } from "./owner.ts";
import { modifiers, mouseNumbers, pointerNumbers, touchNumbers, type Platform } from "./platform.ts";
import { PUBLIC_EVENT_CATALOG } from "./validators.ts";
import { error } from "./errors.ts";
import type { DeclarativeListenerOptions, EventHandler, SafeEvent } from "./types.ts";

const catalog = new Map<string, (typeof PUBLIC_EVENT_CATALOG)[keyof typeof PUBLIC_EVENT_CATALOG]>(
  Object.values(PUBLIC_EVENT_CATALOG).map((e) => [e.type, e]),
);
type Kind = SafeEvent["kind"];
type Fields = readonly [Parameters<Platform["event"]>[0], string, string | number | boolean | null];
function projector(groups: Fields[]) {
  const fields = groups.flatMap(([iface, names, fallback]) =>
    names.split(" ").map(name => ({ iface, name, fallback, type: fallback === null ? "string" : typeof fallback })),
  );
  return (p: Platform, raw: object, out: Record<string, unknown>) => {
    for (const { iface, name, fallback, type } of fields) {
      const value = p.event(iface, name, raw);
      out[name] = typeof value === type ? value : fallback;
    }
  };
}
const base: Fields[] = [
  ["Event", "eventPhase timeStamp", 0],
  ["Event", "bubbles cancelable composed defaultPrevented", false],
];
const mouse: Fields[] = [
  ...base,
  ["MouseEvent", modifiers, false],
  ["MouseEvent", mouseNumbers, 0],
];
const projectors = {
  generic: projector(base),
  focus: projector(base),
  mouse: projector(mouse),
  keyboard: projector([
    ...base,
    ["KeyboardEvent", modifiers, false],
    ["KeyboardEvent", "key code", ""],
    ["KeyboardEvent", "location", 0],
    ["KeyboardEvent", "repeat isComposing", false],
  ]),
  pointer: projector([
    ...mouse,
    ["PointerEvent", pointerNumbers, 0],
    ["PointerEvent", "pointerType", ""],
    ["PointerEvent", "isPrimary", false],
  ]),
  touch: projector([...base, ["TouchEvent", modifiers, false]]),
  input: projector([
    ...base,
    ["InputEvent", "data", null],
    ["InputEvent", "inputType", ""],
    ["InputEvent", "isComposing", false],
  ]),
} satisfies Record<Kind, ReturnType<typeof projector>>;
const projectTouch = projector([["Touch", touchNumbers, 0]]);

function* touchEntries(p: Platform, list: TouchList | Touch[]) {
  if (Array.isArray(list)) {
    for (let i = 0; i < list.length; i++) yield list[i];
  } else if (p.hasTouchListItem) {
    const length = p.event("TouchList", "length", list);
    if (typeof length === "number") for (let i = 0; i < length; i++) yield p.touchAt(list, i);
  } else {
    // Web IDL exposes own indexed entries even when the realm hides the interface.
    const length = Object.getOwnPropertyDescriptor(list, "length")?.value;
    const item = Object.getOwnPropertyDescriptor(list, "item")?.value;
    if (length !== undefined && !Number.isSafeInteger(length)) return;
    for (let i = 0; length === undefined || i < length; i++) {
      let entry = Object.getOwnPropertyDescriptor(list, i)?.value;
      if (!entry && length !== undefined && typeof item === "function") {
        entry = Reflect.apply(item, list, [i]);
      }
      if (!entry) break;
      yield entry;
    }
  }
}

function snapshotTouchList(owner: Owner, list: TouchList | Touch[] | undefined) {
  if (!list) return [];
  const p = owner.platform;
  const touches = [];
  for (const raw of touchEntries(p, list)) {
    const touch = {
      target: owner.resolveEventTarget(p.eventTarget("Touch", "target", raw)) ?? {
        id: "",
      },
    };
    projectTouch(p, raw, touch);
    touches.push(touch);
  }
  return touches;
}

// A retained snapshot must not keep its owner or platform alive.
function eventShape(kind: Kind) {
  const entries = new WeakMap<object, { platform: Platform; raw: Event } | null>();
  function invoke(receiver: object, action: keyof DeclarativeListenerOptions) {
    const active = entries.get(receiver);
    if (active === undefined) throw new TypeError("Invalid event receiver");
    if (!active) return false;
    active.platform[action](active.raw);
    return true;
  }
  const prototype = deepFreeze({
    preventDefault() { return invoke(this, "preventDefault"); },
    stopPropagation() { return invoke(this, "stopPropagation"); },
    stopImmediatePropagation() { return invoke(this, "stopImmediatePropagation"); },
  });
  return { kind, project: projectors[kind], prototype, entries };
}
type EventShape = ReturnType<typeof eventShape>;
const shapes = new WeakMap<Owner, Map<Kind, EventShape>>();
function shapeFor(owner: Owner, kind: Kind) {
  let kinds = shapes.get(owner);
  if (!kinds) {
    kinds = new Map();
    shapes.set(owner, kinds);
  }
  let shape = kinds.get(kind);
  if (!shape) {
    shape = eventShape(kind);
    kinds.set(kind, shape);
  }
  return shape;
}

function dispatch(
  owner: Owner, listener: NodeEntry, raw: Event, type: string,
  shape: EventShape, handler: EventHandler, isActive: () => boolean,
) {
  const p = owner.platform;
  const { kind } = shape;
  const rawTarget = p.eventTarget("Event", "target", raw);
  const target = owner.resolveEventTarget(rawTarget);
  const current = p.eventTarget("Event", "currentTarget", raw);
  const snapshot: Record<string, unknown> = {
    __proto__: shape.prototype,
    type,
    kind,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    target: target ?? { id: "" },
    currentTarget: (current === rawTarget ? target : owner.resolveEventTarget(current)) ?? { id: "" },
  };
  shape.project(p, raw, snapshot);
  if (!target && kind === "keyboard") Object.assign(snapshot, { key: "", code: "" });
  if (!target && kind === "input") Object.assign(snapshot, { data: null, inputType: "" });
  if (kind === "mouse" || kind === "pointer" || kind === "focus") {
    const target = p.eventTarget(kind === "focus" ? "FocusEvent" : "MouseEvent", "relatedTarget", raw);
    snapshot.relatedTarget = target ? (owner.resolveEventTarget(target) ?? { id: "" }) : null;
  }
  if (kind === "touch")
    for (const key of ["touches", "targetTouches", "changedTouches"])
      snapshot[key] = snapshotTouchList(owner, p.touches(key, raw));
  // Hardening can reenter. Brand the snapshot now, but grant actions only during delivery.
  shape.entries.set(snapshot, null);
  const event = owner.complete(snapshot) as unknown as SafeEvent;
  if (!isActive() || !owner.canDispatch(listener)) return;
  if (target && rawTarget !== current && !owner.canDispatch(owner.byReal.get(rawTarget!)!)) return;
  shape.entries.set(snapshot, { platform: p, raw });
  try {
    handler(event);
  } finally {
    shape.entries.set(snapshot, null);
  }
}
function readActions(options?: DeclarativeListenerOptions): (keyof DeclarativeListenerOptions)[] {
  if (options === undefined) return [];
  try {
    if (!options || typeof options !== "object") throw 0;
    const actions: (keyof DeclarativeListenerOptions)[] = [];
    for (const k of Reflect.ownKeys(options)) {
      if (k !== "preventDefault" && k !== "stopPropagation" && k !== "stopImmediatePropagation") throw 0;
      const d = Object.getOwnPropertyDescriptor(options, k);
      if (d && "value" in d && d.value === undefined) continue;
      if (typeof d?.value !== "boolean") throw 0;
      if (d.value) actions.push(k);
    }
    return actions;
  } catch {
    throw error("INVALID_ARGUMENT", "listener options");
  }
}
export function eventMethods(owner: Owner, entry: (receiver: object) => NodeEntry) {
  function listen(e: NodeEntry, type: string, handler: EventHandler, options?: DeclarativeListenerOptions) {
    owner.authorized(e);
    const event = catalog.get(type);
    if (!event) throw error("UNSUPPORTED_EVENT", "addEventListener");
    if (typeof handler !== "function") throw error("INVALID_ARGUMENT", "handler");
    const shape = shapeFor(owner, event.kind);
    const actions = readActions(options);
    // A Proxy trap in the options record can reenter the mount.
    if (options !== undefined) owner.authorized(e);
    let active = false;
    const isActive = () => active;
    const deliver = (raw: Event) => dispatch(owner, e, raw, type, shape, handler, isActive);
    const listener = (raw: Event) => {
      if (!active || !owner.canDispatch(e)) return;
      for (const action of actions) owner.platform[action](raw);
      owner.withPlatform(deliver, raw);
    };
    owner.platform.addEventListener(e.real!, type, listener);
    const cleanup = owner.track(e, () => {
      active = false;
      owner.platform.removeEventListener(e.real!, type, listener);
    });
    active = e.listeners?.has(cleanup) === true;
    return cleanup;
  }
  const methods = {
    addEventListener(type: string, handler: EventHandler, options?: DeclarativeListenerOptions) {
      return listen(entry(this), type, handler, options);
    },
  };
  for (const [method, { type }] of Object.entries(PUBLIC_EVENT_CATALOG))
    Object.assign(methods, {
      [method](handler: EventHandler, options?: DeclarativeListenerOptions) {
        return listen(entry(this), type, handler, options);
      },
    });
  return methods;
}
