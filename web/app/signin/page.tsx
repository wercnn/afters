"use client";

// Sign-in with email + 6-digit code (ADR-0007). New users pick a display name once.
// After sign-in the user goes to ?next=<path> (same-origin paths only) or to the home page (/).
import { createBrowserClient } from "@supabase/ssr";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { DoneBanner, ErrorBanner } from "@/components/error-banner";
import { FilmStrip } from "@/components/film-strip";
import { AUTH_ERRORS, friendlyAuthError } from "@/lib/auth-errors";
import { hasName } from "@/lib/page-state";

type Step = "email" | "code" | "name";

// Only same-origin paths. Resolving with URL catches tricks like "//evil.com" and "/\\evil.com".
function safeNext(next: string | null): string | null {
  if (!next) return null;
  try {
    const url = new URL(next, window.location.origin);
    return url.origin === window.location.origin ? url.pathname + url.search + url.hash : null;
  } catch {
    return null;
  }
}

function SignIn() {
  const supabase = useMemo(
    () => createBrowserClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!),
    [],
  );
  const router = useRouter();
  const params = useSearchParams();
  const nextParam = params.get("next");
  // Read once at mount: DoneBanner removes ?done= from the address bar, and the message stays until the next navigation.
  const [signOutFailed] = useState(() => params.get("error") === "signout");
  const [signedOut] = useState(() => params.get("done") === "signed-out");
  const [step, setStep] = useState<Step>("email");
  // True when the code step was opened with "I already have a code", so no email was sent this time.
  const [ownCode, setOwnCode] = useState(false);
  const emailForm = useRef<HTMLFormElement>(null);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Shown (and announced) after "Send a new code" worked; cleared by the next action.
  const [notice, setNotice] = useState<string | null>(null);

  // Keyboard: the code step opens with the code box focused, so typed digits go in (the box is see-through).
  useEffect(() => {
    if (step === "code") document.getElementById("code")?.focus();
  }, [step]);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
    } catch (e) {
      setError(friendlyAuthError(e));
    } finally {
      setBusy(false);
    }
  }

  function finish() {
    router.replace(safeNext(nextParam) ?? "/");
  }

  // Already signed in: go on, unless the name step was never finished (e.g. the code was entered, then the
  // tab closed). Then ask for the name first, or they'd stay "Someone" with no other place to set it.
  useEffect(() => {
    supabase.auth.getUser().then(async ({ data: { user } }) => {
      if (!user) return;
      const { data: profile } = await supabase.from("profiles").select("display_name").eq("id", user.id).maybeSingle();
      if (hasName(profile?.display_name)) router.replace(safeNext(nextParam) ?? "/");
      else setStep("name");
    });
  }, [supabase, router, nextParam]);

  const sendCode = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      const { error } = await supabase.auth.signInWithOtp({ email: email.trim(), options: { shouldCreateUser: true } });
      if (error) throw error;
      setOwnCode(false);
      setStep("code");
    });
  };

  // Go straight to the code boxes without sending an email (e.g. after "email rate limit exceeded", or with a
  // code from `make signin-code`). verifyOtp still checks the code, so this skips nothing but the email.
  const haveCode = () => {
    if (!emailForm.current?.reportValidity()) return;
    setError(null);
    setCode("");
    setOwnCode(true);
    setStep("code");
  };

  const verify = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      const { data, error } = await supabase.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: "email" });
      if (error || !data.user) throw error ?? new Error("Could not sign in");
      // The code is spent and the user is signed in now. If the profile can't be read, treat the name as unknown
      // and show the name step (saving it updates the row), instead of staying here with a used code.
      const { data: profile, error: pErr } = await supabase
        .from("profiles").select("display_name").eq("id", data.user.id).maybeSingle();
      if (!pErr && hasName(profile?.display_name)) finish();
      else setStep("name");
    });
  };

  const saveName = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      const displayName = name.trim();
      if (!displayName) { setError("Please enter a name."); return; }
      const { data: { user }, error: userError } = await supabase.auth.getUser();
      // Only a missing or rejected session means "expired"; a dropped connection is a network error (retry here).
      const expired = !user && (!userError || userError.name === "AuthSessionMissingError"
        || ("status" in userError && (userError.status === 401 || userError.status === 403)));
      if (!user && !expired) throw userError;
      if (!user) {
        setCode("");
        setOwnCode(false);
        setStep("email");
        setError(AUTH_ERRORS.expired);
        return;
      }
      // The sign-up trigger always creates the profile row, so this update finds it.
      const { error } = await supabase.from("profiles").update({ display_name: displayName }).eq("id", user.id);
      if (error) throw error;
      finish();
    });
  };

  const input = "h-12 w-full border-2 border-ink bg-white px-3 text-[19px]";
  const quiet = "btn min-h-11 text-[17px] font-medium";
  const h1 = "text-[40px] leading-[1.05] font-bold";
  const lede = "text-ink-2";

  const resend = () =>
    run(async () => {
      const { error } = await supabase.auth.signInWithOtp({ email: email.trim(), options: { shouldCreateUser: true } });
      if (error) throw error;
      setCode("");
      setOwnCode(false);
      setNotice(`New code sent to ${email.trim()}`);
    });

  // Right under the field, above the buttons, so it is in view without scrolling. The status line is always in the
  // page (hidden from sight when empty), so a screen reader announces the text when it appears.
  const messages = (
    <>
      <p role="status" className={notice ? "text-ink-2" : "sr-only"}>{notice}</p>
      {error && <p role="alert" className="text-red-text">{error}</p>}
    </>
  );

  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-4 pb-6">
      <FilmStrip variant="tilted" blank={3} />
      <div className="flex flex-1 flex-col gap-4 px-4">
        {signedOut && <DoneBanner>You’re signed out.</DoneBanner>}
        {signOutFailed && <ErrorBanner>Couldn’t sign you out. Please try again.</ErrorBanner>}
        {step === "email" && (
          <form ref={emailForm} onSubmit={sendCode} className="flex flex-1 flex-col gap-3">
            <h1 className={h1}>What’s your email?</h1>
            <p className={lede}>We’ll send a 6-digit code. There’s no password to remember.</p>
            <div className="mt-auto flex flex-col gap-2">
              <label htmlFor="email" className="font-semibold">Email</label>
              <input id="email" type="email" required autoComplete="email" placeholder="you@example.com" className={input}
                value={email} onChange={(e) => setEmail(e.target.value)} />
              {messages}
              <button className="btn btn-primary w-full" disabled={busy}>Send me a code</button>
              <button type="button" className={quiet} disabled={busy} onClick={haveCode}>I already have a code</button>
            </div>
          </form>
        )}
        {step === "code" && (
          <form onSubmit={verify} className="flex flex-1 flex-col gap-3">
            <h1 className={h1}>{ownCode ? "Enter your code" : "Check your email"}</h1>
            <p className={lede}>{ownCode ? `Type the 6-digit code for ${email}.` : `We sent a code to ${email}. It can take a minute.`}</p>
            <div className="mt-auto flex flex-col gap-2">
              <label htmlFor="code" className="font-semibold">6-digit code</label>
              <div className="relative focus-within:outline-3 focus-within:outline-offset-2 focus-within:outline-[#2f7bff]">
                <div aria-hidden="true" className="grid grid-cols-6 gap-2">
                  {Array.from({ length: 6 }, (_, i) => (
                    <div key={i} className="flex h-16 items-center justify-center border-2 border-ink bg-white font-stamp text-[40px]">
                      {code[i] ?? ""}
                    </div>
                  ))}
                </div>
                <input id="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" required
                  className="absolute inset-0 h-full w-full opacity-0"
                  value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} />
              </div>
              {messages}
              <button className="btn btn-primary w-full" disabled={busy}>Sign in</button>
              <button type="button" className={quiet} disabled={busy} onClick={resend}>Send a new code</button>
              <button type="button" className={quiet} onClick={() => { setCode(""); setOwnCode(false); setNotice(null); setStep("email"); }}>Use a different email</button>
            </div>
          </form>
        )}
        {step === "name" && (
          <form onSubmit={saveName} className="flex flex-1 flex-col gap-3">
            <h1 className={h1}>What should friends call you?</h1>
            <p className={lede}>This goes next to the photos you upload.</p>
            <div className="mt-auto flex flex-col gap-2">
              <label htmlFor="name" className="font-semibold">Your name</label>
              <input id="name" required maxLength={40} autoComplete="nickname" className={input}
                value={name} onChange={(e) => setName(e.target.value)} />
              {messages}
              <button className="btn btn-primary w-full" disabled={busy}>That’s me</button>
            </div>
          </form>
        )}
      </div>
    </main>
  );
}

export default function SignInPage() {
  return (
    <Suspense>
      <SignIn />
    </Suspense>
  );
}
