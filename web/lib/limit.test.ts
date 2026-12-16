import { expect, test } from "vitest";
import { clientIp, dayOf, hashIp, limitText } from "@/lib/limit";

const IP = "203.0.113.7";

// Spec 018, AC2
test.fails("the day starts at 08:00 UTC", () => {
  const day = (time: string) => {
    const { start, secondsLeft } = dayOf(Date.parse(time));
    return [start.toISOString(), secondsLeft];
  };
  expect(day("2026-12-16T07:59:59Z")).toEqual(["2026-12-15T08:00:00.000Z", 1]);
  expect(day("2026-12-16T08:00:00Z")).toEqual(["2026-12-16T08:00:00.000Z", 86_400]);
  expect(day("2026-12-16T08:00:01Z")).toEqual(["2026-12-16T08:00:00.000Z", 86_399]);
  expect(day("2026-12-17T00:00:00Z")).toEqual(["2026-12-16T08:00:00.000Z", 8 * 3600]);
  // Part of a second still counts as one, so Retry-After is never 0.
  expect(day("2026-12-16T07:59:59.900Z")).toEqual(["2026-12-15T08:00:00.000Z", 1]);
});

// Spec 018, AC3
test.fails("identifies a visitor by a keyed hash of their IP address", () => {
  // printf 203.0.113.7 | openssl dgst -sha256 -hmac fake-limit-secret
  expect(hashIp(IP, "fake-limit-secret")).toBe(
    "ca329035122b1b6da4916ff081e13528e426eeaae9ce88fbaded88f2c48a5a49",
  );
  expect(hashIp("203.0.113.8", "fake-limit-secret")).not.toBe(hashIp(IP, "fake-limit-secret"));
  expect(hashIp(IP, "another-secret")).not.toBe(hashIp(IP, "fake-limit-secret"));
});

test.fails("uses the first address in x-forwarded-for", () => {
  expect(clientIp(IP)).toBe(IP);
  expect(clientIp(` ${IP} , 10.0.0.1`)).toBe(IP);
  expect(clientIp("2001:db8::7")).toBe("2001:db8::7");
  expect(clientIp(null)).toBe("");
});

// Spec 018, AC4
test.fails("says how many hours are left", () => {
  expect(limitText(5, 7 * 3600)).toBe("You've reached the limit of 5 questions a day. Please try again in 7 hours.");
  // Rounded up, so it never sends the asker back too early.
  expect(limitText(5, 6 * 3600 + 1)).toContain("in 7 hours.");
  expect(limitText(5, 3600)).toContain("in 1 hour.");
  expect(limitText(5, 1)).toContain("in 1 hour.");
  expect(limitText(1, 3600)).toContain("the limit of 1 question a day");
});
