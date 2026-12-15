/**
 * A route's failure log: the stage, plus the HTTP status and a short error code when there are any.
 * Never the error's own text, which may quote secrets.
 */
export const failureLog = (route: string) => (stage: string, error?: unknown) => {
  // After its retries, the AI SDK throws a RetryError: the status is on its last error.
  const cause = (error as { lastError?: unknown } | undefined)?.lastError ?? error;
  const { statusCode, code } = (cause ?? {}) as { statusCode?: unknown; code?: unknown };
  const details = [
    typeof statusCode === "number" ? `HTTP ${statusCode}` : "",
    // Codes such as PGRST202 or 42501. Anything else could be any text, so it stays out.
    typeof code === "string" && /^[A-Z0-9_]{1,16}$/.test(code) ? code : "",
  ].filter(Boolean);
  console.error(`${route}: ${stage} failed${details.length ? ` (${details.join(", ")})` : ""}`);
};
