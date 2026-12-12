import { deepFreeze, type Owner } from "./owner.ts";
import { controlInterfaces, type TargetKind } from "./platform.ts";
import type { URLSink } from "./policies.ts";
import { hasOwn, error } from "./errors.ts";
import {
  VOID_TAGS,
  FORM_CONTROL_TAGS,
  isAttrKeySafe,
  isInputTypeAllowed,
  isButtonTypeAllowed,
  isValidMimeType,
  requireString,
  requireBoolean,
  requireFiniteNumber,
  requireIntegerInRange,
} from "./validators.ts";
import { lifecycle, textMethods, treeOperations } from "./text.ts";
import { eventMethods } from "./event.ts";
import { style } from "./style.ts";
import type { SafeElement } from "./types.ts";

const voidTags = new Set<string>(VOID_TAGS);
const formTags = new Set<string>(FORM_CONTROL_TAGS);
const interfaces = {
  ...controlInterfaces,
  video: "HTMLMediaElement",
  audio: "HTMLMediaElement",
  canvas: "HTMLCanvasElement",
  details: "HTMLDetailsElement",
  progress: "HTMLProgressElement",
  meter: "HTMLMeterElement",
} as const;
type Validate = (value: unknown) => string | boolean | number;
const nonnegative = (v: unknown) => requireIntegerInRange(v, 0, 2147483647);
const positive = (v: unknown) => requireIntegerInRange(v, 1, 2147483647);
const suffix = (s: string) => s[0]!.toUpperCase() + s.slice(1);

export function createElement(owner: Owner, tag: string): SafeElement {
  if (!owner.allowFormControls && formTags.has(tag)) throw error("POLICY_DENIED", "create " + tag);
  const p = owner.platform;
  const real = p.create(tag);
  const kind = hasOwn(controlInterfaces, tag) ? (tag as TargetKind) : null;
  const shape = tag === "ol" ? "ul" : tag;
  let prototype = owner.nodePrototypes.get(shape);
  if (!prototype) {
    prototype = elementPrototype(owner, shape, kind);
    owner.nodePrototypes.set(shape, prototype);
  }
  const wrapper = Object.create(prototype);
  const e = owner.register(real, wrapper, kind);
  try {
    if (tag === "input" || tag === "textarea" || tag === "select") p.setAttribute(real, "autocomplete", "off");
    if (tag === "button") p.setPropertyValue(interfaces.button, "type=", real, "button");
    wrapper.style = style(owner, e);
  } catch (err) {
    owner.revoke(e);
    throw err;
  }
  return owner.completeNode(e, wrapper);
}

function elementPrototype(owner: Owner, tag: string, kind: TargetKind | null) {
  const prototype = {};
  const entry = owner.receiver(prototype);
  const check = (receiver: object) => owner.authorized(entry(receiver));
  const p = owner.platform;
  const { setAttribute: set, getAttribute: get, removeAttribute: del } = p;
  const iface = interfaces[tag as keyof typeof interfaces];
  const prop = (node: Node, key: string, value: string | number | boolean) =>
    p.setPropertyValue(iface, key, node, value);
  function attributes(names: string, validate: Validate = requireString) {
    for (const key of names.split(" "))
      Object.assign(prototype, {
        ["set" + suffix(key)](v: unknown) {
          const node = check(this);
          const value = validate(v);
          if (typeof value === "boolean") {
            if (value) set(node, key, "");
            else del(node, key);
          } else set(node, key.toLowerCase(), String(value));
        },
      });
  }
  function properties(names: string, validate: Validate) {
    for (const key of names.split(" "))
      Object.assign(prototype, {
        ["set" + suffix(key === "readOnly" ? "readonly" : key)](v: unknown) {
          prop(check(this), key + "=", validate(v));
        },
      });
  }
  function url(sink: URLSink) {
    const key = sink.split(".")[1]!;
    Object.assign(prototype, {
      ["set" + suffix(key)](v: unknown) {
        const node = check(this);
        const result = owner.urls!.decide(sink, requireString(v));
        if (!result.allowed) throw result.error;
        set(node, key, result.url);
      },
    });
  }
  function prefixedKey(prefix: string, key: string) {
    if (!isAttrKeySafe(key)) throw error("INVALID_ARGUMENT", prefix);
    return prefix + "-" + key;
  }
  if (kind) {
    const valueNode = (receiver: object) => {
      const node = check(receiver);
      if (!owner.canReadValue(kind, node)) throw error("EXTERNAL_NODE", "value");
      return node;
    };
    Object.assign(prototype, {
      getValue() {
        return p.value(kind, valueNode(this));
      },
      setValue(v: unknown) {
        const node = valueNode(this);
        const value = requireString(v);
        const owned = kind === "output" ? owner.ownedChildren(node) : null;
        try {
          prop(node, "value=", value);
        } finally {
          if (owned) {
            owner.assertActive();
            const text = p.firstChild(node);
            if (text && p.nodeType(text) === 3 && !owner.byReal.has(text)) owner.internalText.add(text);
            for (const child of owned) {
              if (!p.parentNode(child)) owner.revokeSubtree(child);
            }
          }
        }
      },
    });
    if (tag !== "option") attributes("name");
  }
  if (tag === "input" || tag === "textarea" || tag === "select") {
    properties("disabled required", requireBoolean);
    Object.assign(prototype, {
      setAutocomplete(v: unknown) {
        const node = check(this);
        if (v !== "off") throw error("INVALID_ARGUMENT", "autocomplete");
        set(node, "autocomplete", "off");
      },
    });
    if (tag !== "textarea") properties("multiple", requireBoolean);
  }
  if (tag === "input" || tag === "textarea") {
    attributes("placeholder");
    attributes("minLength maxLength", nonnegative);
    properties("readOnly", requireBoolean);
  }
  switch (tag) {
    case "input":
      attributes("min max step pattern inputMode enterKeyHint");
      properties("checked", requireBoolean);
      Object.assign(prototype, {
        getChecked() {
          return p.checked(check(this));
        },
        setAutofocus(v: unknown) {
          const node = check(this);
          if (v !== false) throw error("INVALID_ARGUMENT", "autofocus");
          del(node, "autofocus");
        },
        setType(v: unknown) {
          const node = check(this);
          if (!isInputTypeAllowed(v)) throw error("INVALID_ARGUMENT", "input.type");
          const old = [get(node, "type"), get(node, "autocomplete")];
          try {
            prop(node, "type=", v);
            set(node, "autocomplete", "off");
          } catch (err) {
            ["type", "autocomplete"].forEach((key, i) =>
              old[i] == null ? del(node, key) : set(node, key, old[i]!),
            );
            throw err;
          }
        },
      });
      break;
    case "textarea":
      attributes("rows cols", positive);
      attributes("wrap");
      break;
    case "option":
      properties("selected disabled", requireBoolean);
      attributes("label");
      break;
    case "optgroup":
      attributes("disabled", requireBoolean);
      attributes("label");
      break;
    case "button":
      properties("disabled", requireBoolean);
      Object.assign(prototype, {
        setType(v: unknown) {
          const node = check(this);
          if (!isButtonTypeAllowed(v)) throw error("INVALID_ARGUMENT", "button.type");
          prop(node, "type=", v);
        },
      });
      break;
    case "output":
    case "label":
      attributes("for");
      break;
    case "fieldset":
      attributes("disabled", requireBoolean);
      break;
    case "a":
      url("anchor.href");
      break;
    case "img":
      url("image.src");
      attributes("alt loading");
      attributes("width height", nonnegative);
      break;
    case "audio":
    case "video":
      url(tag === "audio" ? "audio.src" : "video.src");
      if (tag === "video") {
        url("video.poster");
        attributes("width height", nonnegative);
      }
      attributes("controls autoplay loop", requireBoolean);
      properties("muted", requireBoolean);
      break;
    case "source":
      url("source.src");
      attributes("type", (v) => {
        if (!isValidMimeType(v)) throw error("INVALID_ARGUMENT", "source.type");
        return requireString(v);
      });
      break;
    case "th":
    case "td":
      attributes("colspan", (v) => requireIntegerInRange(v, 1, 1000));
      attributes("rowspan", (v) => requireIntegerInRange(v, 0, 65534));
      attributes("headers");
      if (tag === "th") attributes("scope");
      break;
    case "canvas":
      properties("width height", nonnegative);
      break;
    case "details":
      properties("open", requireBoolean);
      break;
    case "dialog":
      attributes("open", requireBoolean);
      break;
    case "meter":
    case "progress":
      properties(tag === "meter" ? "value min max low high optimum" : "value max", requireFiniteNumber);
      break;
    case "dl":
    case "ul":
      for (const [method, child] of tag === "dl"
        ? [
            ["createTerm", "dt"],
            ["createDescription", "dd"],
          ]
        : [["createItem", "li"]])
        Object.assign(prototype, {
          [method!]() {
            check(this);
            return createElement(owner, child!);
          },
        });
      break;
  }
  const common = Object.keys(prototype).length === 0 ? (voidTags.has(tag) ? "br" : "div") : null;
  if (common) {
    const shared = owner.nodePrototypes.get(common);
    if (shared) return shared;
  }
  attributes("class id title role lang dir");
  attributes("hidden", requireBoolean);
  attributes("tabIndex", (v) => requireIntegerInRange(v, -2147483648, 2147483647));
  Object.assign(prototype, lifecycle(owner, entry), eventMethods(owner, entry), {
    getClass() {
      return get(check(this), "class") ?? "";
    },
    getId() {
      return get(check(this), "id") ?? "";
    },
    setSpellcheck(v: boolean) {
      set(check(this), "spellcheck", String(requireBoolean(v)));
    },
    focus() {
      const node = check(this);
      if (!owner.allowFocus) throw error("POLICY_DENIED", "focus");
      p.focus(node);
    },
    blur() {
      p.blur(check(this));
    },
  });
  for (const prefix of ["aria", "data"]) {
    Object.assign(prototype, {
      ["set" + suffix(prefix)](key: string, v: unknown) {
        set(check(this), prefixedKey(prefix, key), requireString(v));
      },
      ["get" + suffix(prefix)](key: string) {
        return get(check(this), prefixedKey(prefix, key)) ?? undefined;
      },
    });
  }
  if (!voidTags.has(tag)) Object.assign(prototype, textMethods(owner, entry), treeOperations(owner, check));
  deepFreeze(prototype);
  if (common) owner.nodePrototypes.set(common, prototype);
  return prototype;
}
