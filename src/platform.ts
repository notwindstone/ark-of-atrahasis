import { error } from "./errors.ts";

export const controlInterfaces = Object.freeze({
  input: "HTMLInputElement",
  textarea: "HTMLTextAreaElement",
  select: "HTMLSelectElement",
  option: "HTMLOptionElement",
  button: "HTMLButtonElement",
  output: "HTMLOutputElement",
} as const);
export type TargetKind = keyof typeof controlInterfaces;

export const modifiers = "ctrlKey altKey shiftKey metaKey";
export const mouseNumbers =
  "screenX screenY clientX clientY pageX pageY offsetX offsetY movementX movementY button buttons";
export const pointerNumbers = "pointerId width height pressure tangentialPressure tiltX tiltY twist";
export const touchNumbers =
  "identifier screenX screenY clientX clientY pageX pageY radiusX radiusY rotationAngle force";
const members = {
  Node: "nodeType ownerDocument parentNode getRootNode firstChild nextSibling isConnected appendChild insertBefore removeChild replaceChild",
  Document: "createElement createTextNode head documentElement",
  CharacterData: "textContent",
  Element: "tagName textContent id getAttribute setAttribute removeAttribute querySelector",
  DocumentFragment: "querySelector",
  ShadowRoot: "host",
  HTMLElement: "style focus blur",
  CSSStyleDeclaration: "getPropertyValue setProperty removeProperty",
  EventTarget: "addEventListener removeEventListener",
  HTMLInputElement: "type value checked disabled readOnly required multiple",
  HTMLTextAreaElement: "value disabled readOnly required",
  HTMLSelectElement: "value selectedIndex options disabled multiple required",
  HTMLOptionsCollection: "length item",
  HTMLOptionElement: "value selected disabled",
  HTMLButtonElement: "type value disabled",
  HTMLOutputElement: "value",
  HTMLCanvasElement: "width height",
  HTMLMediaElement: "muted",
  HTMLDetailsElement: "open",
  HTMLProgressElement: "value max",
  HTMLMeterElement: "value min max low high optimum",
  Event:
    "target currentTarget bubbles cancelable composed defaultPrevented eventPhase timeStamp preventDefault stopPropagation stopImmediatePropagation",
  FocusEvent: "relatedTarget",
  KeyboardEvent: modifiers + " key code location repeat isComposing",
  MouseEvent: modifiers + " " + mouseNumbers + " relatedTarget",
  PointerEvent: pointerNumbers + " pointerType isPrimary",
  TouchEvent: modifiers + " touches changedTouches targetTouches",
  InputEvent: "data inputType isComposing",
  Touch: touchNumbers + " target",
  TouchList: "length item",
};
type Interface = keyof typeof members;
type ElementInterface = Extract<Interface, `HTML${string}Element`>;
type EventInterface = Extract<Interface, `${string}Event` | "Touch" | "TouchList">;
type Operation = (receiver: object, a?: unknown, b?: unknown) => unknown;
type Operations = Record<string, Operation | undefined>;
type CapturedOps = Record<Interface, Operations> & { document: Document; URL: typeof URL };

const captureFields = (Object.keys(members) as Interface[]).map(name => [name, members[name].split(" ")] as const);

function capture(doc: Document): CapturedOps {
  try {
    const view = doc.defaultView;
    if (!view || view.document !== doc) throw 0;
    const ops = { document: doc, URL: view.URL } as CapturedOps;
    new ops.URL("https://example.invalid");
    for (const [name, fields] of captureFields) {
      const proto = Reflect.get(view, name)?.prototype;
      const table: Operations = ops[name] = Object.create(null);
      for (const field of fields) {
        let descriptor;
        for (let obj = proto; obj && !descriptor; obj = Object.getPrototypeOf(obj))
          descriptor = Object.getOwnPropertyDescriptor(obj, field);
        if (!descriptor) continue;
        const fn = descriptor.get ?? descriptor.value;
        if (typeof fn === "function") table[field] = Function.prototype.call.bind(fn);
        if (descriptor.set) table[field + "="] = Function.prototype.call.bind(descriptor.set);
      }
    }
    return ops;
  } catch {
    throw error("INVALID_ROOT", "createSafeDomain");
  }
}

export function capturePlatform(document: Document) {
  let ops: CapturedOps | null = capture(document);
  function failed(iface: Interface, field: string): never {
    throw error("DOM_OPERATION_FAILED", iface + "." + field);
  }
  function zero<R, Receiver extends object = Node>(iface: Interface, field: string) {
    return (receiver: Receiver): R => {
      try {
        return ops![iface][field]!(receiver) as R;
      } catch {
        failed(iface, field);
      }
    };
  }
  function one<A, R = void>(iface: Interface, field: string) {
    return (receiver: object, a: A): R => {
      try {
        return ops![iface][field]!(receiver, a) as R;
      } catch {
        failed(iface, field);
      }
    };
  }
  function two<A, B>(iface: Interface, field: string) {
    return (receiver: object, a: A, b: B): void => {
      try {
        ops![iface][field]!(receiver, a, b);
      } catch {
        failed(iface, field);
      }
    };
  }
  function read(iface: Interface, field: string, receiver: object, own = false): unknown {
    const op = ops?.[iface][field];
    try {
      return op ? op(receiver) : own ? Object.getOwnPropertyDescriptor(receiver, field)?.value : undefined;
    } catch {
      return undefined;
    }
  }
  const create = one<string, HTMLElement>("Document", "createElement");
  return {
    get URL() { return ops?.URL; },
    clear() { ops = null; },
    isElement: (node: object): node is Element => typeof read("Element", "tagName", node) === "string",
    isShadowRoot: (node: object) => !!read("ShadowRoot", "host", node),
    nodeType: zero<number>("Node", "nodeType"),
    ownerDocument: zero<Document | null>("Node", "ownerDocument"),
    parentNode: zero<Node | null>("Node", "parentNode"),
    firstChild: zero<Node | null>("Node", "firstChild"),
    nextSibling: zero<Node | null>("Node", "nextSibling"),
    getRootNode: zero<Node>("Node", "getRootNode"),
    isConnected: zero<boolean>("Node", "isConnected"),
    appendChild: one<Node>("Node", "appendChild"),
    removeChild: one<Node>("Node", "removeChild"),
    insertBefore: two<Node, Node>("Node", "insertBefore"),
    replaceChild: two<Node, Node>("Node", "replaceChild"),
    characterText: zero<string>("CharacterData", "textContent"),
    setCharacterText: one<string>("CharacterData", "textContent="),
    elementText: zero<string>("Element", "textContent"),
    setElementText: one<string>("Element", "textContent="),
    create: (tag: string) => create(ops?.document!, tag),
    createTextNode: one<string, Text>("Document", "createTextNode"),
    head: zero<HTMLHeadElement | null>("Document", "head"),
    documentElement: zero<Element | null>("Document", "documentElement"),
    queryElement: one<string, Element | null>("Element", "querySelector"),
    queryFragment: one<string, Element | null>("DocumentFragment", "querySelector"),
    id: zero<string>("Element", "id"),
    getAttribute: one<string, string | null>("Element", "getAttribute"),
    setAttribute: two<string, string>("Element", "setAttribute"),
    removeAttribute: one<string>("Element", "removeAttribute"),
    focus: zero<void>("HTMLElement", "focus"),
    blur: zero<void>("HTMLElement", "blur"),
    style: zero<CSSStyleDeclaration>("HTMLElement", "style"),
    getPropertyValue: one<string, string>("CSSStyleDeclaration", "getPropertyValue"),
    setProperty: two<string, string>("CSSStyleDeclaration", "setProperty"),
    removeProperty: one<string>("CSSStyleDeclaration", "removeProperty"),
    checked: zero<boolean>("HTMLInputElement", "checked"),
    selected: zero<boolean>("HTMLOptionElement", "selected"),
    optionCount: zero<number, HTMLOptionsCollection>("HTMLOptionsCollection", "length"),
    optionAt: one<number, HTMLOptionElement | null>("HTMLOptionsCollection", "item"),
    value(kind: TargetKind, node: Node) {
      const iface = controlInterfaces[kind];
      try {
        return ops![iface].value!(node) as string;
      } catch {
        failed(iface, "value");
      }
    },
    setPropertyValue(iface: ElementInterface, field: string, node: Node, value: string | number | boolean) {
      try {
        ops![iface][field]!(node, value);
      } catch {
        failed(iface, field);
      }
    },
    readValue: (kind: TargetKind, node: Node) => read(controlInterfaces[kind], "value", node),
    readId: (node: Node) => read("Element", "id", node),
    readChecked: (node: Node) => read("HTMLInputElement", "checked", node),
    readSelected: (node: Node) => read("HTMLOptionElement", "selected", node),
    selectedIndex: (node: Node) => read("HTMLSelectElement", "selectedIndex", node),
    multiple: (node: Node) => read("HTMLSelectElement", "multiple", node),
    options: (node: Node) => read("HTMLSelectElement", "options", node) as HTMLOptionsCollection | undefined,
    hasTouchListItem: !!ops.TouchList.item,
    touchAt: one<number, Touch | null>("TouchList", "item"),
    event: (iface: EventInterface, field: string, receiver: object) => read(iface, field, receiver, true),
    eventTarget: (iface: EventInterface, field: string, receiver: object) =>
      read(iface, field, receiver, true) as Node | null | undefined,
    touches: (field: string, event: Event) => read("TouchEvent", field, event, true) as TouchList | undefined,
    addEventListener: two<string, EventListener>("EventTarget", "addEventListener"),
    removeEventListener: two<string, EventListener>("EventTarget", "removeEventListener"),
    preventDefault: zero<void, Event>("Event", "preventDefault"),
    stopPropagation: zero<void, Event>("Event", "stopPropagation"),
    stopImmediatePropagation: zero<void, Event>("Event", "stopImmediatePropagation"),
  };
}
export type Platform = ReturnType<typeof capturePlatform>;

export function* descendants(p: Platform, root: Node): Generator<Node> {
  const siblings: Node[] = [];
  let node = p.firstChild(root);
  while (node) {
    yield node;
    const next = p.nextSibling(node);
    const first = p.firstChild(node);
    if (first && next) siblings.push(next);
    node = first ?? next ?? siblings.pop() ?? null;
  }
}
