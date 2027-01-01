"use client";
// The event's title, date stamp and photo count, with a quiet "Edit" link for the group's owner (1.8yd). Editing turns the
// title and date into a small form in place. `children` is the "Photos by" row, which stays below either way.
import { useEffect, useRef } from "react";
import { Button } from "@/components/button";
import { Message } from "@/components/message";
import { EditForm, useEditing } from "../../edit-form";
import { updateEvent } from "../../edit-actions";
import { EVENT_ACTIONS_ROOM, eventTitleSize } from "@/lib/layout";
import { EVENT_TITLE_MAX } from "@/lib/edit-rules";

export function EventHeading({ eventId, title, date, stamp, long, count, canEdit, range, children }: {
  eventId: string; title: string; date: string; stamp: string; long: string; count: string; canEdit: boolean; range: { min: string; max: string }; children: React.ReactNode;
}) {
  const edit = useEditing();
  const editLink = useRef<HTMLButtonElement>(null);
  // Focus goes back to Edit after Save or Cancel; while "✓ Saved" covers the link it can't take focus, so it does once that is gone.
  useEffect(() => {
    if (edit.refocus && !edit.editing && !edit.saved && document.activeElement === document.body) editLink.current?.focus();
  }, [edit.refocus, edit.editing, edit.saved]);
  return (
    <>
      {edit.editing ? (
        // The name takes the h1's place (same text size) and the date, Save and Cancel take the date row's, so the chips below stay put.
        <EditForm headingClass={eventTitleSize(title)} action={updateEvent.bind(null, eventId)} onDone={() => edit.close(true)} onCancel={() => edit.close()}
          fields={[{ name: "title", label: "Event name", value: title, max: EVENT_TITLE_MAX }, { name: "date", label: "Date", value: date, type: "date", range }]} />
      ) : (
        <h1 data-testid="page-title" className={`break-words ${eventTitleSize(title)}`}>{title}</h1>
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
              {canEdit && (
                // "✓ Saved" sits in the same cell as Edit (the cell is as wide as the wider), so the row never changes.
                <span className="inline-grid">
                  <Button ref={editLink} kind="text" onClick={edit.open} aria-label="Edit event name and date"
                    className={`col-start-1 row-start-1 justify-self-start ${edit.saved ? "invisible" : ""}`}>Edit</Button>
                  {edit.saved && <Message kind="saved" as="div" className="col-start-1 row-start-1 flex min-h-11 items-center justify-self-start whitespace-nowrap">✓ Saved</Message>}
                </span>
              )}
            </div>
          )}
          {children}
        </div>
      </div>
    </>
  );
}
