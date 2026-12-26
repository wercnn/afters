// notFound() and unknown URLs (a deleted event, a wrong id, a group you aren't in) render this, in the app's look.
import { NotHere } from "@/components/not-here";

export default function NotFound() {
  return <main className="mx-auto flex w-full max-w-md flex-1 flex-col"><NotHere /></main>;
}
