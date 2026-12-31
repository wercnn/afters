import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";
import { downloadStatusCore, requestDownloadCore, type Deps } from "../lib/download-core";
import { makeGroup } from "./helpers";

// The server side of the one download button (ADR-0024, 1.8ya). Server actions can't be called from Playwright, so
// the actions are thin over lib/download-core.ts, which takes its clients; this spec runs that against the local
// database with real RLS sessions and a fake "what is in storage" set. (The signed-out case lives in the action
// wrapper, which only checks the session, so it isn't reachable here.)
const url = process.env.SUPABASE_URL!;
const admin = () => createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });

async function person(db: SupabaseClient, email: string) {
  const { data: made, error } = await db.auth.admin.createUser({ email, email_confirm: true });
  if (error) throw new Error(error.message);
  const { data: link } = await db.auth.admin.generateLink({ type: "magiclink", email });
  const client = createClient(url, process.env.SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  const { error: authError } = await client.auth.verifyOtp({ email, token: link!.properties!.email_otp, type: "magiclink" });
  if (authError) throw new Error(authError.message);
  return { id: made.user.id, client };
}

test("one download: requests reuse, stay current, drop what you can't see; status never leaks another person's zip", async () => {
  test.setTimeout(120_000);
  const db = admin();
  const stamp = Date.now();
  const mine = await makeGroup(db, `Dl ${stamp}`, [["Dl night", "2026-12-23", []]]);
  const other = await makeGroup(db, `Dl other ${stamp}`, [["Dl other night", "2026-12-23", []]]);
  const eventId = mine.eventIds[0];
  const uploader = "11111111-1111-1111-1111-111111111111";
  const ann = await person(db, `e2e-dl-ann-${stamp}@example.com`);
  const bob = await person(db, `e2e-dl-bob-${stamp}@example.com`);
  const eve = await person(db, `e2e-dl-eve-${stamp}@example.com`); // in no group
  const photo = async (event: string, name: string) => {
    const { data, error } = await db.from("photos").insert({ event_id: event, uploader_id: uploader, storage_key: `x/${event}/${name}`, sha256: `${event}-${name}`, status: "ready" }).select("id").single();
    expect(error).toBeNull();
    return data!.id as string;
  };
  const stored = new Set<string>();
  const deps = (who: { client: SupabaseClient }): Deps => ({ user: who.client, admin: db, head: async (k) => (stored.has(k) ? 1 : null) });
  const jobs = async (type: string) => (await db.from("jobs").select("id, status").eq("type", type).eq("payload->>event_id", eventId).order("id")).data ?? [];
  const finish = async (id: number, key: string) => { await db.from("jobs").update({ status: "done" }).eq("id", id); stored.add(key); };
  // The worker runs during e2e and would claim these jobs within 3 s; push queued ones out of its reach, at once.
  const ask = async (who: { id: string; client: SupabaseClient }, eid: string, scope: unknown) => {
    const res = await requestDownloadCore(deps(who), who.id, eid, scope);
    await db.from("jobs").update({ run_after: new Date(Date.now() + 3_600_000).toISOString() }).eq("status", "queued").eq("payload->>event_id", eid);
    return res;
  };
  try {
    await db.from("group_members").insert([
      { group_id: mine.id, user_id: ann.id, role: "member" }, { group_id: mine.id, user_id: bob.id, role: "member" },
      { group_id: other.id, user_id: ann.id, role: "member" },
    ]);
    const [p1, p2, p3] = [await photo(eventId, "1"), await photo(eventId, "2"), await photo(eventId, "3")];
    const foreign = await photo(other.eventIds[0], "f"); // visible to nobody in `mine` as part of this event

    // Everyone, no zip: one job; a second press joins it.
    const first = await ask(ann, eventId, "all");
    expect(first.kind).toBe("preparing");
    expect(await ask(bob, eventId, "all")).toEqual(first);
    expect(await jobs("build_zip")).toHaveLength(1);
    // Status: preparing, then ready with the event zip link.
    const jobId = (first as { jobId: number }).jobId;
    expect(await downloadStatusCore(deps(ann), ann.id, eventId, jobId)).toEqual({ kind: "preparing" });
    await finish(jobId, `events/${eventId}/zips/${jobId}.zip`);
    expect(await downloadStatusCore(deps(ann), ann.id, eventId, jobId)).toEqual({ kind: "ready", url: `/api/events/${eventId}/zip` });
    // Current zip: ready at once, no new job.
    expect(await ask(ann, eventId, "all")).toEqual({ kind: "ready", url: `/api/events/${eventId}/zip` });
    expect(await jobs("build_zip")).toHaveLength(1);
    // A newer photo makes it stale: a new job, and the old one is gone.
    await photo(eventId, "4");
    const again = await ask(ann, eventId, "all");
    expect(again.kind).toBe("preparing");
    expect((again as { jobId: number }).jobId).not.toBe(jobId);
    expect(await jobs("build_zip")).toHaveLength(2);
    expect(await downloadStatusCore(deps(ann), ann.id, eventId, jobId)).toEqual({ kind: "gone" });
    // Someone who can't see the event gets nothing and queues nothing.
    expect(await ask(eve, eventId, "all")).toEqual({ kind: "error", reason: "not-found" });
    expect(await downloadStatusCore(deps(eve), eve.id, eventId, jobId)).toEqual({ kind: "gone" });
    expect(await jobs("build_zip")).toHaveLength(2);

    // A list: new job, then the same set (any order, extras she can't see dropped) joins it.
    const sel = await ask(ann, eventId, [p1, p2]);
    expect(sel.kind).toBe("preparing");
    const selId = (sel as { jobId: number }).jobId;
    expect(await ask(ann, eventId, [p2, p1, foreign])).toEqual(sel);
    expect(await jobs("build_selection_zip")).toHaveLength(1);
    await finish(selId, `events/${eventId}/zips/selections/${selId}.zip`);
    expect(await ask(ann, eventId, [p2, p1])).toEqual({ kind: "ready", url: `/api/events/${eventId}/zip?job=${selId}` });
    // A different set makes a new job. Fewer than two visible photos is an error and queues nothing.
    const diff = await ask(ann, eventId, [p1, p3]);
    expect(diff.kind).toBe("preparing");
    expect((diff as { jobId: number }).jobId).not.toBe(selId);
    expect(await ask(ann, eventId, [p1, foreign])).toEqual({ kind: "error", reason: "too-few" });
    expect(await ask(ann, eventId, [p1])).toEqual({ kind: "error", reason: "too-few" });
    expect(await ask(ann, eventId, ["not-an-id", p1])).toEqual({ kind: "error", reason: "bad-scope" });
    expect(await jobs("build_selection_zip")).toHaveLength(2);
    // Bob asking for the same photos gets his own job, never Ann's zip; and can't read Ann's job status.
    const bobs = await ask(bob, eventId, [p1, p2]);
    expect(bobs.kind).toBe("preparing");
    expect((bobs as { jobId: number }).jobId).not.toBe(selId);
    expect(await downloadStatusCore(deps(bob), bob.id, eventId, selId)).toEqual({ kind: "gone" });
    expect(await downloadStatusCore(deps(ann), ann.id, eventId, selId)).toEqual({ kind: "ready", url: `/api/events/${eventId}/zip?job=${selId}` });
    // A deleted photo clears zips: nothing stored means the zip is gone and a new job is made.
    stored.clear();
    expect(await downloadStatusCore(deps(ann), ann.id, eventId, selId)).toEqual({ kind: "gone" });
    const remade = await ask(ann, eventId, [p1, p2]);
    expect(remade.kind).toBe("preparing");
    expect((remade as { jobId: number }).jobId).not.toBe(selId);
    // A job from another event is never reported.
    expect(await downloadStatusCore(deps(ann), ann.id, other.eventIds[0], selId)).toEqual({ kind: "gone" });
  } finally {
    await db.from("jobs").delete().in("payload->>event_id", [eventId, other.eventIds[0]]);
    await db.from("groups").delete().in("id", [mine.id, other.id]);
    for (const p of [ann, bob, eve]) await db.auth.admin.deleteUser(p.id);
  }
});
