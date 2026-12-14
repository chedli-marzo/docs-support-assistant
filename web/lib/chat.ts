import type { UIMessage } from "ai";

/** The text of the asker's latest question: the only thing the page sends to /api/ask. */
export function questionText(messages: UIMessage[]): string {
  void messages;
  throw new Error("not implemented");
}

/** The message to show for a failed request (its JSON body's `error`) or an `error` part. */
export function errorText(error: Error): string {
  void error;
  throw new Error("not implemented");
}
