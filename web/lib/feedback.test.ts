import { afterEach, expect, test, vi } from "vitest";
import { POST } from "@/app/api/feedback/route";
import { TEXTS } from "@/lib/ask";
import { handleFeedback, type Rate } from "@/lib/feedback";

const ID = "8f1c2a4e-5b6d-4c3e-9f10-2a3b4c5d6e7f";
const SECRET = "sb_secret_fake";

const post = (body: unknown) =>
  new Request("http://localhost/api/feedback", {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const fakeRate = (found = true) => vi.fn<Rate>(async () => found);

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

// AC2
test.fails("saves the rating and returns 204", async () => {
  for (const rating of [1, -1]) {
    const rate = fakeRate();
    const response = await handleFeedback(post({ question_id: ID, rating }), rate);
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(rate).toHaveBeenCalledExactlyOnceWith({ question_id: ID, rating });
  }
});

// AC3
const BAD: [string, unknown][] = [
  ["not JSON", "thumbs up"],
  ["JSON null", "null"],
  ["a list", [ID, 1]],
  ["no question_id", { rating: 1 }],
  ["question_id not a UUID", { question_id: "8f1c", rating: 1 }],
  ["question_id with text after it", { question_id: `${ID}&rating=eq.1`, rating: 1 }],
  ["no rating", { question_id: ID }],
  ["rating 0", { question_id: ID, rating: 0 }],
  ["rating 2", { question_id: ID, rating: 2 }],
  ["rating as text", { question_id: ID, rating: "1" }],
  ["rating true", { question_id: ID, rating: true }],
];
for (const [name, body] of BAD) {
  test.fails(`rejects a bad rating with 400 and saves nothing: ${name}`, async () => {
    const rate = fakeRate();
    const response = await handleFeedback(post(body), rate);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Send a question_id and a rating of 1 or -1." });
    expect(rate).not.toHaveBeenCalled();
  });
}

test.fails("ignores unknown fields in a rating", async () => {
  const rate = fakeRate();
  const response = await handleFeedback(post({ question_id: ID, rating: 1, answer: "changed" }), rate);
  expect(response.status).toBe(204);
  expect(rate).toHaveBeenCalledExactlyOnceWith({ question_id: ID, rating: 1 });
});

test.fails("returns 404 when no question has that id", async () => {
  const response = await handleFeedback(post({ question_id: ID, rating: 1 }), fakeRate(false));
  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({ error: "This answer wasn't found, so it can't be rated." });
});

test.fails("returns 500 when the rating can't be saved", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  // As edges.ts throws it, with a text that must not get out.
  const denied = Object.assign(new Error(`permission denied ${SECRET}`), { statusCode: 403, code: "42501" });
  const response = await handleFeedback(
    post({ question_id: ID, rating: 1 }),
    vi.fn<Rate>(async () => Promise.reject(denied)),
  );
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({ error: TEXTS.serverError });
  expect(log).toHaveBeenCalledExactlyOnceWith("feedback: save failed (HTTP 403, 42501)");
});

test.fails("returns 500 when a setting is missing", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project-ref.supabase.co");
  vi.stubEnv("SUPABASE_SECRET_KEY", "");
  const response = await POST(post({ question_id: ID, rating: 1 }));
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({ error: TEXTS.serverError });
  expect(log).toHaveBeenCalledExactlyOnceWith("feedback: SUPABASE_SECRET_KEY is not set");
});
