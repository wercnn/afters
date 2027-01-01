// Checks for the "Edit" forms (1.8yd). The database checks the same limits (events_title_length, groups_name_length,
// profiles_display_name_length); these run first so a bad value gets a clear message and never reaches it.
import { isValidDateString } from "./upload-rules";

export const EVENT_TITLE_MAX = 80;
export const GROUP_NAME_MAX = 60;
export const DISPLAY_NAME_MAX = 40;

// The trimmed text, or null when it is not a string, is empty after trimming, or is over `max` characters
// (counted as characters, not UTF-16 units, as the database counts them).
export function cleanText(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  const text = v.trim();
  const length = [...text].length;
  return length >= 1 && length <= max ? text : null;
}

export function cleanDate(v: unknown): string | null {
  return isValidDateString(v) ? v : null;
}
