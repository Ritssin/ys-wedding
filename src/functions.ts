export const FUNCTIONS = [
  {
    id: "mehendi",
    label: "Mehendi",
    when: "Thursday 10 December · 12:00 PM onwards",
    venue: "Udman Hotel, Gurugram",
  },
  {
    id: "haldi",
    label: "Haldi",
    when: "Sunday 13 December · 11:30 AM",
    venue: "Hotel Turyaa",
  },
  {
    id: "sangeet",
    label: "Sundowner Sangeet & Dinner",
    when: "Sunday 13 December · 6:00 PM",
    venue: "The Royal Palms",
  },
  {
    id: "chandan",
    label: "Chandan Ceremony",
    when: "Monday 14 December · 11:00 AM",
    venue: "Hotel Turyaa",
  },
  {
    id: "baraat",
    label: "Ghurchadi & Baraat",
    when: "Monday 14 December · 3:00 PM",
    venue: "The Royal Palms",
  },
  {
    id: "varmala",
    label: "Varmala",
    when: "Monday 14 December · 5:30 PM",
    venue: "The Royal Palms",
  },
  {
    id: "pheras",
    label: "Pheras",
    when: "Monday 14 December · 8:00 PM",
    venue: "The Royal Palms",
  },
  {
    id: "dinner",
    label: "Dinner",
    when: "Monday 14 December · 8:00 PM",
    venue: "The Royal Palms",
  },
  {
    id: "candid",
    label: "Candid / Other moments",
    when: "Anytime over the weekend",
    venue: "Wherever the moment finds you",
  },
] as const;

export type FunctionId = (typeof FUNCTIONS)[number]["id"];

const FUNCTION_IDS = new Set<string>(FUNCTIONS.map((item) => item.id));

export function isFunctionId(value: string): value is FunctionId {
  return FUNCTION_IDS.has(value);
}

/**
 * Pick a sensible album tab from the wedding clock in India.
 * Mehendi is 10 December in Gurugram; the Chennai celebrations are 13–14 December.
 * Other days use the candid bucket.
 */
export function suggestedFunctionId(now: Date): FunctionId {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value ?? "0");
  const year = read("year");
  const month = read("month");
  const day = read("day");
  let hour = read("hour");
  if (hour === 24) hour = 0;
  const minutes = hour * 60 + read("minute");

  if (year !== 2026 || month !== 12) return "candid";
  if (day === 10) return "mehendi";
  if (day === 13) return minutes < 16 * 60 ? "haldi" : "sangeet";
  if (day === 14) {
    if (minutes < 13 * 60) return "chandan";
    if (minutes < 17 * 60) return "baraat";
    if (minutes < 19 * 60 + 30) return "varmala";
    return "pheras";
  }
  return "candid";
}
