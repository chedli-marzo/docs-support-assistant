// The answer flow's pure core: no AI SDK, Supabase or Next import (CLAUDE.md, code style).

/** A row returned by match_chunks: one chunk of a docs page, with its similarity. */
export type Chunk = {
  url: string;
  heading_anchor: string | null;
  content: string;
  similarity: number;
};

/** One source link, as streamed in a source-url part and saved in questions.sources. */
export type Source = { url: string; title: string };

/** One questions row, as saved by the route. */
export type QuestionRow = {
  id: string;
  question: string;
  answer: string;
  sources: Source[];
  best_score: number | null;
  latency_ms: number;
  input_tokens: number | null;
  output_tokens: number | null;
  model: string | null;
  embedding_model: string;
};

/** The question from a raw request body, or null when the body breaks the rules (400). */
export function parseQuestion(body: string): string | null {
  void body;
  throw new Error("not implemented");
}

/** The text embedded for a question (spec 010, decision 4). */
export function queryText(question: string): string {
  void question;
  throw new Error("not implemented");
}

/** Up to 3 distinct links from the chunks, best first. */
export function pickSources(chunks: Chunk[]): Source[] {
  void chunks;
  throw new Error("not implemented");
}

/** The system text and the prompt for the answer model. */
export function buildPrompt(
  question: string,
  chunks: Chunk[],
): { system: string; prompt: string } {
  void question;
  void chunks;
  throw new Error("not implemented");
}
