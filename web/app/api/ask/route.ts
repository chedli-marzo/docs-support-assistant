import { handleAsk } from "@/lib/answer";
import { TEXTS } from "@/lib/ask";
import { edgesFromEnv, SettingError } from "@/lib/edges";

// POST /api/ask (architecture §5). The handler and its edges live in lib/; this stays thin.
export async function POST(request: Request): Promise<Response> {
  let edges;
  try {
    edges = edgesFromEnv();
  } catch (error) {
    // A SettingError names the variable, never its value. Any other message stays out of the log.
    console.error(error instanceof SettingError ? `ask: ${error.message}` : "ask: setup failed");
    return Response.json({ error: TEXTS.serverError }, { status: 500 });
  }
  return handleAsk(request, edges);
}
