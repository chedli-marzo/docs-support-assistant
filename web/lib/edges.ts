// The real edges: Gemini through the AI SDK, and Supabase with the secret key.
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createClient } from "@supabase/supabase-js";
import { embed } from "ai";
import type { Edges } from "@/lib/answer";
import { DIMENSIONS, EMBEDDING_MODEL, GEMINI_WAIT_MS, type Chunk } from "@/lib/ask";
import type { Rate } from "@/lib/feedback";
import { hashIp } from "@/lib/limit";

/** A missing or malformed env variable. The message names the variable, never its value. */
export class SettingError extends Error {}

function required(env: Record<string, string | undefined>, name: string): string {
  const value = env[name];
  if (!value) throw new SettingError(`${name} is not set`);
  return value;
}

function wholeNumber(env: Record<string, string | undefined>, name: string): number {
  const value = required(env, name);
  if (!/^[1-9]\d*$/.test(value)) throw new SettingError(`${name} is not a whole number of 1 or more`);
  return Number(value);
}

/** The total's row in rate_limits. A visitor's hash is 64 hex characters, so it can't be this. */
const ALL_VISITORS = "all";

/** supabase-js returns errors rather than throwing. Keep the HTTP status and PostgREST's code for the log, not the server's text. */
function supabaseError(what: string, statusCode: number, code: string | undefined) {
  return Object.assign(new Error(`${what} failed`), { statusCode, code });
}

/** The Supabase client with the secret key, from NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY. */
function supabaseFromEnv(env: Record<string, string | undefined>, fetchImpl?: typeof fetch) {
  const url = required(env, "NEXT_PUBLIC_SUPABASE_URL");
  // Checked here, so supabase-js never throws its own message about it.
  if (!/^https?:\/\//.test(url) || !URL.canParse(url)) throw new SettingError("NEXT_PUBLIC_SUPABASE_URL is not a URL");
  return createClient(url, required(env, "SUPABASE_SECRET_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
    ...(fetchImpl && { global: { fetch: fetchImpl } }),
  });
}

/** The edges from every variable in .env.example but the publishable key. */
export function edgesFromEnv(
  env: Record<string, string | undefined> = process.env,
  fetchImpl?: typeof fetch,
): Omit<Edges, "now"> {
  // The key is passed explicitly: web/ reads GEMINI_API_KEY, not the SDK's default name (spec 004).
  const google = createGoogleGenerativeAI({ apiKey: required(env, "GEMINI_API_KEY"), fetch: fetchImpl });
  const supabase = supabaseFromEnv(env, fetchImpl);
  const modelName = required(env, "GEMINI_MODEL");
  const fallbackName = required(env, "GEMINI_FALLBACK_MODEL");
  const secret = required(env, "RATE_LIMIT_SECRET");
  const limit = wholeNumber(env, "RATE_LIMIT_PER_DAY");
  const total = wholeNumber(env, "RATE_LIMIT_TOTAL_PER_DAY");

  /** Adds 1 to a row of rate_limits for this day, and returns its new count. */
  const countRow = async (key: string, dayStart: Date) => {
    const { data, error, status } = await supabase.rpc("count_question", {
      p_ip_hash: key,
      p_window_start: dayStart.toISOString(),
    });
    if (error) throw supabaseError("count_question", status, error.code);
    return data as number;
  };

  return {
    limit,
    count: (ip, dayStart) => countRow(hashIp(ip, secret), dayStart),
    total,
    countAll: (dayStart) => countRow(ALL_VISITORS, dayStart),
    embed: async (text) => {
      const { embedding } = await embed({
        model: google.embedding(EMBEDDING_MODEL),
        value: text,
        dimensions: DIMENSIONS, // sent as outputDimensionality, with no task type (spec 010, decision 4)
        // Over all tries: the SDK may wait up to a minute before each retry.
        abortSignal: AbortSignal.timeout(GEMINI_WAIT_MS),
      });
      return embedding;
    },
    search: async (vector, count) => {
      const { data, error, status } = await supabase.rpc("match_chunks", { query_embedding: vector, match_count: count });
      if (error) throw supabaseError("match_chunks", status, error.code);
      return data as Chunk[];
    },
    threshold: async () => {
      const { data, error, status } = await supabase.from("settings").select("threshold_v1").single();
      if (error) throw supabaseError("settings", status, error.code);
      return data.threshold_v1 as number;
    },
    model: google(modelName),
    modelName,
    fallback: google(fallbackName),
    fallbackName,
    save: async (row) => {
      const { error, status } = await supabase.from("questions").insert(row);
      if (error) throw supabaseError("questions insert", status, error.code);
    },
  };
}

/** Saves a rating. It needs no Gemini variable. */
export function rateFromEnv(env: Record<string, string | undefined> = process.env, fetchImpl?: typeof fetch): Rate {
  const supabase = supabaseFromEnv(env, fetchImpl);
  return async ({ question_id, rating }) => {
    // The updated row's id comes back, so no row means no such question.
    const { data, error, status } = await supabase
      .from("questions")
      .update({ rating })
      .eq("id", question_id)
      .select("id");
    if (error) throw supabaseError("questions update", status, error.code);
    return data.length > 0;
  };
}
