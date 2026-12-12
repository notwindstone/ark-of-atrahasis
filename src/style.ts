import { deepFreeze, type Owner, type NodeEntry } from "./owner.ts";
import type { SafeStyle } from "./types.ts";
import { validStyleValue } from "./css.ts";

const styles = new WeakMap<Owner, ReturnType<typeof styleFactory>>();

function styleFactory(owner: Owner) {
  const p = owner.platform;
  const entries = new WeakMap<SafeStyle, NodeEntry>();
  function declaration(receiver: SafeStyle) {
    const entry = entries.get(receiver);
    if (!entry) throw new TypeError("Invalid style receiver");
    return p.style(owner.authorized(entry));
  }
  const prototype = deepFreeze<SafeStyle>({
    get(key) {
      const real = declaration(this);
      const name = owner.styles.resolve(key);
      return name ? p.getPropertyValue(real, name) : undefined;
    },
    set(key, value) {
      const real = declaration(this);
      const name = owner.styles.resolve(key);
      if (!name || !validStyleValue(name, value)) return false;
      const scratch = owner.scratch();
      p.setProperty(scratch, name, value);
      let expected;
      try {
        expected = p.getPropertyValue(scratch, name);
      } finally {
        p.removeProperty(scratch, name);
      }
      if (!expected) return false;
      p.setProperty(real, name, expected);
      return p.getPropertyValue(real, name) === expected;
    },
    remove(key) {
      const real = declaration(this);
      const name = owner.styles.resolve(key);
      if (!name) return false;
      p.removeProperty(real, name);
      return true;
    },
  });
  return (entry: NodeEntry): SafeStyle => {
    const wrapper = Object.freeze(Object.create(prototype));
    entries.set(wrapper, entry);
    return wrapper;
  };
}

export function style(owner: Owner, entry: NodeEntry) {
  let create = styles.get(owner);
  if (!create) {
    create = styleFactory(owner);
    styles.set(owner, create);
  }
  return create(entry);
}
