// The limit on questions per visitor and day: its pure core (spec 018).

const notImplemented = (): never => {
  throw new Error("not implemented");
};

/** The day a question counts for, from a time in milliseconds: when it started, and the seconds until the next one. */
export const dayOf: (now: number) => { start: Date; secondsLeft: number } = notImplemented;

/** The visitor's IP address from x-forwarded-for, which Vercel overwrites. Requests without one share "". */
export const clientIp: (forwardedFor: string | null) => string = notImplemented;

/** What identifies a visitor in rate_limits. Keyed, since a plain hash of an IPv4 address can be reversed by trying them all. */
export const hashIp: (ip: string, secret: string) => string = notImplemented;

/** What a visitor over the limit reads. */
export const limitText: (limit: number, secondsLeft: number) => string = notImplemented;
