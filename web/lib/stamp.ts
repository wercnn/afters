const SHORT = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

// "2026-12-05" -> stamp "05 DEC ’26" (the day keeps its zero, like a camera's date print) and long "5 December 2026" (for screen readers).
// From the YYYY-MM-DD string, so no timezone can shift the day.
export function stampDate(date: string) {
  const [y, m, d] = date.split("-");
  return { stamp: `${d} ${SHORT[Number(m) - 1]} ’${y.slice(2)}`, long: `${Number(d)} ${LONG[Number(m) - 1]} ${y}` };
}
