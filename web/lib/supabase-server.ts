// Supabase clients for server code only. SUPABASE_SERVICE_ROLE_KEY is not a NEXT_PUBLIC_* variable, so
// Next never inlines it into browser bundles; the guard below also fails loudly if this is ever bundled.
if (typeof window !== "undefined") throw new Error("supabase-server.ts must not be imported in the browser");
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { connection } from "next/server";

/** Acts as the signed-in user (anon key + session cookie), so RLS applies. */
export async function supabaseForUser() {
  // Per-request work: supabase-js reads the clock (token expiry) before any fetch, which Next would
  // otherwise flag during prerendering. connection() marks the rest as request-time.
  await connection();
  const store = await cookies();
  return createServerClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (toSet) => {
        try {
          toSet.forEach(({ name, value, options }) => store.set(name, value, options));
        } catch {
          // Called from a server component: cookies are read-only there; web/proxy.ts refreshes them.
        }
      },
    },
  });
}

/** Service role: bypasses RLS. Use only for checks a user can't do themselves (e.g. invite codes). */
export function supabaseAdmin() {
  return createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
