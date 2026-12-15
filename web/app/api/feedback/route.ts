import { TEXTS } from "@/lib/ask";
import { rateFromEnv, SettingError } from "@/lib/edges";
import { handleFeedback } from "@/lib/feedback";

// POST /api/feedback (architecture §5). The handler and its edge live in lib/; this stays thin.
export async function POST(request: Request): Promise<Response> {
  let rate;
  try {
    rate = rateFromEnv();
  } catch (error) {
    // A SettingError names the variable, never its value. Any other message stays out of the log.
    console.error(error instanceof SettingError ? `feedback: ${error.message}` : "feedback: setup failed");
    return Response.json({ error: TEXTS.serverError }, { status: 500 });
  }
  return handleFeedback(request, rate);
}
