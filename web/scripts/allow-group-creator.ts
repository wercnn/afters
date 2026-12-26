// Add SMOKE_TEST_EMAIL's account (the owner) to the group-creator allow-list (ADR-0021). Prints only the result,
// never keys or ids. The user must have signed in once first. Run: make allow-group-creator
import { createClient } from "@supabase/supabase-js";

process.loadEnvFile(process.env.ENV_FILE ?? new URL("../../.env.production", import.meta.url).pathname);
if (!process.env.ENV_FILE && /127\.0\.0\.1|localhost/.test(process.env.SUPABASE_URL ?? "")) {
  console.error("SUPABASE_URL points at local Supabase; run this through `make allow-group-creator`.");
  process.exit(2);
}
const email = (process.env.SMOKE_TEST_EMAIL ?? "").toLowerCase();
if (!email) { console.error("SMOKE_TEST_EMAIL is missing in the env file."); process.exit(2); }

const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
// Find the existing account; never create one here.
let userId: string | undefined;
for (let page = 1; page <= 50 && !userId; page++) {
  const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
  if (error) { console.error(`Couldn't list users: ${error.message}`); process.exit(1); }
  userId = data.users.find((u) => u.email?.toLowerCase() === email)?.id;
  if (data.users.length < 200) break;
}
if (!userId) { console.error("No account for SMOKE_TEST_EMAIL yet. Sign in once on the site, then run this again."); process.exit(1); }

const { error } = await admin.rpc("allow_group_creator", { uid: userId });
if (error) { console.error(`Couldn't add to the list: ${error.message}`); process.exit(1); }
console.log("added: SMOKE_TEST_EMAIL may now start groups");
