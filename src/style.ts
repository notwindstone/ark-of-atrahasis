import type { Owner, NodeEntry } from "./owner.ts";
import type { SafeStyle } from "./types.ts";
import { canonicalizeStyleProperty, validStyle } from "./validators.ts";

export function style(owner: Owner, entry: NodeEntry): SafeStyle {
  const p = owner.platform;
  const declaration = () => p.style(owner.authorized(entry));
  function property(key: unknown) {
    const name = canonicalizeStyleProperty(key);
    return owner.styles.allows(name) ? name : undefined;
  }
  return {
    get(key) {
      const real = declaration();
      const name = property(key);
      return name ? p.getPropertyValue(real, name) : undefined;
    },
    set(key, value) {
      const real = declaration();
      const name = property(key);
      if (!name || !validStyle(name, value)) return false;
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
      const real = declaration();
      const name = property(key);
      if (!name) return false;
      p.removeProperty(real, name);
      return true;
    },
  };
}
