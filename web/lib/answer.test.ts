import { APICallError, RetryError } from "ai";
import { convertArrayToReadableStream, MockLanguageModelV4 } from "ai/test";
import { afterEach, expect, test, vi } from "vitest";
import { handleAsk, type Edges } from "@/lib/answer";
import { buildPrompt, type Chunk, type QuestionRow } from "@/lib/ask";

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
    embed: vi.fn<Edges["embed"]>(async () => VECTOR),
    search: vi.fn<Edges["search"]>(async () => CHUNKS),
    model,
    modelName: "gemini-3.8-flash",
    save: vi.fn<Edges["save"]>(async (row) => {
      saved.push(row);
    }),
    // Request received at 1,000 ms, first text sent at 1,240 ms.
    now: vi.fn<() => number>().mockReturnValueOnce(1_000).mockReturnValue(1_240),
    ...overrides,
  };
  return { edges, saved, model: edges.model as MockLanguageModelV4 };
}

function post(body: string) {
  return new Request("http://localhost/api/ask", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  });
}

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

test("streams no source when no chunk is found", async () => {
  const { edges, model } = fakeEdges({ search: vi.fn<Edges["search"]>(async () => []) });
  const parts = await partsOf(await handleAsk(askQuestion(), edges));
  expect(ofType(parts, "source-url")).toEqual([]);
  expect(kinds(parts)).toContain("finish");
  // Until #13 adds the threshold gate, the model is still asked (decision 2).
  expect(model.doStreamCalls).toHaveLength(1);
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
  const { edges } = fakeEdges({ model: failingBeforeText() });
  const response = await handleAsk(askQuestion(), edges);
  expect(response.status).toBe(502);
  expect(await response.json()).toEqual(UPSTREAM_ERROR);
});

// Added in the plan (decision 8): a model that ends with no text is a failure too.
test("returns 502 when the model ends with no text", async () => {
  const { edges } = fakeEdges({ model: endingWithoutText() });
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
  ["model before its first text", { model: failingBeforeText() }],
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
