// The limit on questions per visitor and day: its pure core (spec 018).
import { createHmac } from "node:crypto";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
// Midnight Pacific time in winter, when Gemini's daily quotas reset.
// ponytail: an hour late in summer. Use the America/Los_Angeles time zone if that hour matters.
const DAY_START = 8 * HOUR;

/** The day a question counts for, from a time in milliseconds: when it started, and the seconds until the next one. */
export function dayOf(now: number): { start: Date; secondsLeft: number } {
  const start = Math.floor((now - DAY_START) / DAY) * DAY + DAY_START;
  return { start: new Date(start), secondsLeft: Math.ceil((start + DAY - now) / 1000) };
}

/** The visitor's IP address from x-forwarded-for, which Vercel overwrites. Requests without one share "". */
export function clientIp(forwardedFor: string | null): string {
  return forwardedFor?.split(",", 1)[0].trim() ?? "";
}

/** What identifies a visitor in rate_limits. Keyed, since a plain hash of an IPv4 address can be reversed by trying them all. */
export function hashIp(ip: string, secret: string): string {
  return createHmac("sha256", secret).update(ip).digest("hex");
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

const tryAgain = (secondsLeft: number) => `Please try again in ${plural(Math.ceil(secondsLeft / 3600), "hour")}.`;

/** What a visitor over their own limit reads. */
export function limitText(limit: number, secondsLeft: number): string {
  return `You've reached the limit of ${plural(limit, "question")} a day. ${tryAgain(secondsLeft)}`;
}

/** What everyone reads once all visitors together have reached the day's total. */
export function totalText(secondsLeft: number): string {
  return `The assistant has reached its limit of questions for today. ${tryAgain(secondsLeft)}`;
}
