import { expect, test, vi } from "vitest";
import type { QuestionRow } from "@/lib/ask";
import { edgesFromEnv } from "@/lib/edges";

const ENV = {
  GEMINI_API_KEY: "AIza-fake-key",
  GEMINI_MODEL: "gemini-3.8-flash",
  NEXT_PUBLIC_SUPABASE_URL: "https://project-ref.supabase.co",
  SUPABASE_SECRET_KEY: "sb_secret_fake",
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

// AC3

test.fails("embeds the question as a search query at 768 dimensions", async () => {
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

test.fails("searches for the 5 closest chunks through match_chunks", async () => {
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

test.fails("calls the model named by GEMINI_MODEL", () => {
  const edges = edgesFromEnv(ENV, fakeFetch(200).fetchImpl);
  expect(edges.modelName).toBe("gemini-3.8-flash");
  expect(typeof edges.model === "string" ? edges.model : edges.model.modelId).toBe("gemini-3.8-flash");
});

// AC7

test.fails("saves the row into questions", async () => {
  const { fetchImpl, calls } = fakeFetch(201);
  await edgesFromEnv(ENV, fetchImpl).save(ROW);
  expect(calls).toHaveLength(1);
  expect(withoutQuery(calls[0].url)).toBe("https://project-ref.supabase.co/rest/v1/questions");
  expect(calls[0].init.method).toBe("POST");
  expect(new Headers(calls[0].init.headers).get("apikey")).toBe("sb_secret_fake");
  expect(jsonBody(calls[0].init)).toEqual(ROW);
});

// Added (AC9): supabase-js returns errors instead of throwing, and handleAsk needs a throw.
test.fails("search and save reject when Supabase answers with an error", async () => {
  const edges = edgesFromEnv(ENV, fakeFetch(500, { message: "boom" }).fetchImpl);
  await expect(edges.search(VECTOR, 5)).rejects.toThrow();
  await expect(edges.save(ROW)).rejects.toThrow();
});
