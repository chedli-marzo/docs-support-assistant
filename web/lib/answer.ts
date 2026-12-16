// The ask route's shell: wires the edges around the core and writes the stream (architecture §5).
import { createUIMessageStream, createUIMessageStreamResponse, streamText, type LanguageModel } from "ai";
import {
  buildPrompt,
  DIMENSIONS,
  DONT_KNOW,
  EMBEDDING_MODEL,
  GEMINI_WAIT_MS,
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
import { clientIp, dayOf, limitText, totalText } from "@/lib/limit";
import { failureLog } from "@/lib/log";

/** Everything handleAsk talks to. Tests pass fakes; edges.ts builds the real ones. */
export type Edges = {
  /** Questions a visitor may ask per day. */
  limit: number;
  /** Counts a question for this IP address on the day that starts then, and returns the day's count. */
  count: (ip: string, dayStart: Date) => Promise<number>;
  /** Questions all visitors together may ask per day. */
  total: number;
  /** Counts a question in the total of the day that starts then, and returns that total. */
  countAll: (dayStart: Date) => Promise<number>;
  embed: (text: string) => Promise<number[]>;
  search: (vector: number[], count: number) => Promise<Chunk[]>;
  /** The lowest best similarity that gets an answer, for EMBEDDING_MODEL. */
  threshold: () => Promise<number>;
  model: LanguageModel;
  modelName: string;
  /** Answers when the model fails before its first text. */
  fallback: LanguageModel;
  fallbackName: string;
  save: (row: QuestionRow) => Promise<void>;
  /** Milliseconds, for latency_ms. Defaults to Date.now. */
  now?: () => number;
};

type ModelParts = AsyncIterator<{ type: string; text?: string; error?: unknown }>;

const errorResponse = (status: number, error: string) => Response.json({ error }, { status });

const logFailure = failureLog("ask");

/** The model's first text. Throws when it fails or ends before any text. */
async function firstText(parts: ModelParts): Promise<string> {
  for (;;) {
    const { done, value } = await parts.next();
    if (done) throw new Error("the model ended with no text");
    if (value.type === "error") throw value.error;
    if (value.type === "text-delta") return value.text ?? "";
  }
}

/** An answer whose first text has arrived: from which model, and the rest of its stream. */
type Started = {
  stage: "model" | "fallback";
  name: string;
  text: string;
  parts: ModelParts;
  result: ReturnType<typeof streamText>;
};

/** Calls a model once and waits for its first text. Null, and a line in the log, when it fails before that. */
async function startAnswer(
  stage: Started["stage"],
  name: string,
  call: Parameters<typeof streamText>[0],
): Promise<Started | null> {
  const slow = new AbortController();
  // Our own timer: the SDK's firstChunkMs starts only once the model has opened its reply.
  const timer = setTimeout(() => slow.abort(), GEMINI_WAIT_MS);
  const result = streamText({
    ...call,
    // No retries: the SDK may wait up to a minute before each one.
    maxRetries: 0,
    abortSignal: slow.signal,
    // Replaces the default, which logs the upstream error's text.
    onError: () => {},
  });
  const parts: ModelParts = result.fullStream[Symbol.asyncIterator]();
  try {
    return { stage, name, text: await firstText(parts), parts, result };
  } catch (error) {
    logFailure(slow.signal.aborted ? `${stage} (no text in ${GEMINI_WAIT_MS / 1000} s)` : stage, error);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** POST /api/ask: architecture §5. */
export async function handleAsk(request: Request, edges: Edges): Promise<Response> {
  const now = edges.now ?? Date.now;
  const received = now();

  const question = parseQuestion(await request.text());
  if (question === null) return errorResponse(400, TEXTS.badRequest);

  // Counted before anything uses Gemini's quota. A question that fails later stays counted (spec 018).
  const { start, secondsLeft } = dayOf(received);
  const refuse = (error: string) =>
    Response.json({ error }, { status: 429, headers: { "Retry-After": String(secondsLeft) } });
  try {
    const asked = await edges.count(clientIp(request.headers.get("x-forwarded-for")), start);
    if (asked > edges.limit) return refuse(limitText(edges.limit, secondsLeft));
    // Counted after the visitor's own limit, so one visitor can't use up the total by insisting (spec 050).
    if ((await edges.countAll(start)) > edges.total) return refuse(totalText(secondsLeft));
  } catch (error) {
    logFailure("count", error);
    return errorResponse(500, TEXTS.serverError);
  }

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

  // When the docs don't cover the question, no model is called: the fixed reply is the whole answer (spec 013).
  // Nothing is sent until the first text, so the fallback can still take over, and a failure of both is a 502 (spec 050).
  let started: Started | null = null;
  if (isCovered(chunks, threshold)) {
    const prompt = buildPrompt(question, chunks);
    started =
      (await startAnswer("model", edges.modelName, { model: edges.model, ...prompt })) ??
      (await startAnswer("fallback", edges.fallbackName, { model: edges.fallback, ...prompt }));
    if (!started) return errorResponse(502, TEXTS.upstream);
  }
  let answer = started?.text ?? DONT_KNOW;
  const latency = Math.round(now() - received);

  const stream = createUIMessageStream({
    execute: async ({ writer }) => {
      writer.write({ type: "start", messageId: questionId, messageMetadata: { question_id: questionId } });
      writer.write({ type: "text-start", id: "answer" });
      writer.write({ type: "text-delta", id: "answer", delta: answer });
      let stage: string = started?.stage ?? "save";
      try {
        while (started) {
          const { done, value } = await started.parts.next();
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

        const usage = await started?.result.usage;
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
          model: started?.name ?? null,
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
