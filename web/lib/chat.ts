import type { UIMessage } from "ai";

/** The text of the asker's latest question: the only thing the page sends to /api/ask. */
export function questionText(messages: UIMessage[]): string {
  const question = messages.findLast((message) => message.role === "user");
  return question?.parts.map((part) => (part.type === "text" ? part.text : "")).join("") ?? "";
}

/** The message to show for a failed request (its JSON body's `error`) or an `error` part. */
export function errorText(error: Error): string {
  // A failed request's message is its raw response body, such as {"error":"…"}.
  try {
    const body: unknown = JSON.parse(error.message);
    if (typeof body === "object" && body !== null && "error" in body && typeof body.error === "string") {
      return body.error;
    }
  } catch {
    // Not JSON: an `error` part's errorText, shown as it is.
  }
  return error.message;
}
