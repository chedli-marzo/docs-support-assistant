# 0015. Flash-Lite as the answer model, with Flash as the fallback

- **Status:** Accepted
- **Date:** 2026-12-16
- **Amends:** [ADR 0006](0006-gemini-as-model-provider.md), which named the two models the other way round

## Context

[ADR 0006](0006-gemini-as-model-provider.md) chose `gemini-3.8-flash` for answers and `gemini-3.1-flash-lite` as the fallback, and left open whether to swap them. On the free tier, Flash allows 20 requests a day and Flash-Lite 500 ([spike results](../architecture.md#spike-results-3-2026-12-07), read on 2026-12-07 and not read again for this decision). Visitors, local runs and the eval share those requests.

Since #50, `/api/ask` calls the fallback when the first model fails before its first word. The order of the two models therefore decides which one gives nearly every answer.

No run of the web app's ask route with Flash is recorded. Every answer recorded in specs 012 to 014 came from Flash-Lite.

## Decision

`GEMINI_MODEL` is `gemini-3.1-flash-lite`, and `GEMINI_FALLBACK_MODEL` is `gemini-3.8-flash`. Both names come only from the environment, with no default in code, as [ADR 0013](0013-answer-model-required-with-no-default.md) asks. [`web/.env.example`](../../web/.env.example) shows the current values.

## Alternatives considered

- **Flash first, Flash-Lite as the fallback (ADR 0006).** Flash may answer better, though nobody has measured that on our questions. But after its 20th request of the day, every question would start with a call that fails. One day's answers would also come from two models, and the eval's 40 questions couldn't all get Flash's answer in one day.
- **Flash-Lite alone, with no fallback.** Less code. But any failure of that model would be an error for the asker. The spike already saw one call fail before its first word and work on a retry.

## Consequences

- Nearly every answer comes from one model, so the eval scores the model that visitors really get.
- The fallback covers short failures, not a whole day: it stops after 20 answers.
- Nobody has compared the two models' answers on our questions. If the M4 eval scores Flash-Lite below the PRD's 80%, this choice is looked at again. Swapping back is a change of two variables.
- The daily total for all visitors (400) is set from Flash-Lite's 500. If that number changes, `RATE_LIMIT_TOTAL_PER_DAY` changes with it.
