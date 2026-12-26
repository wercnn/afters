// Pure screen choices for the home and join pages, so "a read failed" is never shown as "nothing there".
type Read<T> = { data: T | null; error: unknown };

export type HomeState =
  | { kind: "error" }
  | { kind: "name" }
  | { kind: "group"; groupId: string }
  | { kind: "list" }
  | { kind: "none" };

/** Which home screen: any read error is an error; only a successful read with an empty name asks for one. */
/** One rule for "has chosen a name" everywhere (home, join, sign-in): blank or spaces-only counts as no name. */
export function hasName(displayName: string | null | undefined): boolean {
  return Boolean(displayName?.trim());
}

export function homeState(
  memberships: Read<{ group_id: string }[]>,
  profile: Read<{ display_name: string | null }>,
): HomeState {
  if (memberships.error || profile.error) return { kind: "error" };
  if (!hasName(profile.data?.display_name)) return { kind: "name" };
  const groups = memberships.data ?? [];
  if (groups.length === 1) return { kind: "group", groupId: groups[0].group_id };
  return { kind: groups.length > 1 ? "list" : "none" };
}

/** With no group: allowed to start one, or told to ask for an invite. A failed check is an error. */
export function noGroupState(canCreate: Read<boolean>): "error" | "create" | "invite" {
  if (canCreate.error) return "error";
  return canCreate.data ? "create" : "invite";
}

/** A group lookup by invite code: a database error is not "no such code". */
export function joinLookup<G>(res: Read<G>): { kind: "error" } | { kind: "missing" } | { kind: "found"; group: NonNullable<G> } {
  if (res.error) return { kind: "error" };
  return res.data ? { kind: "found", group: res.data as NonNullable<G> } : { kind: "missing" };
}
