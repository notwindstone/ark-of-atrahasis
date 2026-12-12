import type { Owner, NodeEntry } from "./owner.ts";
import type { SafeStyle } from "./types.ts";
import { validStyleValue } from "./css.ts";

export function style(owner: Owner, entry: NodeEntry): SafeStyle {
  const p = owner.platform;
  const declaration = () => p.style(owner.authorized(entry));
  return {
    get(key) {
      const real = declaration();
      const name = owner.styles.resolve(key);
      return name ? p.getPropertyValue(real, name) : undefined;
    },
    set(key, value) {
      const real = declaration();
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
      const real = declaration();
      const name = owner.styles.resolve(key);
      if (!name) return false;
      p.removeProperty(real, name);
      return true;
    },
  };
}
