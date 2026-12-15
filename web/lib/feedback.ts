// POST /api/feedback: the request check, and the handler around it (architecture §5).
import { TEXTS } from "@/lib/ask";
import { failureLog } from "@/lib/log";

/** One rating, as the page sends it: 1 is thumbs up and -1 is thumbs down. */
export type Feedback = { question_id: string; rating: 1 | -1 };

/** Saves a rating on its question. False when no question has that id. */
export type Rate = (feedback: Feedback) => Promise<boolean>;

const BAD_REQUEST = "Send a question_id and a rating of 1 or -1.";
const NOT_FOUND = "This answer wasn't found, so it can't be rated.";
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const logFailure = failureLog("feedback");
const errorResponse = (status: number, error: string) => Response.json({ error }, { status });

/** The rating from a raw request body, or null when the body breaks the rules (400). */
function parseFeedback(body: string): Feedback | null {
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    return null;
  }
  const { question_id, rating } = (data ?? {}) as Record<string, unknown>;
  if (typeof question_id !== "string" || !UUID.test(question_id)) return null;
  if (rating !== 1 && rating !== -1) return null;
  return { question_id, rating };
}

/** POST /api/feedback: architecture §5. */
export async function handleFeedback(request: Request, rate: Rate): Promise<Response> {
  const feedback = parseFeedback(await request.text());
  if (feedback === null) return errorResponse(400, BAD_REQUEST);
  try {
    if (!(await rate(feedback))) return errorResponse(404, NOT_FOUND);
  } catch (error) {
    logFailure("save", error);
    return errorResponse(500, TEXTS.serverError);
  }
  return new Response(null, { status: 204 });
}
