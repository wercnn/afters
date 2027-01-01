// Class strings the real pages and their loading placeholders share (app/page-skeletons.tsx), so the two can't
// drift apart: change a size here and both move. Plain strings, no "use client", so server and client files import it.

// Group shell (sidebar on desktop, top bar on phone).
export const SHELL_ROOT = "flex min-h-full flex-1 flex-col lg:flex-row";
export const SIDEBAR_ASIDE = "hidden w-64 shrink-0 bg-table-2 lg:sticky lg:top-0 lg:block lg:h-screen";
export const SIDEBAR_BODY = "flex h-full flex-col gap-4 p-3.5";
export const SIDEBAR_NAME = "text-3xl font-bold leading-tight";
export const SIDEBAR_FOOTER = "flex flex-col gap-2 border-t border-rule pt-3 text-[17px]";
export const NAV_ROW = "flex min-h-11 flex-col justify-center px-3 py-2 leading-tight";
export const NAV_ROW_TITLE = "text-xl font-semibold";
export const NAV_ROW_SUBTITLE = "text-[17px]";
export const TOPBAR = "flex h-14 items-center gap-2 px-1.5 pr-3.5";
// The phone top bar stays at the top while the page scrolls (1.8u, owner pick 27 Dec): the Google app on iOS 26 can
// leave a reloaded page scrolled 60 px down where it can't be dragged back, and the menu button must stay reachable.
// Above the page and its bottom bars, below the viewer (z-10), the uploader (z-30) and the menu (z-50).
export const TOPBAR_PIN = "sticky top-[env(safe-area-inset-top,0px)] z-[7] border-b border-rule bg-table";
export const TOPBAR_NAME = "text-xl font-semibold";

// Event page.
export const EVENT_MAIN = "mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 p-[14px] pb-[calc(var(--event-bar-h,140px)+16px)] lg:p-7";
export const EVENT_TITLE = "font-bold leading-none lg:pr-14 lg:text-[72px]"; // lg:pr-14: room for the "you" button at the top right
export const EVENT_ACTIONS_BAR =
  "fixed inset-x-0 bottom-0 z-[5] flex flex-wrap items-center gap-2 border-t border-rule bg-table pl-[calc(14px+env(safe-area-inset-left,0px))] pr-[calc(14px+env(safe-area-inset-right,0px))] pt-[14px] pb-[calc(14px+env(safe-area-inset-bottom))] lg:static lg:border-0 lg:bg-transparent lg:p-0";
// A computer's bar (ADR-0024) is a direct child of <main>, in a wrapper. It does not stick (owner, 1 Jan: a stuck bar
// carried its box over the photos), so it scrolls away with the header. From 1024 px it sits on the "Photos by" row,
// right-aligned: the wrapper is zero-height, the bar hangs above it (bottom-4, so the buttons' bottom edge is the chips'),
// and the left block of the header leaves room for it (EVENT_ACTIONS_ROOM). Below that it is a plain row.
export const EVENT_ACTIONS_WRAP = "relative z-[5] lg:-mb-6 lg:h-0 lg:self-stretch";
export const EVENT_ACTIONS_COMPUTER =
  "flex flex-wrap items-center justify-end gap-2 bg-table py-2 lg:absolute lg:right-0 lg:bottom-4 lg:h-16 lg:flex-nowrap";
// Before the page knows the device (server render): a phone-sized window gets the fixed bottom bar, a wide one the computer's.
export const EVENT_ACTIONS_WRAP_PRE = `contents lg:block lg:relative lg:z-[5] lg:-mb-6 lg:h-0 lg:self-stretch`;
export const EVENT_ACTIONS_BAR_PRE = EVENT_ACTIONS_BAR.replace("lg:static lg:border-0 lg:bg-transparent lg:p-0", "lg:absolute lg:left-auto lg:right-0 lg:bottom-4 lg:h-16 lg:flex-nowrap lg:justify-end lg:border-0 lg:px-0 lg:py-2");
// Room the header's left block leaves for the bar: Upload + 8 + "Download (888)" (the download button is sized for a
// 3-digit count, so it never changes width) + a 24 px gap, measured in the real font and rounded up (measured: Upload 164 + 8 + Download 179 + 24 = 375). Nothing is measured
// at run time, so the chips never re-wrap when a button changes.
export const EVENT_ACTIONS_ROOM = "lg:pr-[380px]";
export const EVENT_UPLOAD_SKELETON_W = "lg:w-[164px]";
export const EVENT_DOWNLOAD_SKELETON_W = "lg:w-[179px]";
export const SELECT_ROW = "mb-2 flex min-h-11 flex-wrap items-center justify-between gap-x-4";

// Group page and home.
export const GROUP_MAIN = "mx-auto flex w-full max-w-2xl flex-1 flex-col gap-8 p-[14px] lg:p-7";
export const PAGE_TITLE = "text-[46px] leading-[1.05] font-bold lg:pr-14";
export const MEMBERS_HEADING = "text-[28px] leading-tight font-bold";
export const MEMBER_ROW = "flex items-center gap-3 border-b border-rule py-2";
export const MEMBER_BADGE = "flex size-9 shrink-0 items-center justify-center";
export const FIELD = "h-12 w-full border-2 border-ink bg-white px-3 text-[19px] font-medium";
export const FIELD_INLINE = "h-12 min-w-0 border-2 border-ink bg-white px-3 text-[19px] font-medium"; // a field on a row with buttons
// The event title's size, shared by the h1 and the edit field so opening the form changes nothing (40 px for a long title on a phone, 72 px on a computer).
export const eventTitleSize = (title: string) => `${EVENT_TITLE} ${title.length > 24 ? "text-[40px]" : "text-[54px]"}`;
export const HOME_MAIN = "mx-auto flex w-full max-w-md flex-1 flex-col gap-4 pb-6";
export const HOME_TITLE = "text-[40px] leading-[1.05] font-bold";
