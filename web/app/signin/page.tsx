"use client";

// Sign-in with email + 6-digit code (ADR-0007). New users pick a display name once.
// After sign-in the user goes to ?next=<path> (same-origin paths only) or stays here.
import { createBrowserClient } from "@supabase/ssr";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useMemo, useState, type FormEvent } from "react";

type Step = "email" | "code" | "name" | "done";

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
  const nextParam = useSearchParams().get("next");
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  function finish(displayName: string) {
    setName(displayName);
    const next = safeNext(nextParam);
    if (next) router.push(next);
    else setStep("done");
  }

  const sendCode = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      const { error } = await supabase.auth.signInWithOtp({ email: email.trim(), options: { shouldCreateUser: true } });
      if (error) throw error;
      setStep("code");
    });
  };

  const verify = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      const { data, error } = await supabase.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: "email" });
      if (error || !data.user) throw error ?? new Error("Could not sign in");
      const { data: profile, error: pErr } = await supabase
        .from("profiles").select("display_name").eq("id", data.user.id).single();
      if (pErr) throw pErr;
      if (profile.display_name) finish(profile.display_name);
      else setStep("name");
    });
  };

  const saveName = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      const displayName = name.trim();
      if (!displayName) throw new Error("Please enter a name");
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error("Not signed in");
      const { error } = await supabase.from("profiles").update({ display_name: displayName }).eq("id", user.id);
      if (error) throw error;
      finish(displayName);
    });
  };

  const input = "w-full min-h-11 rounded-lg border border-zinc-300 px-3 py-2 text-base";
  const button = "min-h-11 w-full rounded-lg bg-zinc-900 px-3 py-2 text-white disabled:opacity-50";

  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-4 p-4 sm:p-6">
      <h1 className="text-2xl font-semibold">Sign in</h1>
      {step === "email" && (
        <form onSubmit={sendCode} className="flex flex-col gap-3">
          <label htmlFor="email">Email</label>
          <input id="email" type="email" required autoComplete="email" className={input}
            value={email} onChange={(e) => setEmail(e.target.value)} />
          <button className={button} disabled={busy}>Send me a code</button>
        </form>
      )}
      {step === "code" && (
        <form onSubmit={verify} className="flex flex-col gap-3">
          <label htmlFor="code">We emailed a 6-digit code to {email}</label>
          <input id="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6}
            required className={input} value={code} onChange={(e) => setCode(e.target.value)} />
          <button className={button} disabled={busy}>Sign in</button>
          <button type="button" className="min-h-11 text-sm underline" onClick={() => { setCode(""); setStep("email"); }}>Use a different email</button>
        </form>
      )}
      {step === "name" && (
        <form onSubmit={saveName} className="flex flex-col gap-3">
          <label htmlFor="name">What should friends call you?</label>
          <input id="name" required maxLength={40} autoComplete="nickname" className={input}
            value={name} onChange={(e) => setName(e.target.value)} />
          <button className={button} disabled={busy}>Continue</button>
        </form>
      )}
      {step === "done" && <p role="status">Signed in as {name}</p>}
      {error && <p role="alert" className="text-red-600">{error}</p>}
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
