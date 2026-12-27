"use client";
// "Photos by" (1.8o, design pick 3A): one row of 44 px squares that is both "who was there" and the person filter.
// Everyone, then each person (initials and photo count). The selected one is filled in ink. Each is a link to
// `?by=…`, so the filter lives in the address and works without JavaScript; with it, a tap switches at once (1.8qa,
// use-filter.ts). Someone who marked "I was there" but has
// no photos here gets a dashed square that does nothing. The attendance control ends the row.
import { Button, ButtonLink } from "@/components/button";
import { SubmitButton } from "@/components/submit-button";
import { byParam, eventPath } from "@/lib/selection";
import { showFilter, useFilter } from "./use-filter";

export type Person = { id: string; name: string };

const initials = (name: string) => {
  const [a = "", b = ""] = Array.from(name.trim());
  return a.toUpperCase() + b;
};
const plural = (n: number) => `${n} ${n === 1 ? "photo" : "photos"}`;
const square = "inline-flex h-11 min-w-11 items-center justify-center gap-2 border-2 border-ink px-3 text-[17px] font-bold";

export function PeopleFilter({ eventId, people, counts, total, currentUserId, uploaderIds, offerAttendance, marked, setAttendance }: {
  eventId: string; people: Person[]; counts: Record<string, number>; total: number; currentUserId: string;
  uploaderIds: string[]; offerAttendance: boolean; marked: boolean; setAttendance: () => Promise<void>;
}) {
  const filterId = useFilter(currentUserId, uploaderIds);
  // The signed-in user first, then the others in the order they arrived.
  const ordered = [...people.filter((p) => p.id === currentUserId), ...people.filter((p) => p.id !== currentUserId)];
  const item = (current: boolean) => `${square} ${current ? "bg-ink text-white" : "bg-table text-ink hover:bg-table-2"}`;
  const count = (current: boolean) => `font-medium ${current ? "text-stamp" : "text-ink-2"}`;
  return (
    <div role="group" aria-label="Photos by" className="flex flex-wrap items-center gap-2">
      <span aria-hidden className="text-ink-2">Photos by</span>
      <ButtonLink kind="bare" href={eventPath(eventId, null)} onClick={(e) => showFilter(e, eventId, null)} aria-current={filterId === null ? "true" : undefined}
        aria-label={`Everyone, ${plural(total)}`} className={item(filterId === null)}>
        <span aria-hidden>Everyone</span><span aria-hidden className={count(filterId === null)}>{total}</span>
      </ButtonLink>
      {ordered.map((person) => {
        const n = counts[person.id] ?? 0;
        const you = person.id === currentUserId;
        const full = `${person.name}${you ? " (you)" : ""}`;
        if (n === 0) {
          return (
            <Button kind="bare" key={person.id} aria-disabled="true" title={`${person.name} was there, no photos`}
              aria-label={`${person.name} was there, no photos`}
              className={`${square} cursor-default border-dashed bg-table text-ink-2`}>
              <span aria-hidden>{initials(person.name)}</span><span aria-hidden className="font-medium">0</span>
            </Button>
          );
        }
        const current = filterId === person.id;
        return (
          <ButtonLink kind="bare" key={person.id} href={eventPath(eventId, byParam(person.id, currentUserId))} title={full}
            onClick={(e) => showFilter(e, eventId, byParam(person.id, currentUserId))}
            aria-current={current ? "true" : undefined} aria-label={`${full}, ${plural(n)}`} className={item(current)}>
            <span aria-hidden>{initials(person.name)}</span><span aria-hidden className={count(current)}>{n}</span>
          </ButtonLink>
        );
      })}
      {offerAttendance && (
        <form action={setAttendance}>
          <SubmitButton kind="subtle">
            {marked ? "I wasn't there" : "+ I was there too"}
          </SubmitButton>
        </form>
      )}
    </div>
  );
}
