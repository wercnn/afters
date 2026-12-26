import { describe, expect, it } from "vitest";
import { signOutTarget, type SignOutClient } from "../lib/sign-out";

const stub = (results: Record<string, unknown>) => {
  const calls: string[] = [];
  const client: SignOutClient = {
    auth: {
      signOut: async (o) => {
        const scope = o?.scope ?? "global";
        calls.push(scope);
        const r = results[scope];
        if (r instanceof Error) throw r;
        return { error: r ?? null } as { error: null };
      },
    },
  };
  return { client, calls };
};
const boom = { message: "network" };

describe("signOutTarget", () => {
  it("goes to the signed-out notice when the global sign-out works", async () => {
    const { client, calls } = stub({});
    expect(await signOutTarget(client)).toBe("/signin?done=signed-out");
    expect(calls).toEqual(["global"]);
  });
  it("falls back to a local sign-out when the global one fails", async () => {
    const { client, calls } = stub({ global: boom });
    expect(await signOutTarget(client)).toBe("/signin?done=signed-out");
    expect(calls).toEqual(["global", "local"]);
  });
  it("also falls back when the global call throws", async () => {
    const { client } = stub({ global: new Error("fetch failed") });
    expect(await signOutTarget(client)).toBe("/signin?done=signed-out");
  });
  it("shows the error, not the signed-out notice, when both fail", async () => {
    const { client } = stub({ global: boom, local: boom });
    expect(await signOutTarget(client)).toBe("/signin?error=signout");
  });
});
