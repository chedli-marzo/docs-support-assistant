// The ask route's shell: wires the edges around the core and writes the stream.
import type { LanguageModel } from "ai";
import type { Chunk, QuestionRow } from "@/lib/ask";

/** Everything handleAsk talks to. Tests pass fakes; edges.ts builds the real ones. */
export type Edges = {
  embed: (text: string) => Promise<number[]>;
  search: (vector: number[], count: number) => Promise<Chunk[]>;
  model: LanguageModel;
  modelName: string;
  save: (row: QuestionRow) => Promise<void>;
  /** Milliseconds, for latency_ms. Defaults to Date.now. */
  now?: () => number;
};

/** POST /api/ask: architecture §5. */
export async function handleAsk(
  request: Request,
  edges: Edges,
): Promise<Response> {
  void request;
  void edges;
  throw new Error("not implemented");
}
