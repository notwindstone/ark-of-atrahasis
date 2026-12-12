import { deepFreeze, type Owner, type NodeEntry } from "./owner.ts";
import type { SafeTextNode, TreeOperations } from "./types.ts";
import { error } from "./errors.ts";
import { requireString } from "./validators.ts";

export function treeOperations(owner: Owner, check: (receiver: object) => Node): TreeOperations {
  const p = owner.platform;
  return {
    appendChild(child) {
      p.appendChild(check(this), owner.requireNode(child));
    },
    insertBefore(child, ref) {
      p.insertBefore(check(this), owner.requireNode(child), owner.requireNode(ref));
    },
    removeChild(child) {
      p.removeChild(check(this), owner.requireNode(child));
    },
    replaceChild(child, ref) {
      p.replaceChild(check(this), owner.requireNode(child), owner.requireNode(ref));
    },
  };
}
export function lifecycle(owner: Owner, entry: (receiver: object) => NodeEntry) {
  return {
    detach() {
      owner.detach(owner.authorized(entry(this)));
    },
    dispose() {
      owner.disposeNode(entry(this));
    },
  };
}
export function textMethods(owner: Owner, entry: (receiver: object) => NodeEntry) {
  const p = owner.platform;
  return {
    setText(value: string) {
      const e = entry(this);
      const real = owner.authorized(e);
      requireString(value);
      if (p.nodeType(real) === 3) {
        p.setCharacterText(real, value);
        return;
      }
      if (owner.hasForeignDescendant(real)) throw error("EXTERNAL_NODE", "setText");
      let child: Node | null;
      while ((child = p.firstChild(real))) {
        const childEntry = owner.byReal.get(child);
        if (childEntry?.state !== "active" && !owner.internalText.has(child)) throw error("EXTERNAL_NODE", "setText");
        p.removeChild(real, child);
        owner.assertActive();
        if (childEntry) owner.revokeSubtree(child);
        owner.authorized(e);
      }
      if (value) {
        const text = p.createTextNode(owner.document!, value);
        owner.internalText.add(text);
        p.appendChild(real, text);
      }
    },
    getText(): string {
      const e = entry(this);
      const real = owner.authorized(e);
      if (p.nodeType(real) === 3) return p.characterText(real);
      const pieces: string[] = [];
      const siblings: Node[] = [];
      let child = p.firstChild(real);
      while (child) {
        const next = p.nextSibling(child);
        if (owner.ownsChild(child)) {
          if (p.nodeType(child) === 3) pieces.push(p.characterText(child));
          else {
            const first = p.firstChild(child);
            if (first) {
              if (next) siblings.push(next);
              child = first;
              continue;
            }
          }
        }
        child = next ?? siblings.pop() ?? null;
      }
      return pieces.join("");
    },
  };
}
export function createTextNode(owner: Owner, value: string): SafeTextNode {
  const real = owner.platform.createTextNode(owner.document!, requireString(value, "createTextNode"));
  let prototype = owner.nodePrototypes.get("#text");
  if (!prototype) {
    prototype = {};
    const entry = owner.receiver(prototype);
    Object.assign(prototype, lifecycle(owner, entry), textMethods(owner, entry));
    owner.nodePrototypes.set("#text", deepFreeze(prototype));
  }
  const wrapper: SafeTextNode = Object.create(prototype);
  const e = owner.register(real, wrapper);
  return owner.completeNode(e, wrapper);
}
