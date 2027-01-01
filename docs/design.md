# Design

Purpose: how Afters looks and behaves on screen, so every new page matches. The style is called **contact sheet**: a night out, printed as film.

Reference screens (drawn sample people, not real photos):
- [Event page, desktop and phone](design/event-page.jpg)
- [Phone: menu, uploading, viewer, empty event, download states](design/phone-screens.jpg)
- [Phone: invite, sign-in, code, name, new group](design/joining-screens.jpg)
- [Desktop: viewer and uploading](design/desktop-screens.jpg)

Where the pictures and this page disagree, this page wins.

## Principles
1. Photos come first. The interface is flat, square and quiet around them.
2. Character comes from five things only: big condensed type, film strips, orange date stamps, red buttons, and the red pen circle.
3. Phone first (390 px), used one-handed. Then desktop.
4. One theme. Light grey "light table" everywhere, black in the photo viewer. No dark mode for now: remove the `prefers-color-scheme` block.

## Tokens
Define these once in `web/app/globals.css` under Tailwind's `@theme`, and use the names, never raw hex values, in components.

| Token | Value | Use |
|---|---|---|
| `table` | `#e6ebec` | page background |
| `table-2` | `#d5dcde` | sidebar, inactive chips |
| `rule` | `#b9c2c5` | thin lines, progress track |
| `ink` | `#121110` | text, film, selected event, outlines |
| `ink-2` | `#4d5356` | secondary text on `table` and `table-2` |
| `frame` | `#2c2a28` | a photo that isn't ready yet |
| `red` | `#c4141f` | primary button, progress |
| `red-text` | `#a50f19` | error text on `table` |
| `pen` | `#ff4650` | the hand-drawn circle, on dark only |
| `stamp` | `#ffae57` | date stamps, on `ink` or a photo only |
| `frame-no` | `#f0b45a` | frame numbers, on `ink` only |

## Type
Load with `next/font/google`, replacing Geist.
- **Barlow Condensed** 500, 600, 700 for everything. It is narrow, so sizes run larger than usual: body 19 px, secondary 17 px, never below 14 px.
- **VT323** for date stamps and the sign-in code only.

| Text | Phone | Desktop |
|---|---|---|
| Event title | 54 px, 700, line height 1 | 72 px |
| Page title (sign-in, uploading) | 46 to 52 px, 700 | same |
| Section heading | 26 to 32 px, 700 | same |
| Buttons, names | 19 px, 600 | same |

Long event titles (up to 80 characters) wrap onto more lines. Drop to 40 px on phone when a title is over 24 characters. Never cut a title off in the header; one line with an ellipsis is fine in chips and the sidebar.

## Shape and spacing
- Square corners everywhere. No shadows, except under a panel floating over the page.
- Page padding: 14 px on phone, 28 px on desktop. Gap between controls: 8 px.
- Buttons are 48 px high. Every touch target is at least 44 px.
- Primary button: `red` with white text. Secondary: 2 px `ink` outline, no fill. One primary per view.
- Focus: 3 px `#2f7bff` outline, 2 px offset. Always visible with the keyboard.
- Buttons: every button and button-styled link comes from `web/components/button.tsx` (`Button`, `ButtonLink`, `buttonClass`, and `SubmitButton` for forms with a `kind`). The look comes from `kind`; `className` is for layout only (width, margin, self-alignment, order). Kinds: `main` (the one red action), `secondary` (outlined), `quiet` (plain text action in a form flow, sign-in), `text` (underlined: Sign out, Go home), `action` (bold text with an icon: Invite friends), `icon` (44 px icon-only: close, menu), `onDark`, `onDarkSave`, `onDarkOutline` and `onDarkIcon` (the photo viewer's white, white-bordered, outlined and square icon buttons on the dark background), `tileWhite` (Retry on a dark photo tile), `secondaryFilled` (outlined with a paper fill, the upload pill), `barLink` (centred underlined link in the action bar), `underlined` (Select, Cancel), `danger` (Delete event) and `subtle` (+ I was there too), and `bare` (no styling; the exception, for things that aren't styled as buttons, like the nav's event rows, photo tiles and the Photos-by squares). Lint enforces it (`web/eslint-rules/use-shared-button.mjs`, 1.8xb2): a plain `<button>` or a hand-written `btn` class anywhere else in `app/` or `components/` is an error; if no kind fits, add one in `button.tsx`. A button whose look depends on state picks its kind by state (the viewer's Save to phone: `onDark` when ready, else `onDarkSave`; the bar's is always `secondary`). Plain links in running text stay `Link`.
- Messages: banners and page-level status or error lines come from `web/components/message.tsx`, and every new one uses it (`Message`, 1.8xc). The look and the ARIA role come from `kind`; `className` is for layout only. Kinds: `error` (red, `role="alert"`), `done` (the ink-bordered banner, e.g. "Event deleted"), `note` (grey `ink-2` line), `hidden` (read out, not shown) and `block` (a whole "couldn’t load" block that keeps its own colours). `clearParam="error"` or `"done"` removes that URL param once the message shows, so a reload or Back doesn't show it again. `as="div"` when it wraps more than text. The event page's notes, the uploader and the invite link move over in a later PR.
- Confirmations: the "are you sure" flows (Delete photo in the viewer, Delete event, the sign-out warning while uploads run, and Remove / Leave in the Group settings member list, whose Keep and Stay buttons and Escape are off while the request runs) share `web/components/confirm.tsx`: `useConfirm` owns the asking state, the optional timeout (4 s for sign-out) and focus returning to the asker after "Keep it", and `KeepItButton` is the shared "Keep it". Each screen keeps its own words and layout.
- Icons: simple inline SVG strokes. No icon library, no emoji.

## Film strips
Used in the photo grid, the empty event, invite and sign-in pages, and the viewer.
- A strip is an `ink` band holding one row of photos: 3 on phone, 5 on wide desktop (4 when there's less room). 6 px between photos, 8 px between strips.
- Sprocket holes run along the top and bottom: 9 px wide and 8 px high in `table`, repeating every 19 px.
- The frame number sits under each photo in `frame-no`. Number by upload order, oldest is 1, so numbers don't shift when new photos arrive. The newest photo is still shown first.
- Holes are decoration: draw them with a CSS gradient and hide them from screen readers.
- On invite and sign-in pages the strip is tilted by 2 degrees. People who haven't joined must never see the group's photos, so use blank frames there. The sign-in strip is one row of three frames, so the code step, its error and "Use a different email" fit in 1280x800 and 390x844 without scrolling.
- A page that leads nowhere (deleted or wrong link, bad invite) uses `NotHere`: big heading, one grey line, a full-width red "Go to my photos" button.

**Keep this easy to change.** The owner may drop the strips from the grid later. All strip markup lives in one `FilmStrip` component, and one constant, `FILM_GRID` in `web/lib/config.ts`, switches the grid between strips and a plain grid (square photos, 4 px gaps, no numbers). No other file may draw holes or frame numbers.

## Layout
**Desktop (from 1024 px):** a permanent 256 px sidebar on `table-2`, with content beside it. From top to bottom:
- group name
- "New event" (primary button)
- all events, newest first: title, then date and photo count; the current one is white on `ink`
- pinned to the bottom: member count and "Invite friends"

**Phone and tablet:** a 56 px top bar (menu button, group name, your initials), and nothing else. It stays at the top while the page scrolls, with a hairline under it (owner pick, 27 Dec), so the menu is always one tap away. The event chips row was removed by owner choice, so the menu is the only event list on phone (New event, events, members, Invite friends). The menu button slides in the same sidebar, 312 px wide, over a dark overlay. It closes with its button, Escape or a tap outside, and focus returns to the menu button.

**Phone or computer (1.8w, ADR-0023):** saving follows the device, not the width: an iPhone or iPad (a sideways iPad too) saves into Photos, Android downloads (`Download (6)`, ending on a ✓), a computer at any window width gets the computer download. Layout still follows width. A download is never called "Saved"; an iPhone that falls back to downloading says so on the Select row: "They went to Files, not Photos. This browser can’t save to Photos."

**Pinned bar (phone):** one row (owner pick, 27 Dec, 1.6lb): a square red "+" for Upload and the wide "Save N photos to your phone" (ADR-0023), whatever is selected, so the buttons never move when a name is tapped. There is no zip on a phone. Since 1.8yc (owner, 1 Jan, ADR-0024 amendment) the button is the computer's button: `Save (20)` with the phone icon on an iPhone or iPad, `Download (20)` with the arrow on Android, no names and no "photos" (screen readers get "Save 20 photos to your phone", "Save Mia’s 12 photos"). It fills the bar's width, so it never changes size, and its words never change while it works: a fill grows behind them, exact, then completes and fades and the icon is a ✓ for 3 s. A batch that needs another tap reads `Save (31–60)`. Nothing is remembered as saved (owner, 1 Jan): pressing always saves what is shown or ticked. Problems are a short line on the Select row, left of Select, never in the button, so the bar never changes height. One tap fetches the photos and opens the share sheet; if fetching took longer than Safari allows after a tap, the line says "Tap Save to open the share sheet." for one more tap. In Select mode nothing is fetched while ticking, there is no "N selected" line (the button carries the count: `Save (3)`; with none ticked a greyed-out `Save (0)`), and after saving the ticks clear and Select mode ends. The bar is at the bottom, above the safe area (`env(safe-area-inset-bottom)`). The page leaves room below its last item for the bar's real height (the bar sets `--event-bar-h`, read by `EVENT_MAIN` and the Delete event panel's scroll margin), so nothing is hidden behind it whatever state the bar is in.

### Loading (1.8l)
While a page loads, its Suspense fallback is a placeholder that sits exactly where the loaded page will: the same sidebar (group name, New event, event rows, footer) or 56 px top bar, and in the content area the same title size, meta rows, action bar, Select row, `FilmStrip` blank frames, form fields or member rows. It is built from the real components and from the class strings in `web/lib/layout.ts` (shared with the real pages), with every bar one line high (`1lh`) in the text it stands in for, so the two can't drift apart. It has no text, is `aria-hidden`, and the content area has `aria-busy="true"`. It is static (no animation). It guesses the common case (several uploaders, so the "Photos by" row is shown; an event that already has photos); a page that differs shifts a little when it loads. `web/e2e/loading.spec.ts` compares the placeholder with the loaded page (sidebar or top bar, title, first frame) to within 8 px.

## Event page
1. Title.
2. Date stamp (`26 NOV ’26`: day, month as three capitals, two-digit year; owner pick 5A) in `stamp` on `ink`, then "48 photos from 5 people". Give the stamp a readable date for screen readers.
3. "Photos by" (1.8o): one row of 44 px squares, the people and the filter in one (see "Person albums"). There is no separate "Who was there" row.
4. At the end of that row, a quiet text link, "+ I was there too", only for someone who has no photos here and hasn't marked themselves. If they marked themselves, "I wasn't there" in the same quiet style. There is no big attendance button.
5. "Upload photos" and the one download button.
6. The grid. The page's one flex gap is the only space between the header and the "Select" row.

### Photo states
| State | What to show |
|---|---|
| Processing | `frame` tile, spinner, "Processing" |
| Failed (also a ready photo with no thumbnail) | `frame` tile with the red pen circle, "Failed", "Retry" |
| Stuck (about 2 minutes) | `frame` tile, "Taking a while", "Try again" |
| Near-duplicate | not shown |
| No photos | three blank frames, "Nobody’s developed this one", one line inviting the first upload |

### Uploading
Full screen on phone, a 400 px panel at the bottom right on desktop. Overall progress bar on top, then one row per file: small preview, file name, and its state: progress, "Done", "Skipped, already uploaded", or "Failed" with "Retry". Videos are listed as "Not added, photos only". HEIC previews may not work in every browser, so fall back to a grey square.

### Photo viewer
Black page, photo as large as fits without cropping, sprocket holes above and below. Shows its position ("9 of 48"), who uploaded it and the time taken if known. "Download photo" is the white button. "Delete photo" appears only on your own photos and becomes "Really delete?" with "Keep it" beside it. Left and right arrow keys work, and on a phone a horizontal swipe of 50 px or more moves between photos. Back and Escape close it. Focus moves to "Really delete?" when it appears and back to "Delete photo" after Keep it. On an iPhone or iPad the button is "Save to phone" (on Android "Download photo"): one tap opens the share sheet for that photo ("Save Image" puts it in Photos; a plain download lands in Files on an iPhone, owner 27 Dec), then it reads "✓ Saved". Computers keep "Download photo".

### Download button (1.8o)

On a phone this is "Save to phone" (ADR-0023): the same scope (everyone, one person, or the ticked photos), straight to Photos through the share sheet in batches of about 150 MB, plain downloads where the share sheet can't take files. The rest is for computers (ADR-0024).
One button in the action bar, on the same row as "Photos by" (right-aligned). It scrolls away with the header (it stuck until 1.8yf, when the owner found its box covering the photos). It says what you will get and follows what is shown:
- The label is short: "Download (46)" (everyone), "Download (12)" (a person), "Download (3)" (the ticked photos in Select mode). Exactly one photo, in any of these, is "Download (1)": a plain link to the original, never a zip. Screen readers get the full meaning ("Download 46 photos", "Download Mia’s 12 photos", "Download 3 ticked photos"). The viewer's computer button reads "Download photo". The button never changes width (it is sized for "Download (888)").
- Press: if the zip is ready the download starts at once. Otherwise the button is disabled, keeps its words, and a light fill grows behind them on an estimate (never finishing by itself). When the zip is ready the fill completes, the download starts by itself and the arrow becomes a ✓ for 3 seconds, then the arrow is back. Pressing again at any time gets the same file. Changing the person or the ticks resets the button.
- Messages (shared `Message`): "The zip didn’t finish. Your photos are fine." (failed; the button stays, pressing again retries), "Taking a while. Your photos are fine.", "Couldn’t start that download. Please try again." Over 500 for a person or the ticked photos: a disabled "Download (612)" and "Too many to zip at once (500 max). Use Select." Everyone has no cap.
- No "Make a new zip", "Made 14:05", "Save N photos (zip)", "Choose again" or stale-zip note: a newer photo simply makes the next press build a new zip. On a computer, Select mode has no bottom bar: the top bar's button and "Cancel" are all there is. The button follows the ticks, and with nothing ticked it is a disabled "Download (0)". Phones keep their bottom Select bar.

### Select photos
"Select" sits above the grid as a quiet text button. In Select mode a ticked photo gets a pen-red frame and a filled tick in its top-right corner; an unticked one shows an empty ring. On a computer there is no bottom bar: the top button follows the ticks ("Download (N)", or the disabled "Download (0)" with none ticked) and "Cancel" replaces "Select". On a phone the Select bar replaces the bottom action bar (the action bar is hidden, since its two rows are taller than the Select bar) and shows Save N photos and Cancel.

### Person albums
"Photos by" (1.8o, owner's pick 3A): a label, then 44 px square buttons with a 2 px ink border: "Everyone N", then one per person (their initials and photo count, the full name as `title` and accessible label, "(you)" for the signed-in user, who comes first). The selected one is filled ink with its count in the `stamp` colour (`aria-current`). Each is a link to `?by=…`. Someone who marked "I was there" but has no photos gets a dashed square with 0 that does nothing (`aria-disabled`, "<name> was there, no photos"). The row wraps on a phone, and "+ I was there too" ends it.

### Edit links (1.8yda, 1.8ydb, 1.8ydc)
Names and dates are changed in place, never on a separate page. The link is a quiet underlined `text` button reading "Edit" (its accessible name says what: "Edit event name and date", "Edit group name"; your own name's is "Change name", in the "you" menu). On the event page it follows the date stamp and photo count, for the group's owner only. The group's name is edited on the Group settings page (owner only, see below), not in the sidebar, and your own name's link is "Change name" (everyone, for their own name), in the "you" menu (1.8yg, see "Your menu"), no longer in the sidebar footer. Its accessible name is its visible text. Pressing it swaps the title and date row for a form that changes nothing else on the page (1.8ydc): the name is typed in a field with the title's own font, size and weight (it wraps like the title), and the date field, a red Save and an underlined Cancel sit on the date row; the chips below stay within a few pixels. The "Event name" and "Date" labels are hidden from sight but linked for screen readers. Forms on the Group settings page and in the "you" panel keep visible labels above a full-width field. A character count (`12/40`) shows only in the last 10 characters of the limit, counted on the trimmed text as the server does, red when over; a hidden "Up to N characters" line, linked with `aria-describedby`, always gives the limit. Escape is Cancel and focus goes back to Edit. After saving the event or the group name, "✓ Saved" (`Message kind="saved"`) takes the place of the Edit link for 3 s, in the same spot on phones and computers (the row never changes size), then Edit comes back and takes focus. The "you" panel's form closes and shows the new name.

### Group settings (1.8yha)
Each thing's settings live in one place: an event's on the event page, yours behind your initials, the group's on the Group settings page. A gear icon button beside the group name (sidebar and phone menu, every member) opens it. Its accessible name is "Group settings" (a tooltip on a laptop); on the page it is current (black background, white icon, `aria-current="page"`), and on a phone tapping it closes the menu and then navigates, like the event links. The page (`/groups/<id>/settings`) has the title "Group settings" and three sections: "Name" (the name, with Edit for the owner only, the form opening in place), "N members" (badge, name, "that’s you", "(owner)", and a quiet text button at the right: "Remove" on every other row for the owner, "Leave" on your own row for everyone but the owner) and "Invite" (Copy invite link, and for the owner only a quiet text button "New link" at its right). New link asks in place: "Make a new invite link?", "The old link stops working. People already in the group stay.", a red "Make new link" and a "Keep" (Escape and Keep back out, and both are disabled while it works; focus returns to New link). On success the row shows "✓ New link made" for 3 s where New link was; Copy invite link and the sidebar's Invite friends then copy the new link. A refusal shows a message in the question, and asking again starts clean. Pressing Remove or Leave turns that row into a question (the confirm pattern; Escape and the grey button back out, and focus returns to the button): "Remove <name> from <group>?" with "Their photos stay. They can come back only with an invite link.", a red "Remove" and a "Keep"; or "Leave <group>?" with "Your photos stay in the group unless you delete them first. You’ll need a new invite to come back.", a red "Leave group" and a "Stay". Leaving goes to the home page. A refused or failed attempt shows a message in the row. The group page keeps only New event, and the sidebar footer ("N members", Invite friends) stays. Below those, the owner alone sees "Delete group" (the red outlined `danger` button, like Delete event). It opens in place: "Delete this group?", "This deletes “<group>” for everyone: N events and M photos. It can’t be undone.", a field "Type the group name to confirm", a red "Delete group" (disabled until the name matches, exact, outer spaces ignored) and "Keep it". A wrong name, a refusal (no longer the owner) or a failure shows a message on the page. Done, it goes home with "Group deleted, with all its events and photos."

### Your menu (1.8yg)
Your initials (a black square, white letters) are a button, "Your account", at the top right: in the phone top bar, and from 1024 px at the top right of the page's main area (titles leave room with `lg:pr-14`). It opens a small panel under the button (about 240 px, a border, the page background and a hard 3 px shadow): your name (bold) and email, a hairline, "Change name" (the edit form in place, with Save and Cancel) and "Sign out" (warns first if uploads are running). Escape, a tap outside and, on a phone, Back close it; focus moves in and comes back to the button. While it is open the page behind does not scroll, and Back closes it on a laptop too (it uses the shared full-screen helper). The backdrop and panel are drawn on top of everything, including the upload pill and panel. The group menu's footer is one row: the member count left, "Invite friends" right.

## Words
- Plain, short and a bit dry. Sentence case. Say what happened and what to do next.
- Buttons say what they do: "Upload photos", not "Submit".
- One joke per screen at most, and never in an error message.

## In the pictures, but don't build
The app has no data for these, so don't invent it:
- "Tom invited you": invite links belong to the group, not a person. Use "Join The Regulars".
- Friend and event counts on the invite page: nothing but the group name is shown before joining.
- Zip progress ("31 of 48") and zip size.
- "New photos since the last zip", unless it is simple to work out from data the page already loads.

## Leave room for later
- People tab: next to the event title area. The red pen circle can then also mean "you're in this one".
- Awards recap (3.4) and share card (3.5): each award is a print with a white border and a date stamp.

## Never
Rounded cards, pill buttons, gradients, soft shadows, cream backgrounds, purple, emoji as icons, dark mode, a second accent colour, text over people's faces, or UI libraries beyond Tailwind.

## Accessibility
- Text contrast at least 4.5:1. `stamp`, `frame-no` and `pen` are only for dark backgrounds.
- Never show a state by colour alone; the circle always comes with the word "Failed".
- Turn off the spinner and slide-in animation for `prefers-reduced-motion`.
- No sideways page scroll at 360 px.
- Status messages ("New code sent to …", "Invite link copied") are `role="status"` regions next to the control, never inside a button. If copying fails, the link is shown in a selected read-only field.
- Menu buttons say whether they are open (`aria-expanded`); decorative initials badges are hidden from screen readers.
- On desktop the upload panel does not cover the Upload photos and download buttons, except on very short windows (under about 500 px), where its 300 px minimum height can still overlap them.

## Sound and motion
- Sound only after a tap, never on load or in the background. It is short (under 0.5 s) and quiet.
- Only for moments that matter. Today there is one: Invite friends (a digicam shutter with a white flash over the sidebar or menu, `playCue("copy")` in `web/lib/sound.ts`, generated with Web Audio, no audio files). It plays after a copy on a computer, and as the share sheet opens on a phone (phones never copy; owner, 27 Dec). A failed share that copies instead doesn't play it twice; a cancelled sheet has already played it.
- Never the only feedback: the "Link copied" label and the status line carry the message. Never for errors or deletes; each invite plays it once.
- A mute switch comes before a second sound is added.
- Motion respects reduced motion: no flash then (the sound still plays); the global reduced-motion rule also stops other animations.
- Browsers without audio, or that refuse it, stay silent; the cue never throws.

## App rules (1.8xe)
Reviewers check every PR against these (owner decision B, 27 Dec). A PR that breaks one is CHANGES, unless the owner agreed to the exception.
1. **Save** means into Photos; **Download** means a file. A plain download never says "Saved"; it says "Download started".
2. How photos are kept is decided by the **device** (`lib/device.ts`, through `ByDevice`), never by the window width. Layout follows width.
3. Every button comes from `components/button.tsx` (lint enforces it), every banner or status/error line from `components/message.tsx`, and every "are you sure" from `components/confirm.tsx`. If none fits, add a kind there rather than a one-off. Until 1.8xc2, the notes in the action bar, Select bar, uploader and invite link are still plain lines; that's planned, not a breach.
4. A button keeps its words while it runs; a fill behind them shows the progress (computers: an estimate; phones: exact). Nothing moves or changes height while it runs.
5. The result shows where the action happened (owner pick A): a ✓ in the button for 3 s (a computer's or phone's download/save button), then everything goes back to normal, ticks cleared and Select ended (owner, 1 Jan, on both devices), a problem as a short line on the Select row, never in the button (1.8yc). A finished action ends the mode it started: 3 s after the ✓ the ticks clear and Select ends, on phones and computers alike (no exception since 1 Jan). Only on success: after a problem or a cancel the ticks stay, so the person can retry.
6. No photo is fetched, zipped or uploaded before the person asks: nothing happens on a tick, and photos aren't fetched ahead. (Next's page prefetch for links is fine.)
7. A double tap has one effect: action forms use `SubmitButton`, and client actions ignore a press while busy.
8. Who may see or change something is checked by the server and the database (RLS), not only by what the UI shows.
9. Anything that can go out of date (a zip, counts, a cached list) is rebuilt or says it is stale, and never includes a deleted photo.
10. Tests follow what a person does, in order (tick, untick, save, carry on), on the device it is about (`IPHONE` / `ANDROID` in `e2e/helpers.ts` for phones), not one state at a time.

## Related decisions
- ADR-0001 (stack: Next.js and Tailwind)
- ADR-0014, ADR-0017, ADR-0018 (upload, viewing and retry, download-all behaviour, which this design doesn't change)
