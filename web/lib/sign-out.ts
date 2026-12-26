// The decision behind Sign out, kept pure so it can be tested. A global sign-out revokes the session on the server and
// keeps the local session if that fails; then the local-only sign-out clears the cookies without any network call.
type Failed = { error: unknown };
export type SignOutClient = { auth: { signOut: (o?: { scope: "global" | "local" }) => Promise<Failed | { error: null }> } };

export async function signOutTarget(supabase: SignOutClient): Promise<string> {
  const first = await supabase.auth.signOut().catch((error: unknown) => ({ error }));
  if (!first.error) return "/signin?done=signed-out";
  const local = await supabase.auth.signOut({ scope: "local" }).catch((error: unknown) => ({ error }));
  return local.error ? "/signin?error=signout" : "/signin?done=signed-out";
}
