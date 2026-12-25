// Print a 6-digit sign-in code for SMOKE_TEST_EMAIL, and nothing else (no keys, no links).
// Stage 1 of the deploy has no email provider, and Supabase's built-in email can't carry the code (its
// template is locked), so the owner types their email on the sign-in page, taps "I already have a code"
// (no email is sent), runs this, and types the printed code. It uses the admin generateLink call, as e2e/delete.spec.ts does.
// Run: make signin-code (loads .env.production). ENV_FILE=../.env runs it against local Supabase on purpose.
import { createClient } from "@supabase/supabase-js";

const envFile = process.env.ENV_FILE ?? new URL("../../.env.production", import.meta.url).pathname;
process.loadEnvFile(envFile);
// make exports the local .env; with_prod_env.py strips it, and this guard catches a run that forgot to.
if (!process.env.ENV_FILE && /127\.0\.0\.1|localhost/.test(process.env.SUPABASE_URL ?? "")) {
  console.error("SUPABASE_URL points at local Supabase; run this through `make signin-code`.");
  process.exit(2);
}
const email = process.env.SMOKE_TEST_EMAIL;
if (!email) {
  console.error("SMOKE_TEST_EMAIL is missing in the env file.");
  process.exit(2);
}

const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const { data, error } = await admin.auth.admin.generateLink({ type: "magiclink", email });
if (error || !data.properties?.email_otp) {
  // The message is Supabase's own; it never contains the keys.
  console.error(`Couldn't make a code: ${error?.message ?? "no code returned"}`);
  process.exit(1);
}
console.log(data.properties.email_otp);
