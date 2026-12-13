import { handleAsk } from "@/lib/answer";
import { TEXTS } from "@/lib/ask";
import { edgesFromEnv } from "@/lib/edges";

// POST /api/ask (architecture §5). The handler and its edges live in lib/; this stays thin.
export async function POST(request: Request): Promise<Response> {
  let edges;
  try {
    edges = edgesFromEnv();
  } catch (error) {
    // "<NAME> is not set": the variable's name, never its value.
    console.error(`ask: ${(error as Error).message}`);
    return Response.json({ error: TEXTS.serverError }, { status: 500 });
  }
  return handleAsk(request, edges);
}
