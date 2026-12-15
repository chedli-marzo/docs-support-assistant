// The ask route's shell: wires the edges around the core and writes the stream (architecture §5).
import { createUIMessageStream, createUIMessageStreamResponse, streamText, type LanguageModel } from "ai";
import {
  buildPrompt,
  DIMENSIONS,
  DONT_KNOW,
  EMBEDDING_MODEL,
  isCovered,
  isDontKnow,
  parseQuestion,
  pickSources,
  queryText,
  TEXTS,
  TOP_K,
  type Chunk,
  type QuestionRow,
} from "@/lib/ask";

/** Everything handleAsk talks to. Tests pass fakes; edges.ts builds the real ones. */
export type Edges = {
  embed: (text: string) => Promise<number[]>;
  search: (vector: number[], count: number) => Promise<Chunk[]>;
  /** The lowest best similarity that gets an answer, for EMBEDDING_MODEL. */
  threshold: () => Promise<number>;
  model: LanguageModel;
  modelName: string;
  save: (row: QuestionRow) => Promise<void>;
  /** Milliseconds, for latency_ms. Defaults to Date.now. */
  now?: () => number;
};

type ModelParts = AsyncIterator<{ type: string; text?: string; error?: unknown }>;

const errorResponse = (status: number, error: string) => Response.json({ error }, { status });

/**
 * Logs the stage, plus the HTTP status and a short error code when there are any.
 * Never the error's own text, which may quote secrets.
 */
function logFailure(stage: string, error?: unknown) {
  // After its retries, the AI SDK throws a RetryError: the status is on its last error.
  const cause = (error as { lastError?: unknown } | undefined)?.lastError ?? error;
  const { statusCode, code } = (cause ?? {}) as { statusCode?: unknown; code?: unknown };
  const details = [
    typeof statusCode === "number" ? `HTTP ${statusCode}` : "",
    // Codes such as PGRST202 or 42501. Anything else could be any text, so it stays out.
    typeof code === "string" && /^[A-Z0-9_]{1,16}$/.test(code) ? code : "",
  ].filter(Boolean);
  console.error(`ask: ${stage} failed${details.length ? ` (${details.join(", ")})` : ""}`);
}

/** The model's first text. Throws when it fails or ends before any text. */
async function firstText(parts: ModelParts): Promise<string> {
  for (;;) {
    const { done, value } = await parts.next();
    if (done) throw new Error("the model ended with no text");
    if (value.type === "error") throw value.error;
    if (value.type === "text-delta") return value.text ?? "";
  }
}

/** POST /api/ask: architecture §5. */
export async function handleAsk(request: Request, edges: Edges): Promise<Response> {
  const now = edges.now ?? Date.now;
  const received = now();

  const question = parseQuestion(await request.text());
  if (question === null) return errorResponse(400, TEXTS.badRequest);
  // Made before the row exists, so start can carry it (decision 7).
  const questionId = crypto.randomUUID();

  let vector: number[];
  try {
    vector = await edges.embed(queryText(question));
  } catch (error) {
    logFailure("embed", error);
    return errorResponse(502, TEXTS.upstream);
  }
  if (vector.length !== DIMENSIONS) {
    logFailure(`embed (${vector.length} values)`);
    return errorResponse(502, TEXTS.upstream);
  }

  // Both read the database, so they run together and either failure is a 500. Each logs its own.
  const failed = (stage: string) => (error: unknown) => {
    logFailure(stage, error);
    throw error;
  };
  let chunks: Chunk[];
  let threshold: number;
  try {
    [chunks, threshold] = await Promise.all([
      edges.search(vector, TOP_K).catch(failed("search")),
      edges.threshold().catch(failed("threshold")),
    ]);
  } catch {
    return errorResponse(500, TEXTS.serverError);
  }

  // When the docs don't cover the question, the model isn't called: the fixed reply is the whole answer (spec 013).
  // onError replaces the default, which logs the upstream error's text; failures are handled below.
  const result = isCovered(chunks, threshold)
    ? streamText({ model: edges.model, ...buildPrompt(question, chunks), onError: () => {} })
    : null;
  const parts: ModelParts | undefined = result?.fullStream[Symbol.asyncIterator]();

  // Nothing is sent until the first text: a failure before it is still a 502.
  let answer = DONT_KNOW;
  if (parts) {
    try {
      answer = await firstText(parts);
    } catch (error) {
      logFailure("model", error);
      return errorResponse(502, TEXTS.upstream);
    }
  }
  const latency = Math.round(now() - received);

  const stream = createUIMessageStream({
    execute: async ({ writer }) => {
      writer.write({ type: "start", messageId: questionId, messageMetadata: { question_id: questionId } });
      writer.write({ type: "text-start", id: "answer" });
      writer.write({ type: "text-delta", id: "answer", delta: answer });
      let stage = "model";
      try {
        while (parts) {
          const { done, value } = await parts.next();
          if (done) break;
          if (value.type === "error") throw value.error;
          if (value.type === "text-delta" && value.text) {
            answer += value.text;
            writer.write({ type: "text-delta", id: "answer", delta: value.text });
          }
        }
        writer.write({ type: "text-end", id: "answer" });
        // No source is the one sign of an "I don't know" for the page, the admin filter and the eval (architecture §5).
        const sources = isDontKnow(answer) ? [] : pickSources(chunks);
        sources.forEach((source, i) => writer.write({ type: "source-url", sourceId: String(i + 1), ...source }));

        const usage = await result?.usage;
        stage = "save";
        // Saved before finish, so a client that got finish can rate this question_id (#14).
        await edges.save({
          id: questionId,
          question,
          answer,
          sources,
          best_score: chunks[0]?.similarity ?? null,
          latency_ms: latency,
          input_tokens: usage?.inputTokens ?? null,
          output_tokens: usage?.outputTokens ?? null,
          model: result ? edges.modelName : null,
          embedding_model: EMBEDDING_MODEL,
        });
      } catch (error) {
        // The error part replaces finish, and no row is saved (decision 5).
        logFailure(stage, error);
        writer.write({ type: "error", errorText: TEXTS.stoppedEarly });
        return;
      }
      writer.write({ type: "finish" });
    },
  });
  return createUIMessageStreamResponse({ stream });
}
