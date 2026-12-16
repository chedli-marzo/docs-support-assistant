import { APICallError, RetryError } from "ai";
import { convertArrayToReadableStream, MockLanguageModelV4 } from "ai/test";
import { afterEach, expect, test, vi } from "vitest";
import { handleAsk, type Edges } from "@/lib/answer";
import { buildPrompt, DONT_KNOW, type Chunk, type QuestionRow } from "@/lib/ask";

type StreamResult = Awaited<ReturnType<MockLanguageModelV4["doStream"]>>;
type StreamPart = StreamResult["stream"] extends ReadableStream<infer P> ? P : never;
type Part = { type: string; [key: string]: unknown };

const QUESTION = "How do I retry a failed node?";
const VECTOR = Array.from({ length: 768 }, (_, i) => (i + 1) / 768);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// An upstream error that quotes secrets: none of it may reach a body or a log.
const UPSTREAM = "upstream said: key AIza-fake-key, secret sb_secret_fake";
const BAD_REQUEST = { error: "Ask a question of 1 to 1,000 characters." };
const SERVER_ERROR = { error: "Something went wrong. Please try again." };
const UPSTREAM_ERROR = { error: "The assistant can't answer right now. Please try again later." };
const STOPPED_EARLY = "The answer stopped early. Please try again.";

const ERROR_HANDLING = "https://docs.n8n.io/flow-logic/error-handling/";
const SETTINGS = "https://docs.n8n.io/workflows/settings/";

// Best first, as match_chunks returns them.
const CHUNKS: Chunk[] = [
  {
    url: ERROR_HANDLING,
    heading_anchor: "retry",
    content: "Error handling > Retry\nTurn on Retry On Fail in the node's settings.",
    similarity: 0.82,
  },
  {
    url: ERROR_HANDLING,
    heading_anchor: "retry",
    content: "Error handling > Retry\nSet Wait Between Tries in milliseconds.",
    similarity: 0.8,
  },
  {
    url: SETTINGS,
    heading_anchor: null,
    content: "Workflow settings\nEach workflow has its own settings.",
    similarity: 0.71,
  },
  {
    url: ERROR_HANDLING,
    heading_anchor: "error-workflow",
    content: "Error handling > Error workflow\nAn error workflow runs when another fails.",
    similarity: 0.66,
  },
  {
    url: "https://docs.n8n.io/integrations/builtin/core-nodes/http/",
    heading_anchor: "options",
    content: "HTTP Request > Options\nRetry options for the HTTP Request node.",
    similarity: 0.6,
  },
];

const SOURCES = [
  { url: `${ERROR_HANDLING}#retry`, title: "Error handling > Retry" },
  { url: SETTINGS, title: "Workflow settings" },
  { url: `${ERROR_HANDLING}#error-workflow`, title: "Error handling > Error workflow" },
];

const USAGE = {
  inputTokens: { total: 412, noCache: 412, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 9, text: 9, reasoning: undefined },
};

// Models

function answering(...deltas: string[]) {
  return new MockLanguageModelV4({
    doStream: async () => ({
      stream: convertArrayToReadableStream<StreamPart>([
        { type: "stream-start", warnings: [] },
        { type: "text-start", id: "0" },
        ...deltas.map((delta): StreamPart => ({ type: "text-delta", id: "0", delta })),
        { type: "text-end", id: "0" },
        { type: "finish", finishReason: { unified: "stop", raw: "STOP" }, usage: USAGE },
      ]),
    }),
  });
}

function failingBeforeText() {
  return new MockLanguageModelV4({
    doStream: async () => {
      throw new Error(UPSTREAM);
    },
  });
}

function endingWithoutText() {
  return new MockLanguageModelV4({
    doStream: async () => ({
      stream: convertArrayToReadableStream<StreamPart>([
        { type: "stream-start", warnings: [] },
        { type: "finish", finishReason: { unified: "content-filter", raw: "SAFETY" }, usage: USAGE },
      ]),
    }),
  });
}

function stoppingMidAnswer() {
  return new MockLanguageModelV4({
    doStream: async () => ({
      stream: new ReadableStream<StreamPart>({
        start(controller) {
          controller.enqueue({ type: "stream-start", warnings: [] });
          controller.enqueue({ type: "text-start", id: "0" });
          controller.enqueue({ type: "text-delta", id: "0", delta: "Open the node's " });
          setTimeout(() => controller.error(new Error(UPSTREAM)), 0);
        },
      }),
    }),
  });
}

// Edges, request and stream helpers

function fakeEdges(overrides: Partial<Edges> = {}) {
  const saved: QuestionRow[] = [];
  const model = answering("Open the node's settings ", "and turn on Retry On Fail.");
  const edges = {
    limit: 5,
    count: vi.fn<Edges["count"]>(async () => 1),
    total: 400,
    countAll: vi.fn<Edges["countAll"]>(async () => 1),
    embed: vi.fn<Edges["embed"]>(async () => VECTOR),
    search: vi.fn<Edges["search"]>(async () => CHUNKS),
    threshold: vi.fn<Edges["threshold"]>(async () => 0.7),
    model,
    modelName: "gemini-3.8-flash",
    fallback: answering("Turn on ", "Retry On Fail."),
    fallbackName: "gemini-fallback",
    save: vi.fn<Edges["save"]>(async (row) => {
      saved.push(row);
    }),
    // Request received at 1,000 ms, first text sent at 1,240 ms.
    now: vi.fn<() => number>().mockReturnValueOnce(1_000).mockReturnValue(1_240),
    ...overrides,
  };
  return {
    edges,
    saved,
    model: edges.model as MockLanguageModelV4,
    fallback: edges.fallback as MockLanguageModelV4,
  };
}

function post(body: string) {
  return new Request("http://localhost/api/ask", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  });
}

/** The stream of an "I don't know" from the gate: one delta, no source. */
const DONT_KNOW_PARTS = ["start", "text-start", "text-delta", "text-end", "finish", "[DONE]"];

const askQuestion = () => post(JSON.stringify({ question: QUESTION }));

/** The stream's events, parsed: each `data:` line's JSON, or "[DONE]". */
async function partsOf(response: Response): Promise<(Part | "[DONE]")[]> {
  const events = (await response.text()).split("\n\n").filter((event) => event !== "");
  return events.map((event) => {
    expect(event.startsWith("data: ")).toBe(true);
    const data = event.slice("data: ".length);
    return data === "[DONE]" ? data : (JSON.parse(data) as Part);
  });
}

const kinds = (parts: (Part | "[DONE]")[]) =>
  parts.map((part) => (part === "[DONE]" ? part : part.type));
const ofType = (parts: (Part | "[DONE]")[], type: string) =>
  parts.filter((part): part is Part => part !== "[DONE]" && part.type === type);
const answerText = (parts: (Part | "[DONE]")[]) =>
  ofType(parts, "text-delta").map((part) => part.delta).join("");

afterEach(() => {
  vi.restoreAllMocks();
});

// AC3

test("searches for the 5 closest chunks", async () => {
  const { edges } = fakeEdges();
  await (await handleAsk(askQuestion(), edges)).text();
  expect(edges.embed).toHaveBeenCalledExactlyOnceWith(
    "task: search result | query: How do I retry a failed node?",
  );
  expect(edges.search).toHaveBeenCalledExactlyOnceWith(VECTOR, 5);
});

test("answers from fewer than 5 chunks", async () => {
  const { edges, model } = fakeEdges({
    search: vi.fn<Edges["search"]>(async () => CHUNKS.slice(0, 2)),
  });
  const parts = await partsOf(await handleAsk(askQuestion(), edges));
  expect(kinds(parts)).toContain("finish");
  expect(ofType(parts, "source-url")).toHaveLength(1);
  expect(model.doStreamCalls[0].prompt[1]).toEqual({
    role: "user",
    content: [{ type: "text", text: buildPrompt(QUESTION, CHUNKS.slice(0, 2)).prompt }],
  });
});

// AC4

test("calls the model once", async () => {
  const { edges, model } = fakeEdges();
  await (await handleAsk(askQuestion(), edges)).text();
  const { system, prompt } = buildPrompt(QUESTION, CHUNKS);
  expect(model.doStreamCalls).toHaveLength(1);
  expect(model.doStreamCalls[0].prompt).toEqual([
    { role: "system", content: system },
    { role: "user", content: [{ type: "text", text: prompt }] },
  ]);
});

// AC5

test("streams start with question_id, then text, sources and finish", async () => {
  const { edges } = fakeEdges();
  const response = await handleAsk(askQuestion(), edges);
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("text/event-stream");
  expect(response.headers.get("x-vercel-ai-ui-message-stream")).toBe("v1");

  const parts = await partsOf(response);
  expect(kinds(parts)).toEqual([
    "start",
    "text-start",
    "text-delta",
    "text-delta",
    "text-end",
    "source-url",
    "source-url",
    "source-url",
    "finish",
    "[DONE]",
  ]);
  const [start] = ofType(parts, "start");
  expect(start.messageId).toMatch(UUID);
  expect(start.messageMetadata).toEqual({ question_id: start.messageId });
  const textIds = new Set(
    parts.filter((part) => part !== "[DONE]" && part.type.startsWith("text-")).map((part) => (part as Part).id),
  );
  expect(textIds.size).toBe(1);
  expect(answerText(parts)).toBe("Open the node's settings and turn on Retry On Fail.");
  expect(ofType(parts, "source-url")).toEqual(
    SOURCES.map((source, i) => ({ type: "source-url", sourceId: String(i + 1), ...source })),
  );
});

// AC6

// Spec 013 replaced "streams no source when no chunk is found".
test('says "I don\'t know" when no chunk is found', async () => {
  const { edges, model } = fakeEdges({
    search: vi.fn<Edges["search"]>(async () => []),
    threshold: vi.fn<Edges["threshold"]>(async () => 0),
  });
  const parts = await partsOf(await handleAsk(askQuestion(), edges));
  expect(kinds(parts)).toEqual(DONT_KNOW_PARTS);
  expect(answerText(parts)).toBe(DONT_KNOW);
  expect(model.doStreamCalls).toHaveLength(0);
});

// AC7

test("saves the question with answer, sources, score, latency, tokens and model", async () => {
  const { edges, saved } = fakeEdges();
  const parts = await partsOf(await handleAsk(askQuestion(), edges));
  const [start] = ofType(parts, "start");
  expect(saved).toEqual([
    {
      id: start.messageId,
      question: QUESTION,
      answer: "Open the node's settings and turn on Retry On Fail.",
      sources: SOURCES,
      best_score: 0.82,
      latency_ms: 240,
      input_tokens: 412,
      output_tokens: 9,
      model: "gemini-3.8-flash",
      embedding_model: "gemini-embedding-2",
    },
  ]);
});

test("saves the row before finish", async () => {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const rows: QuestionRow[] = [];
  const { edges } = fakeEdges({
    save: vi.fn<Edges["save"]>(async (row) => {
      rows.push(row);
      await held;
    }),
  });
  const response = await handleAsk(askQuestion(), edges);
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let received = "";
  const reading = (async () => {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      received += decoder.decode(value, { stream: true });
    }
  })();

  await vi.waitFor(() => expect(rows).toHaveLength(1));
  await new Promise((resolve) => setTimeout(resolve, 20)); // let written parts arrive
  expect(received).toContain('"type":"text-end"');
  expect(received).not.toContain('"type":"finish"');

  release();
  await reading;
  expect(received).toContain('"type":"finish"');
});

test("saves a null best score when no chunk is found", async () => {
  const { edges, saved } = fakeEdges({ search: vi.fn<Edges["search"]>(async () => []) });
  await (await handleAsk(askQuestion(), edges)).text();
  expect(saved).toHaveLength(1);
  expect(saved[0].best_score).toBeNull();
  expect(saved[0].sources).toEqual([]);
});

// AC8

const BAD_BODIES: [string, string][] = [
  ["not JSON", "How do I retry a failed node?"],
  ["no question", JSON.stringify({ text: QUESTION })],
  ["not a string", JSON.stringify({ question: 42 })],
  ["empty", JSON.stringify({ question: "" })],
  ["only whitespace", JSON.stringify({ question: " \n\t " })],
  ["1,001 characters", JSON.stringify({ question: "a".repeat(1001) })],
];

for (const [name, body] of BAD_BODIES) {
  test(`rejects a bad body with 400 and calls nothing: ${name}`, async () => {
    const { edges, model } = fakeEdges();
    const response = await handleAsk(post(body), edges);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual(BAD_REQUEST);
    expect(edges.embed).not.toHaveBeenCalled();
    expect(edges.search).not.toHaveBeenCalled();
    expect(model.doStreamCalls).toHaveLength(0);
    expect(edges.save).not.toHaveBeenCalled();
  });
}

test("accepts 1,000 characters and ignores unknown fields", async () => {
  const { edges } = fakeEdges();
  const letters = post(JSON.stringify({ question: "a".repeat(1000), source: "eval" }));
  expect((await handleAsk(letters, edges)).status).toBe(200);
  // Characters are code points: 1,000 emoji are 2,000 UTF-16 units.
  const emoji = post(JSON.stringify({ question: "🔁".repeat(1000) }));
  expect((await handleAsk(emoji, edges)).status).toBe(200);
});

// AC9

test("returns 502 when the embedding fails", async () => {
  const { edges } = fakeEdges({
    embed: vi.fn<Edges["embed"]>(async () => {
      throw new Error(UPSTREAM);
    }),
  });
  const response = await handleAsk(askQuestion(), edges);
  expect(response.status).toBe(502);
  expect(await response.json()).toEqual(UPSTREAM_ERROR);
  expect(edges.search).not.toHaveBeenCalled();
});

test("returns 502 when the vector is not 768 values", async () => {
  const { edges } = fakeEdges({ embed: vi.fn<Edges["embed"]>(async () => VECTOR.slice(1)) });
  const response = await handleAsk(askQuestion(), edges);
  expect(response.status).toBe(502);
  expect(await response.json()).toEqual(UPSTREAM_ERROR);
  expect(edges.search).not.toHaveBeenCalled();
});

test("returns 500 when the search fails", async () => {
  const { edges, model } = fakeEdges({
    search: vi.fn<Edges["search"]>(async () => {
      throw new Error(UPSTREAM);
    }),
  });
  const response = await handleAsk(askQuestion(), edges);
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual(SERVER_ERROR);
  expect(model.doStreamCalls).toHaveLength(0);
});

test("returns 502 when the model fails before its first text", async () => {
  const { edges } = fakeEdges({ model: failingBeforeText(), fallback: failingBeforeText() });
  const response = await handleAsk(askQuestion(), edges);
  expect(response.status).toBe(502);
  expect(await response.json()).toEqual(UPSTREAM_ERROR);
});

// Added in the plan (decision 8): a model that ends with no text is a failure too.
test("returns 502 when the model ends with no text", async () => {
  const { edges } = fakeEdges({ model: endingWithoutText(), fallback: endingWithoutText() });
  const response = await handleAsk(askQuestion(), edges);
  expect(response.status).toBe(502);
  expect(await response.json()).toEqual(UPSTREAM_ERROR);
});

test("ends with an error part when the model stops mid-answer", async () => {
  const { edges } = fakeEdges({ model: stoppingMidAnswer() });
  const response = await handleAsk(askQuestion(), edges);
  expect(response.status).toBe(200);
  const parts = await partsOf(response);
  expect(kinds(parts)[0]).toBe("start");
  expect(kinds(parts).slice(-2)).toEqual(["error", "[DONE]"]);
  expect(kinds(parts)).not.toContain("finish");
  expect(ofType(parts, "error")).toEqual([{ type: "error", errorText: STOPPED_EARLY }]);
});

// Added in the plan (decision 8): finish promises a saved row.
test("ends with an error part when the save fails", async () => {
  const { edges } = fakeEdges({
    save: vi.fn<Edges["save"]>(async () => {
      throw new Error(UPSTREAM);
    }),
  });
  const parts = await partsOf(await handleAsk(askQuestion(), edges));
  expect(kinds(parts).slice(-2)).toEqual(["error", "[DONE]"]);
  expect(kinds(parts)).not.toContain("finish");
  expect(ofType(parts, "error")).toEqual([{ type: "error", errorText: STOPPED_EARLY }]);
});

const FAILURES: [string, Partial<Edges>][] = [
  ["embedding", { embed: vi.fn<Edges["embed"]>(async () => Promise.reject(new Error(UPSTREAM))) }],
  ["search", { search: vi.fn<Edges["search"]>(async () => Promise.reject(new Error(UPSTREAM))) }],
  ["model before its first text", { model: failingBeforeText(), fallback: failingBeforeText() }],
  ["model mid-answer", { model: stoppingMidAnswer() }],
];

for (const [name, failure] of FAILURES) {
  test(`saves no row when a request fails: ${name}`, async () => {
    const { edges } = fakeEdges(failure);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await handleAsk(askQuestion(), edges);
    await response.text();
    expect(response.status).not.toBe(400);
    expect(edges.save).not.toHaveBeenCalled();
  });
}

test("error bodies and logs hold no secret", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const bodies: string[] = [];
  for (const [, failure] of FAILURES) {
    const { edges } = fakeEdges(failure);
    bodies.push(await (await handleAsk(askQuestion(), edges)).text());
  }
  // Each failure is logged, with its stage.
  const logged = log.mock.calls.map((args) => args.map(String).join(" ")).join("\n");
  for (const stage of ["embed", "search", "model"]) expect(logged).toContain(stage);
  for (const secret of ["AIza-fake-key", "sb_secret_fake", "upstream said"]) {
    for (const body of bodies) expect(body).not.toContain(secret);
    expect(logged).not.toContain(secret);
  }
});

// Added at step 10: the log must say why, not only where.
test("logs the HTTP status of a failure the SDK retried", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  // After its retries, the AI SDK throws a RetryError; the status is on its last error.
  const retried = new RetryError({
    message: UPSTREAM,
    reason: "maxRetriesExceeded",
    errors: [new APICallError({ message: UPSTREAM, url: "https://example.test", requestBodyValues: {}, statusCode: 429 })],
  });
  const { edges } = fakeEdges({ embed: vi.fn<Edges["embed"]>(async () => Promise.reject(retried)) });
  expect((await handleAsk(askQuestion(), edges)).status).toBe(502);
  expect(log).toHaveBeenCalledExactlyOnceWith("ask: embed failed (HTTP 429)");
});

test("logs Supabase's status and error code when the search fails", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  // As edges.ts throws it: the response status and PostgREST's code, no message text.
  const missing = Object.assign(new Error("match_chunks failed"), { statusCode: 404, code: "PGRST202" });
  const { edges } = fakeEdges({ search: vi.fn<Edges["search"]>(async () => Promise.reject(missing)) });
  expect((await handleAsk(askQuestion(), edges)).status).toBe(500);
  expect(log).toHaveBeenCalledExactlyOnceWith("ask: search failed (HTTP 404, PGRST202)");

  // A code that isn't a short identifier is left out: it could be any text.
  log.mockClear();
  const odd = Object.assign(new Error("match_chunks failed"), { statusCode: 500, code: UPSTREAM });
  const second = fakeEdges({ search: vi.fn<Edges["search"]>(async () => Promise.reject(odd)) });
  await handleAsk(askQuestion(), second.edges);
  expect(log).toHaveBeenCalledExactlyOnceWith("ask: search failed (HTTP 500)");
});

// Spec 013: the threshold gate and the model's own "I don't know".

/** Edges whose threshold has this value. The best chunk's similarity is 0.82. */
const withThreshold = (value: number, overrides: Partial<Edges> = {}) =>
  fakeEdges({ threshold: vi.fn<Edges["threshold"]>(async () => value), ...overrides });

// Spec 013, AC1
test("gate and best_score use the best chunk's similarity", async () => {
  // 0.82 is the best similarity. Its distance is 0.18, and the five average 0.718.
  const answered = withThreshold(0.8);
  expect(ofType(await partsOf(await handleAsk(askQuestion(), answered.edges)), "source-url")).toHaveLength(3);
  expect(answered.saved[0].best_score).toBe(0.82);

  const refused = withThreshold(0.83);
  expect(answerText(await partsOf(await handleAsk(askQuestion(), refused.edges)))).toBe(DONT_KNOW);
  expect(refused.saved[0].best_score).toBe(0.82);
});

// Spec 013, AC2
test('says "I don\'t know" below the threshold without calling the model', async () => {
  const { edges, model } = withThreshold(0.83);
  const response = await handleAsk(askQuestion(), edges);
  expect(response.status).toBe(200);
  expect(response.headers.get("x-vercel-ai-ui-message-stream")).toBe("v1");
  const parts = await partsOf(response);
  expect(kinds(parts)).toEqual(DONT_KNOW_PARTS);
  expect(answerText(parts)).toBe(DONT_KNOW);
  expect(model.doStreamCalls).toHaveLength(0);
});

test("answers when the best similarity equals the threshold", async () => {
  const { edges, model } = withThreshold(0.82);
  const parts = await partsOf(await handleAsk(askQuestion(), edges));
  expect(model.doStreamCalls).toHaveLength(1);
  expect(ofType(parts, "source-url")).toHaveLength(3);
});

// Spec 013, AC3
test("reads the threshold for every question", async () => {
  const threshold = vi.fn<Edges["threshold"]>().mockResolvedValueOnce(0.83).mockResolvedValueOnce(0.7);
  const { edges } = fakeEdges({ threshold });
  expect(answerText(await partsOf(await handleAsk(askQuestion(), edges)))).toBe(DONT_KNOW);
  expect(answerText(await partsOf(await handleAsk(askQuestion(), edges)))).not.toBe(DONT_KNOW);
  expect(threshold).toHaveBeenCalledTimes(2);
});

test("returns 500 when the threshold can't be read", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  // As edges.ts throws it: the response status and PostgREST's code. The message stands for any server text.
  const denied = Object.assign(new Error(UPSTREAM), { statusCode: 403, code: "42501" });
  const { edges, model } = fakeEdges({ threshold: vi.fn<Edges["threshold"]>(async () => Promise.reject(denied)) });
  const response = await handleAsk(askQuestion(), edges);
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual(SERVER_ERROR);
  expect(model.doStreamCalls).toHaveLength(0);
  expect(edges.save).not.toHaveBeenCalled();
  expect(log).toHaveBeenCalledExactlyOnceWith("ask: threshold failed (HTTP 403, 42501)");
});

// Spec 013, AC4
test('saves an "I don\'t know" with its score and no model', async () => {
  const { edges, saved } = withThreshold(0.83);
  const parts = await partsOf(await handleAsk(askQuestion(), edges));
  const [start] = ofType(parts, "start");
  expect(start.messageMetadata).toEqual({ question_id: start.messageId });
  expect(saved).toEqual([
    {
      id: start.messageId,
      question: QUESTION,
      answer: DONT_KNOW,
      sources: [],
      best_score: 0.82,
      latency_ms: 240,
      input_tokens: null,
      output_tokens: null,
      model: null,
      embedding_model: "gemini-embedding-2",
    },
  ]);
});

// Spec 013, AC5
test("streams and saves no source when the model says it doesn't know", async () => {
  const { edges, saved } = fakeEdges({
    model: answering("I don’t know. ", "I couldn’t find an answer to this in the docs.\n"),
  });
  const parts = await partsOf(await handleAsk(askQuestion(), edges));
  expect(ofType(parts, "text-delta")).toHaveLength(2);
  expect(ofType(parts, "source-url")).toEqual([]);
  expect(kinds(parts).slice(-2)).toEqual(["finish", "[DONE]"]);
  expect(saved[0]).toMatchObject({ sources: [], model: "gemini-3.8-flash", input_tokens: 412, output_tokens: 9 });
});

test("keeps the sources of an answer that holds the reply among other words", async () => {
  const { edges, saved } = fakeEdges({ model: answering(DONT_KNOW, " But Retry On Fail may help.") });
  const parts = await partsOf(await handleAsk(askQuestion(), edges));
  expect(ofType(parts, "source-url")).toHaveLength(3);
  expect(saved[0].sources).toEqual(SOURCES);
});

// Spec 018: the limit on questions per visitor and day.

const IP = "203.0.113.7";
const OVER_LIMIT = "You've reached the limit of 5 questions a day. Please try again in 22 hours.";

/** A question sent from this IP address, as Vercel passes it on. */
function askFrom(ip?: string) {
  const request = askQuestion();
  if (ip !== undefined) request.headers.set("x-forwarded-for", ip);
  return request;
}

/** Counts like rate_limits does: one count per IP address and day. */
function counting(asked: Record<string, number> = {}) {
  const counts = new Map(Object.entries(asked));
  return vi.fn<Edges["count"]>(async (ip, dayStart) => {
    const key = `${ip} ${dayStart.toISOString()}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    return counts.get(key)!;
  });
}

/** Edges whose clock stands still at this time. */
const at = (time: string, overrides: Partial<Edges> = {}) =>
  fakeEdges({ now: () => Date.parse(time), ...overrides });

const NOON = "2026-12-16T12:00:00Z";
const TODAY = "2026-12-16T08:00:00.000Z";

const ask = async (edges: Edges, ip?: string) => {
  const response = await handleAsk(askFrom(ip), edges);
  await response.text();
  return response.status;
};

// Spec 018, AC1
test("answers the last question within the limit and refuses the next", async () => {
  const { edges, saved } = at(NOON, { count: counting({ [`${IP} ${TODAY}`]: 4 }) });
  expect(await ask(edges, IP)).toBe(200);
  expect(saved).toHaveLength(1);
  expect(await ask(edges, IP)).toBe(429);
  expect(saved).toHaveLength(1);
  expect(edges.count).toHaveBeenCalledWith(IP, new Date(TODAY));
});

test("counts each visitor on their own", async () => {
  const { edges } = at(NOON, { count: counting({ [`${IP} ${TODAY}`]: 5 }) });
  expect(await ask(edges, IP)).toBe(429);
  expect(await ask(edges, "198.51.100.4")).toBe(200);
});

// Spec 018, AC2
test("a refused visitor is answered again once the next day starts", async () => {
  const count = counting({ [`${IP} ${TODAY}`]: 5 });
  expect(await ask(at("2026-12-17T07:59:59Z", { count }).edges, IP)).toBe(429);
  expect(await ask(at("2026-12-17T08:00:00Z", { count }).edges, IP)).toBe(200);
});

// Spec 018, AC3
test("requests without an IP address share one count", async () => {
  const { edges } = at(NOON, { limit: 1, count: counting() });
  expect(await ask(edges)).toBe(200);
  expect(await ask(edges)).toBe(429);
  expect(await ask(edges, IP)).toBe(200);
});

// Spec 018, AC4
test("returns 429 over the limit and calls nothing else", async () => {
  const { edges, model } = at("2026-12-16T10:30:00Z", { count: async () => 6 });
  const response = await handleAsk(askFrom(IP), edges);
  expect(response.status).toBe(429);
  expect(response.headers.get("retry-after")).toBe(String(21.5 * 3600));
  expect(await response.json()).toEqual({ error: OVER_LIMIT });
  expect(edges.embed).not.toHaveBeenCalled();
  expect(edges.search).not.toHaveBeenCalled();
  expect(edges.threshold).not.toHaveBeenCalled();
  expect(model.doStreamCalls).toHaveLength(0);
  expect(edges.save).not.toHaveBeenCalled();
});

// Spec 018, AC6
test("a rejected body is not counted", async () => {
  const { edges } = fakeEdges();
  for (const [, body] of BAD_BODIES) expect((await handleAsk(post(body), edges)).status).toBe(400);
  expect(edges.count).not.toHaveBeenCalled();
  // A valid one is, so the check above can fail.
  expect(await ask(edges, IP)).toBe(200);
  expect(edges.count).toHaveBeenCalledOnce();
});

test("returns 500 when the count fails", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  // As edges.ts throws it, but with a text that quotes what must stay out.
  const denied = Object.assign(new Error(`${UPSTREAM}, from ${IP}`), { statusCode: 403, code: "42501" });
  const { edges, model } = fakeEdges({ count: async () => Promise.reject(denied) });
  const response = await handleAsk(askFrom(IP), edges);
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual(SERVER_ERROR);
  expect(log).toHaveBeenCalledExactlyOnceWith("ask: count failed (HTTP 403, 42501)");
  expect(edges.embed).not.toHaveBeenCalled();
  expect(model.doStreamCalls).toHaveLength(0);
});

// Spec 050: the daily total for all visitors, and the fallback model.

const TOTAL_REACHED = "The assistant has reached its limit of questions for today. Please try again in 22 hours.";

/** Counts like the total's row does: one count per day. */
function countingAll(asked: Record<string, number> = {}) {
  const counts = new Map(Object.entries(asked));
  return vi.fn<Edges["countAll"]>(async (dayStart) => {
    const day = dayStart.toISOString();
    counts.set(day, (counts.get(day) ?? 0) + 1);
    return counts.get(day)!;
  });
}

// Spec 050, AC6
test("answers the last question within the total and refuses the next", async () => {
  const { edges, saved } = at(NOON, { countAll: countingAll({ [TODAY]: 399 }) });
  expect(await ask(edges, IP)).toBe(200);
  // From anyone: the total isn't about who asks.
  expect(await ask(edges, "198.51.100.4")).toBe(429);
  expect(saved).toHaveLength(1);
});

test("a visitor over their own limit does not add to the total", async () => {
  const { edges } = at(NOON, { count: counting({ [`${IP} ${TODAY}`]: 4 }) });
  expect(await ask(edges, IP)).toBe(200);
  expect(edges.countAll).toHaveBeenCalledExactlyOnceWith(new Date(TODAY));
  const refused = await handleAsk(askFrom(IP), edges);
  expect(await refused.json()).toEqual({ error: expect.stringMatching(/^You've reached the limit of 5 questions/) });
  expect(edges.countAll).toHaveBeenCalledOnce();
});

test("the total starts again the next day", async () => {
  const countAll = countingAll({ [TODAY]: 400 });
  expect(await ask(at("2026-12-17T07:59:59Z", { countAll }).edges, IP)).toBe(429);
  expect(await ask(at("2026-12-17T08:00:00Z", { countAll }).edges, IP)).toBe(200);
});

test("returns 500 when the total can't be counted", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const denied = Object.assign(new Error(UPSTREAM), { statusCode: 403, code: "42501" });
  const { edges, model } = fakeEdges({ countAll: async () => Promise.reject(denied) });
  const response = await handleAsk(askFrom(IP), edges);
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual(SERVER_ERROR);
  expect(log).toHaveBeenCalledExactlyOnceWith("ask: count failed (HTTP 403, 42501)");
  expect(edges.embed).not.toHaveBeenCalled();
  expect(model.doStreamCalls).toHaveLength(0);
});

// Spec 050, AC7
test("returns 429 over the total and calls nothing else", async () => {
  const { edges, model, fallback } = at("2026-12-16T10:30:00Z", { countAll: async () => 401 });
  const response = await handleAsk(askFrom(IP), edges);
  expect(response.status).toBe(429);
  expect(response.headers.get("retry-after")).toBe(String(21.5 * 3600));
  expect(await response.json()).toEqual({ error: TOTAL_REACHED });
  expect(edges.embed).not.toHaveBeenCalled();
  expect(edges.search).not.toHaveBeenCalled();
  expect(edges.threshold).not.toHaveBeenCalled();
  expect(model.doStreamCalls).toHaveLength(0);
  expect(fallback.doStreamCalls).toHaveLength(0);
  expect(edges.save).not.toHaveBeenCalled();
});

/** A model that refuses every call with this status. The SDK would retry it, here with no wait. */
function refusing(statusCode: number) {
  return new MockLanguageModelV4({
    doStream: async () => {
      throw new APICallError({
        message: UPSTREAM,
        url: "https://example.test",
        requestBodyValues: {},
        statusCode,
        responseHeaders: { "retry-after-ms": "1" },
        isRetryable: true,
      });
    },
  });
}

const FALLBACK_TEXT = "Turn on Retry On Fail.";

// Spec 050, AC3
const MAIN_FAILURES: [string, () => MockLanguageModelV4][] = [
  ["its quota is used up", () => refusing(429)],
  ["another error", failingBeforeText],
  ["no text", endingWithoutText],
];

for (const [name, failure] of MAIN_FAILURES) {
  test(`the fallback answers when the main model fails before its first text: ${name}`, async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { edges, model, fallback } = fakeEdges({ model: failure() });
    const response = await handleAsk(askQuestion(), edges);
    expect(response.status).toBe(200);
    const parts = await partsOf(response);
    expect(answerText(parts)).toBe(FALLBACK_TEXT);
    expect(ofType(parts, "source-url")).toHaveLength(3);
    expect(kinds(parts).slice(-2)).toEqual(["finish", "[DONE]"]);
    // The same prompt, so the same rules and excerpts.
    expect(fallback.doStreamCalls).toHaveLength(1);
    expect(fallback.doStreamCalls[0].prompt).toEqual(model.doStreamCalls[0].prompt);
  });
}

test("the main model is tried once, without waiting", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const { edges, model } = fakeEdges({ model: refusing(429) });
  await (await handleAsk(askQuestion(), edges)).text();
  expect(model.doStreamCalls).toHaveLength(1);
  expect(log).toHaveBeenCalledExactlyOnceWith("ask: model failed (HTTP 429)");
});

test("the fallback is not called when the main model answers", async () => {
  const { edges, fallback } = fakeEdges();
  await (await handleAsk(askQuestion(), edges)).text();
  expect(fallback.doStreamCalls).toHaveLength(0);
});

// Spec 050, AC4
test.fails("returns 502 when both models fail", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const { edges, model, fallback } = fakeEdges({ model: refusing(429), fallback: refusing(503) });
  const response = await handleAsk(askQuestion(), edges);
  expect(response.status).toBe(502);
  expect(await response.json()).toEqual(UPSTREAM_ERROR);
  // Once each: before a retry, the SDK may wait up to a minute.
  expect(model.doStreamCalls).toHaveLength(1);
  expect(fallback.doStreamCalls).toHaveLength(1);
  expect(log.mock.calls).toEqual([["ask: model failed (HTTP 429)"], ["ask: fallback failed (HTTP 503)"]]);
  expect(edges.save).not.toHaveBeenCalled();
});

test("a model that stops mid-answer is not replaced", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { edges, fallback } = fakeEdges({ model: stoppingMidAnswer() });
  const parts = await partsOf(await handleAsk(askQuestion(), edges));
  expect(answerText(parts)).toBe("Open the node's ");
  expect(kinds(parts).slice(-2)).toEqual(["error", "[DONE]"]);
  expect(fallback.doStreamCalls).toHaveLength(0);
  expect(edges.save).not.toHaveBeenCalled();
});

// Spec 050, AC5
test("saves the model that answered, with its tokens and latency", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  let clock = Date.parse(NOON);
  const model = new MockLanguageModelV4({
    doStream: async () => {
      clock += 700;
      throw new Error(UPSTREAM);
    },
  });
  const { edges, saved } = fakeEdges({
    model,
    now: () => clock,
    search: async () => {
      clock += 100;
      return CHUNKS;
    },
  });
  await (await handleAsk(askQuestion(), edges)).text();
  expect(saved).toHaveLength(1);
  expect(saved[0]).toMatchObject({
    answer: FALLBACK_TEXT,
    model: "gemini-fallback",
    input_tokens: 412,
    output_tokens: 9,
    latency_ms: 800,
  });
});

// Spec 050, AC3 and AC4: the time limit on the first text

/** Waits, unless the call is given up first, as a real request does. */
const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason);
    });
  });

/** A model that opens its reply after some time, and sends the rest of the answer after some more. */
function slow(firstMs: number, restMs = 0) {
  return new MockLanguageModelV4({
    doStream: async ({ abortSignal }) => {
      await wait(firstMs, abortSignal);
      return {
        stream: new ReadableStream<StreamPart>({
          async start(controller) {
            controller.enqueue({ type: "stream-start", warnings: [] });
            controller.enqueue({ type: "text-start", id: "0" });
            controller.enqueue({ type: "text-delta", id: "0", delta: "Open the node's " });
            await wait(restMs);
            controller.enqueue({ type: "text-delta", id: "0", delta: "settings." });
            controller.enqueue({ type: "text-end", id: "0" });
            controller.enqueue({ type: "finish", finishReason: { unified: "stop", raw: "STOP" }, usage: USAGE });
            controller.close();
          },
        }),
      };
    },
  });
}

/** Asks, lets this much time go by, and gives the status and the answer, or null while the asker still waits. */
async function askFor(ms: number, edges: Edges) {
  vi.useFakeTimers();
  try {
    let result: { status: number; answer: string } | null = null;
    void handleAsk(askQuestion(), edges).then(async (response) => {
      const answer = response.ok ? answerText(await partsOf(response)) : "";
      result = { status: response.status, answer };
    });
    await vi.advanceTimersByTimeAsync(ms);
    return result;
  } finally {
    vi.useRealTimers();
  }
}

test.fails("the fallback answers when the main model sends no text in 15 seconds", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await askFor(14_900, fakeEdges({ model: slow(60_000) }).edges)).toBeNull();
  const { edges, saved } = fakeEdges({ model: slow(60_000) });
  expect(await askFor(15_100, edges)).toEqual({ status: 200, answer: FALLBACK_TEXT });
  expect(saved[0].model).toBe("gemini-fallback");
  expect(log).toHaveBeenCalledWith("ask: model (no text in 15 s) failed");
});

test("an answer that has started is not cut off", async () => {
  // The slowest first text seen from Flash-Lite (spec 013), and then a long answer.
  const { edges, fallback } = fakeEdges({ model: slow(9_600, 40_000) });
  expect(await askFor(50_000, edges)).toEqual({ status: 200, answer: "Open the node's settings." });
  expect(fallback.doStreamCalls).toHaveLength(0);
});

test.fails("returns 502 when neither model sends text in time", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const { edges } = fakeEdges({ model: slow(60_000), fallback: slow(60_000) });
  expect(await askFor(30_100, edges)).toEqual({ status: 502, answer: "" });
  expect(log.mock.calls).toEqual([
    ["ask: model (no text in 15 s) failed"],
    ["ask: fallback (no text in 15 s) failed"],
  ]);
  expect(edges.save).not.toHaveBeenCalled();
});
