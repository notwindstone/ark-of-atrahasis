import type { Owner, NodeEntry } from "./owner.ts";
import type { SafeTextNode, TreeOperations } from "./types.ts";
import { error } from "./errors.ts";
import { requireString } from "./validators.ts";

export function treeOperations(owner: Owner, check: () => Node): TreeOperations {
  const p = owner.platform;
  return {
    appendChild(child) {
      p.appendChild(check(), owner.requireNode(child));
    },
    insertBefore(child, ref) {
      p.insertBefore(check(), owner.requireNode(child), owner.requireNode(ref));
    },
    removeChild(child) {
      p.removeChild(check(), owner.requireNode(child));
    },
    replaceChild(child, ref) {
      p.replaceChild(check(), owner.requireNode(child), owner.requireNode(ref));
    },
  };
}
export function lifecycle(owner: Owner, e: NodeEntry) {
  return {
    detach() {
      owner.detach(owner.authorized(e));
    },
    dispose() {
      owner.disposeNode(e);
    },
  };
}
export function textMethods(owner: Owner, e: NodeEntry) {
  const p = owner.platform;
  return {
    setText(value: string) {
      const real = owner.authorized(e);
      requireString(value);
      if (p.nodeType(real) === 3) {
        p.setCharacterText(real, value);
        return;
      }
      if (owner.hasForeignDescendant(real)) throw error("EXTERNAL_NODE", "setText");
      let child: Node | null;
      while ((child = p.firstChild(real))) {
        const entry = owner.byReal.get(child);
        if (entry?.state !== "active" && !owner.internalText.has(child)) throw error("EXTERNAL_NODE", "setText");
        p.removeChild(real, child);
        owner.assertActive();
        if (entry) owner.revokeSubtree(child);
        owner.authorized(e);
      }
      if (value) {
        const text = p.createTextNode(owner.document!, value);
        owner.internalText.add(text);
        p.appendChild(real, text);
      }
    },
    getText(): string {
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
  const wrapper = {};
  const e = owner.register(real, wrapper);
  return owner.completeNode(e, Object.assign(wrapper, lifecycle(owner, e), textMethods(owner, e)));
}
