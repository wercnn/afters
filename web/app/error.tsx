"use client";
// Error page for a failed page load (a database read that errored). Never shows the raw error; the digest
// is logged so it can be matched to the server log. Renders inside the root layout.
import Link from "next/link";
import { useEffect } from "react";

export default function ErrorPage({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => { console.error("page error", error.digest); }, [error]);
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-4 p-[14px] lg:p-7">
      <div role="alert" className="flex flex-col gap-3">
        <h1 className="text-[40px] leading-[1.05] font-bold">Couldn’t load this page just now.</h1>
        <p className="text-ink-2">Something went wrong on our side. Try again in a moment.</p>
      </div>
      <button type="button" onClick={() => retry()} className="btn btn-primary w-full">Try again</button>
      <Link href="/" className="inline-flex min-h-11 items-center underline underline-offset-4">Go home</Link>
    </main>
  );
}
