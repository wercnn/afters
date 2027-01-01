"use client";
// The event's title, date stamp and photo count, with a quiet "Edit" link for the group's owner (1.8yd). Editing turns the
// title and date into a small form in place. `children` is the "Photos by" row, which stays below either way.
import { Button } from "@/components/button";
import { Message } from "@/components/message";
import { EditForm, useEditing } from "../../edit-form";
import { updateEvent } from "../../edit-actions";
import { EVENT_ACTIONS_ROOM, EVENT_TITLE } from "@/lib/layout";
import { EVENT_TITLE_MAX } from "@/lib/edit-rules";

export function EventHeading({ eventId, title, date, stamp, long, count, canEdit, range, children }: {
  eventId: string; title: string; date: string; stamp: string; long: string; count: string; canEdit: boolean; range: { min: string; max: string }; children: React.ReactNode;
}) {
  const edit = useEditing();
  return (
    <>
      {edit.editing ? (
        <EditForm className="max-w-md" action={updateEvent.bind(null, eventId)} onDone={() => edit.close(true)} onCancel={() => edit.close()}
          fields={[{ name: "title", label: "Event name", value: title, max: EVENT_TITLE_MAX }, { name: "date", label: "Date", value: date, type: "date", range }]} />
      ) : (
        <h1 data-testid="page-title" className={`break-words ${EVENT_TITLE} ${title.length > 24 ? "text-[40px]" : "text-[54px]"}`}>{title}</h1>
      )}
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div className={`flex flex-col gap-3 ${EVENT_ACTIONS_ROOM}`}>
          {!edit.editing && (
            <div className="flex flex-wrap items-center gap-3">
              <time dateTime={date} className="bg-ink px-2 font-stamp text-[26px] leading-9 text-stamp">
                <span aria-hidden>{stamp}</span>
                <span className="sr-only">{long}</span>
              </time>
              <span>{count}</span>
              {canEdit && <Button kind="text" autoFocus={edit.refocus} onClick={edit.open} aria-label="Edit event name and date">Edit</Button>}
              {edit.saved && <Message kind="note" as="div" className="font-semibold">✓ Saved</Message>}
            </div>
          )}
          {children}
        </div>
      </div>
    </>
  );
}
