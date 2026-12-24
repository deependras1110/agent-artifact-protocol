// Who may do what. Pure functions, with no storage.
import type { Action, Description, Group, LoosenedAccess, Role } from "@aap/interface";

const RANK: Record<Role, number> = { viewer: 0, contributor: 1, owner: 2 };
export const ACTIONS: Action[] = ["read", "create", "update", "delete"];

/** True if everyone in `group` is already allowed by `groups`. */
export function covers(groups: Group[], group: Group): boolean {
  if (group === "author") return groups.includes("author") || groups.includes("viewer");
  return groups.some((g) => g !== "author" && RANK[g] <= RANK[group]);
}

export function allows(groups: Group[], role: Role, isAuthor: boolean): boolean {
  return covers(groups, role) || (isAuthor && groups.includes("author"));
}

/** What a new description would let more people do, in collections that already exist. */
export function loosened(before: Description, after: Description): LoosenedAccess[] {
  const changes: LoosenedAccess[] = [];
  for (const [name, collection] of Object.entries(after.collections ?? {})) {
    const old = own(before.collections, name);
    if (!old) continue;
    for (const action of ACTIONS) {
      const groups = collection.access[action].filter((g) => !covers(old.access[action], g));
      if (groups.length) changes.push({ collection: name, action, groups });
    }
  }
  return changes;
}

export function sameChanges(a: LoosenedAccess[], b: LoosenedAccess[]): boolean {
  const key = (list: LoosenedAccess[]) => JSON.stringify(list.map((c) => [c.collection, c.action, [...c.groups].sort()].join("|")).sort());
  return key(a) === key(b);
}

export function own<T>(map: Record<string, T> | undefined, name: string): T | undefined {
  return map && Object.hasOwn(map, name) ? map[name] : undefined;
}

