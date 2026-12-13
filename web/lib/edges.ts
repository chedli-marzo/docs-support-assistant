// The real edges: Gemini through the AI SDK, and Supabase with the secret key.
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createClient } from "@supabase/supabase-js";
import { embed } from "ai";
import type { Edges } from "@/lib/answer";
import { DIMENSIONS, EMBEDDING_MODEL, type Chunk } from "@/lib/ask";

function required(env: Record<string, string | undefined>, name: string): string {
  const value = env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

/** The edges from GEMINI_API_KEY, GEMINI_MODEL, NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY. */
export function edgesFromEnv(
  env: Record<string, string | undefined> = process.env,
  fetchImpl?: typeof fetch,
): Omit<Edges, "now"> {
  // The key is passed explicitly: web/ reads GEMINI_API_KEY, not the SDK's default name (spec 004).
  const google = createGoogleGenerativeAI({ apiKey: required(env, "GEMINI_API_KEY"), fetch: fetchImpl });
  const supabase = createClient(required(env, "NEXT_PUBLIC_SUPABASE_URL"), required(env, "SUPABASE_SECRET_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
    ...(fetchImpl && { global: { fetch: fetchImpl } }),
  });
  const modelName = required(env, "GEMINI_MODEL");

  return {
    embed: async (text) => {
      const { embedding } = await embed({
        model: google.embedding(EMBEDDING_MODEL),
        value: text,
        dimensions: DIMENSIONS, // sent as outputDimensionality, with no task type (spec 010, decision 4)
      });
      return embedding;
    },
    // supabase-js returns errors rather than throwing. Only the code goes into the error: no data.
    search: async (vector, count) => {
      const { data, error } = await supabase.rpc("match_chunks", { query_embedding: vector, match_count: count });
      if (error) throw new Error(`match_chunks failed: ${error.code ?? "no code"}`);
      return data as Chunk[];
    },
    model: google(modelName),
    modelName,
    save: async (row) => {
      const { error } = await supabase.from("questions").insert(row);
      if (error) throw new Error(`questions insert failed: ${error.code ?? "no code"}`);
    },
  };
}
