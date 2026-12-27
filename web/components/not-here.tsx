// The page for a link that leads nowhere (deleted or unknown event or group, a bad invite link): a heading, one
// line, and a button home. `/` sends a signed-in user to their group, and a signed-out one to sign-in.
import { ButtonLink } from "@/components/button";

export function NotHere({ title = "This page isn’t here", children = "It may have been deleted, or the link is wrong." }: {
  title?: string; children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-4 p-[14px] lg:p-7">
      <h1 className="text-[40px] leading-[1.05] font-bold">{title}</h1>
      <p className="text-ink-2">{children}</p>
      <ButtonLink kind="main" href="/" className="w-full">Go to my photos</ButtonLink>
    </div>
  );
}
