// The real edges: Gemini through the AI SDK, and Supabase with the secret key.
import type { Edges } from "@/lib/answer";

/** The edges from GEMINI_API_KEY, GEMINI_MODEL, NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY. */
export function edgesFromEnv(
  env: Record<string, string | undefined> = process.env,
  fetchImpl?: typeof fetch,
): Omit<Edges, "now"> {
  void env;
  void fetchImpl;
  throw new Error("not implemented");
}
