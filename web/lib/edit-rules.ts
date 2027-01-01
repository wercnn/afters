// Checks for the "Edit" forms (1.8yd). The database checks the same limits (events_title_length, groups_name_length,
// profiles_display_name_length); these run first so a bad value gets a clear message and never reaches it.
import { isValidDateString } from "./upload-rules";

export const EVENT_TITLE_MAX = 80;
export const GROUP_NAME_MAX = 60;
export const DISPLAY_NAME_MAX = 40;

// The trimmed text, or null when it is not a string, is empty after trimming, or is over `max` characters
// (counted as characters, not UTF-16 units, as the database counts them).
// Nothing but whitespace and invisible characters: the same set as the database's text-limit checks (20261226000000_text_limits.sql).
const BLANK = /^[\s\u00A0\u2000-\u200F\u2028-\u202F\u205F-\u2060\u3000\uFEFF]*$/;

export function cleanText(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  if (BLANK.test(v)) return null;
  const text = v.trim();
  const length = [...text].length;
  return length >= 1 && length <= max ? text : null;
}

export function cleanDate(v: unknown): string | null {
  return isValidDateString(v) ? v : null;
}

// The dates an event may have, as the same rule as isValidDateString (2000-01-01 to a year from today), for the date field's min and max.
export function dateRange(now: Date = new Date()): { min: string; max: string } {
  return { min: "2000-01-01", max: new Date(Date.UTC(now.getUTCFullYear() + 1, now.getUTCMonth(), now.getUTCDate())).toISOString().slice(0, 10) };
}

// The form's live count (owner, 1 Jan): counted on the trimmed text, as the server does, and shown only in the last COUNT_FROM_END characters.
export const COUNT_FROM_END = 10;
export const trimmedLength = (v: string): number => [...v.trim()].length;
export const showCount = (length: number, max: number): boolean => length >= max - COUNT_FROM_END;
