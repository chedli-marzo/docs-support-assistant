import { afterEach, expect, test, vi } from "vitest";
import { POST } from "@/app/api/ask/route";
import type { QuestionRow } from "@/lib/ask";
import { edgesFromEnv, rateFromEnv } from "@/lib/edges";

const ENV = {
  GEMINI_API_KEY: "AIza-fake-key",
  GEMINI_MODEL: "gemini-3.8-flash",
  NEXT_PUBLIC_SUPABASE_URL: "https://project-ref.supabase.co",
  SUPABASE_SECRET_KEY: "sb_secret_fake",
  RATE_LIMIT_SECRET: "fake-limit-secret",
  RATE_LIMIT_PER_DAY: "5",
  RATE_LIMIT_TOTAL_PER_DAY: "400",
  GEMINI_FALLBACK_MODEL: "gemini-fallback",
};
const VECTOR = Array.from({ length: 768 }, (_, i) => (i + 1) / 768);
const QUERY = "task: search result | query: How do I retry a failed node?";

const ROW: QuestionRow = {
  id: "8f1c2a4e-5b6d-4c3e-9f10-2a3b4c5d6e7f",
  question: "How do I retry a failed node?",
  answer: "Open the node's settings and turn on Retry On Fail.",
  sources: [
    { url: "https://docs.n8n.io/flow-logic/error-handling/#retry", title: "Error handling > Retry" },
  ],
  best_score: 0.82,
  latency_ms: 240,
  input_tokens: 412,
  output_tokens: 9,
  model: "gemini-3.8-flash",
  embedding_model: "gemini-embedding-2",
};

/** A fetch that records each call and answers every one with the same response. */
function fakeFetch(status: number, body?: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} });
    return new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, calls };
}

const jsonBody = (init: RequestInit) => JSON.parse(String(init.body)) as Record<string, unknown>;
const withoutQuery = (url: string) => url.split("?")[0];

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

// AC3

test("embeds the question as a search query at 768 dimensions", async () => {
  const { fetchImpl, calls } = fakeFetch(200, { embedding: { values: VECTOR } });
  expect(await edgesFromEnv(ENV, fetchImpl).embed(QUERY)).toEqual(VECTOR);
  expect(calls).toHaveLength(1);
  expect(calls[0].url).toMatch(/\/models\/gemini-embedding-2:embedContent$/);
  expect(new Headers(calls[0].init.headers).get("x-goog-api-key")).toBe("AIza-fake-key");
  const body = jsonBody(calls[0].init);
  expect(body.content).toEqual({ parts: [{ text: QUERY }] });
  expect(body.outputDimensionality).toBe(768);
  expect(body).not.toHaveProperty("taskType"); // gemini-embedding-2 takes none (spec 010, decision 4)
});

test("searches for the 5 closest chunks through match_chunks", async () => {
  const rows = [
    {
      url: "https://docs.n8n.io/flow-logic/error-handling/",
      heading_anchor: "retry",
      content: "Error handling > Retry\nTurn on Retry On Fail.",
      similarity: 0.82,
    },
  ];
  const { fetchImpl, calls } = fakeFetch(200, rows);
  expect(await edgesFromEnv(ENV, fetchImpl).search(VECTOR, 5)).toEqual(rows);
  expect(calls).toHaveLength(1);
  expect(withoutQuery(calls[0].url)).toBe("https://project-ref.supabase.co/rest/v1/rpc/match_chunks");
  expect(calls[0].init.method).toBe("POST");
  expect(new Headers(calls[0].init.headers).get("apikey")).toBe("sb_secret_fake");
  expect(jsonBody(calls[0].init)).toEqual({ query_embedding: VECTOR, match_count: 5 });
});

// AC4

test("calls the model named by GEMINI_MODEL", () => {
  const edges = edgesFromEnv(ENV, fakeFetch(200).fetchImpl);
  expect(edges.modelName).toBe("gemini-3.8-flash");
  expect(typeof edges.model === "string" ? edges.model : edges.model.modelId).toBe("gemini-3.8-flash");
});

// AC7

test("saves the row into questions", async () => {
  const { fetchImpl, calls } = fakeFetch(201);
  await edgesFromEnv(ENV, fetchImpl).save(ROW);
  expect(calls).toHaveLength(1);
  expect(withoutQuery(calls[0].url)).toBe("https://project-ref.supabase.co/rest/v1/questions");
  expect(calls[0].init.method).toBe("POST");
  expect(new Headers(calls[0].init.headers).get("apikey")).toBe("sb_secret_fake");
  expect(jsonBody(calls[0].init)).toEqual(ROW);
});

// Added (AC9): supabase-js returns errors instead of throwing, and handleAsk needs a throw.
// Since step 10, the error carries the HTTP status and PostgREST's code for the log, and none of the server's text.
test("search and save reject when Supabase answers with an error", async () => {
  const body = { code: "PGRST202", message: "Could not find the function public.match_chunks" };
  const edges = edgesFromEnv(ENV, fakeFetch(404, body).fetchImpl);
  for (const call of [edges.search(VECTOR, 5), edges.save(ROW)]) {
    const error = await call.then(
      () => expect.unreachable("should reject"),
      (reason: unknown) => reason as Error & { statusCode?: number; code?: string },
    );
    expect(error).toMatchObject({ statusCode: 404, code: "PGRST202" });
    expect(error.message).not.toContain("Could not find");
  }
});

// Added at step 10: route.ts logs edgesFromEnv's messages, so they must be our own and name only the variable.
test("refuses a missing or malformed setting by name", () => {
  expect(() => edgesFromEnv({ ...ENV, SUPABASE_SECRET_KEY: "" })).toThrow("SUPABASE_SECRET_KEY is not set");
  expect(() => edgesFromEnv({ ...ENV, NEXT_PUBLIC_SUPABASE_URL: "https://<project-ref>.supabase.co" })).toThrow(
    "NEXT_PUBLIC_SUPABASE_URL is not a URL",
  );
});

// Spec 013, AC3
test("reads threshold_v1 from settings", async () => {
  const { fetchImpl, calls } = fakeFetch(200, { threshold_v1: 0.66 });
  expect(await edgesFromEnv(ENV, fetchImpl).threshold()).toBe(0.66);
  expect(calls).toHaveLength(1);
  expect(calls[0].url).toBe("https://project-ref.supabase.co/rest/v1/settings?select=threshold_v1");
  expect(calls[0].init.method).toBe("GET");
  expect(new Headers(calls[0].init.headers).get("apikey")).toBe("sb_secret_fake");

  const denied = fakeFetch(403, { code: "42501", message: "permission denied for table settings" });
  const error = await edgesFromEnv(ENV, denied.fetchImpl).threshold().then(
    () => expect.unreachable("should reject"),
    (reason: unknown) => reason as Error,
  );
  expect(error).toMatchObject({ statusCode: 403, code: "42501" });
  expect(error.message).not.toContain("permission denied");
});

// Spec 014, AC2 and AC3
test("writes only the rating, on the question with that id", async () => {
  // No Gemini variable: a rating doesn't need one.
  const env = { NEXT_PUBLIC_SUPABASE_URL: ENV.NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY: ENV.SUPABASE_SECRET_KEY };
  const feedback = { question_id: ROW.id, rating: -1 } as const;
  const { fetchImpl, calls } = fakeFetch(200, [{ id: ROW.id }]);
  expect(await rateFromEnv(env, fetchImpl)(feedback)).toBe(true);
  expect(calls).toHaveLength(1);
  // Only the id is read back: service_role can't read the other columns (0004).
  expect(calls[0].url).toBe(`https://project-ref.supabase.co/rest/v1/questions?id=eq.${ROW.id}&select=id`);
  expect(calls[0].init.method).toBe("PATCH");
  expect(new Headers(calls[0].init.headers).get("apikey")).toBe("sb_secret_fake");
  expect(jsonBody(calls[0].init)).toEqual({ rating: -1 });

  // No row came back: no question has that id.
  expect(await rateFromEnv(env, fakeFetch(200, []).fetchImpl)(feedback)).toBe(false);

  const denied = fakeFetch(403, { code: "42501", message: "permission denied for table questions" });
  const error = await rateFromEnv(env, denied.fetchImpl)(feedback).then(
    () => expect.unreachable("should reject"),
    (reason: unknown) => reason as Error,
  );
  expect(error).toMatchObject({ statusCode: 403, code: "42501" });
  expect(error.message).not.toContain("permission denied");
});

// Spec 018

// AC1 and AC3
test("counts a question through count_question", async () => {
  const ip = "203.0.113.7";
  const { fetchImpl, calls } = fakeFetch(200, 3);
  const edges = edgesFromEnv(ENV, fetchImpl);
  expect(edges.limit).toBe(5);
  expect(await edges.count(ip, new Date("2026-12-16T08:00:00Z"))).toBe(3);
  expect(calls).toHaveLength(1);
  expect(calls[0].url).toBe("https://project-ref.supabase.co/rest/v1/rpc/count_question");
  expect(calls[0].init.method).toBe("POST");
  expect(new Headers(calls[0].init.headers).get("apikey")).toBe("sb_secret_fake");
  expect(jsonBody(calls[0].init)).toEqual({
    // printf 203.0.113.7 | openssl dgst -sha256 -hmac fake-limit-secret
    p_ip_hash: "ca329035122b1b6da4916ff081e13528e426eeaae9ce88fbaded88f2c48a5a49",
    p_window_start: "2026-12-16T08:00:00.000Z",
  });

  const denied = fakeFetch(403, { code: "42501", message: `permission denied for ${ip}` });
  const error = await edgesFromEnv(ENV, denied.fetchImpl).count(ip, new Date()).then(
    () => expect.unreachable("should reject"),
    (reason: unknown) => reason as Error,
  );
  expect(error).toMatchObject({ statusCode: 403, code: "42501" });
  expect(error.message).not.toContain(ip);
});

// AC6
test("refuses a missing or malformed limit setting by name", async () => {
  expect(() => edgesFromEnv({ ...ENV, RATE_LIMIT_SECRET: "" })).toThrow("RATE_LIMIT_SECRET is not set");
  expect(() => edgesFromEnv({ ...ENV, RATE_LIMIT_PER_DAY: undefined })).toThrow("RATE_LIMIT_PER_DAY is not set");
  for (const value of ["0", "-5", "2.5", "5 a day", "five", "1e3"]) {
    expect(() => edgesFromEnv({ ...ENV, RATE_LIMIT_PER_DAY: value })).toThrow(
      /^RATE_LIMIT_PER_DAY is not a whole number of 1 or more$/,
    );
  }

  // The route answers 500 and logs the name, never the value.
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  for (const [name, value] of Object.entries({ ...ENV, RATE_LIMIT_PER_DAY: "five" })) vi.stubEnv(name, value);
  const body = JSON.stringify({ question: "How do I retry a failed node?" });
  const response = await POST(new Request("http://localhost/api/ask", { method: "POST", body }));
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({ error: "Something went wrong. Please try again." });
  expect(log).toHaveBeenCalledExactlyOnceWith("ask: RATE_LIMIT_PER_DAY is not a whole number of 1 or more");
});

// Spec 050, AC2
test("calls the fallback named by GEMINI_FALLBACK_MODEL", () => {
  const edges = edgesFromEnv(ENV, fakeFetch(200).fetchImpl);
  expect(edges.fallbackName).toBe("gemini-fallback");
  expect(typeof edges.fallback === "string" ? edges.fallback : edges.fallback.modelId).toBe("gemini-fallback");
});

test("refuses a missing fallback by name", () => {
  expect(() => edgesFromEnv({ ...ENV, GEMINI_FALLBACK_MODEL: "" })).toThrow("GEMINI_FALLBACK_MODEL is not set");
});

test("refuses a missing or malformed total by name", () => {
  expect(() => edgesFromEnv({ ...ENV, RATE_LIMIT_TOTAL_PER_DAY: undefined })).toThrow(
    "RATE_LIMIT_TOTAL_PER_DAY is not set",
  );
  for (const value of ["0", "2.5", "400 a day"]) {
    expect(() => edgesFromEnv({ ...ENV, RATE_LIMIT_TOTAL_PER_DAY: value })).toThrow(
      /^RATE_LIMIT_TOTAL_PER_DAY is not a whole number of 1 or more$/,
    );
  }
});

// Spec 050, AC6
test("counts every visitor in one row", async () => {
  const { fetchImpl, calls } = fakeFetch(200, 12);
  const edges = edgesFromEnv(ENV, fetchImpl);
  expect(edges.total).toBe(400);
  expect(await edges.countAll(new Date("2026-12-16T08:00:00Z"))).toBe(12);
  expect(calls).toHaveLength(1);
  expect(calls[0].url).toBe("https://project-ref.supabase.co/rest/v1/rpc/count_question");
  expect(jsonBody(calls[0].init)).toEqual({ p_ip_hash: "all", p_window_start: "2026-12-16T08:00:00.000Z" });
});

// Spec 050, AC4
test.fails("gives up on the embedding after 15 seconds", async () => {
  const limit = new AbortController();
  const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(limit.signal);
  // Gemini asks for almost a minute before each retry, as it may once the day's quota is used up.
  const busy = vi.fn(
    async () => new Response("{}", { status: 429, headers: { "retry-after": "57", "content-type": "application/json" } }),
  );
  const embedding = edgesFromEnv(ENV, busy as unknown as typeof fetch).embed(QUERY);
  const outcome = embedding.then(
    () => "embedded",
    () => "gave up",
  );
  await vi.waitFor(() => expect(busy).toHaveBeenCalled());
  expect(timeout).toHaveBeenCalledExactlyOnceWith(15_000);
  limit.abort();
  expect(await outcome).toBe("gave up");
  expect(busy).toHaveBeenCalledOnce();
});
