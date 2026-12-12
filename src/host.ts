import { owners } from "./registry.ts";
import type { SafeDomain } from "./types.ts";
export function getRealNode(domain: SafeDomain, wrapper: object): Node | undefined {
  const owner = owners.get(domain);
  const entry = owner?.byWrapper.get(wrapper);
  if (owner && entry && owner.isLive(entry)) return entry.real!;
}
