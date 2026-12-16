# 0015. Flash-Lite models for answers: 3.1 first, 3.5 as the fallback

- **Status:** Accepted
- **Date:** 2026-12-16
- **Amends:** [ADR 0006](0006-gemini-as-model-provider.md), which named `gemini-3.8-flash` for answers and `gemini-3.1-flash-lite` as the fallback

## Context

[ADR 0006](0006-gemini-as-model-provider.md) left open whether to swap its two answer models, because Flash allows only 20 free requests a day ([spike results](../architecture.md#spike-results-3-2026-12-07), read on 2026-12-07). Visitors, local runs and the eval share each model's requests.

Since #50, `/api/ask` calls a fallback when the first model fails before its first word. The first plan was Flash-Lite first and Flash as the fallback. On staging, Flash did take over, but its first word came after 125 seconds. The [PRD](../prd.md#3-goals-and-success-metrics) asks for under 3 seconds in 95% of requests.

So the models were timed on 2026-12-16 with the project's free key, with about 700 tokens of prompt, no SDK and no retries:

| Model | First word | Free requests per day |
| --- | --- | --- |
| `gemini-3.1-flash-lite` | 1.0 s, 0.6 s, 3.7 s | 500 |
| `gemini-3.5-flash-lite` | 5.1 s, 5.7 s, 3.9 s | 500 |
| `gemini-3.8-flash` | 39.4 s, and 18.2 s at its "low" thinking level | 20 (read on 2026-12-07) |

The two 500s were read in AI Studio the same day.

## Decision

`GEMINI_MODEL` is `gemini-3.1-flash-lite`, and `GEMINI_FALLBACK_MODEL` is `gemini-3.5-flash-lite`. Both names come only from the environment, with no default in code, as [ADR 0013](0013-answer-model-required-with-no-default.md) asks. [`web/.env.example`](../../web/.env.example) shows the current values.

Each model is called once and has 15 seconds to send its first text. After that, the first model hands over to the fallback, and the fallback ends in an error.

## Alternatives considered

- **Flash first (ADR 0006).** It may answer better, though nobody has measured that on our questions. But it is far too slow to start on this key, and 20 answers a day can't carry the visitors or the eval's 40 questions.
- **Flash as the fallback.** An asker would wait 18 seconds or more for it, after the first model has failed.
- **3.5 Flash-Lite first.** It is the newer model, but it took longer to start in every call.
- **Flash-Lite alone, with no fallback.** Less code. But any failure of that model would be an error for the asker. The spike already saw one call fail before its first word and work on a retry.

## Consequences

- Nearly every answer comes from one model, so the eval scores the model that visitors really get.
- The fallback has its own 500 requests a day, so it can stand in for a whole day.
- An answer from the fallback starts later than the PRD's 3 seconds. It is for the rare case when the first model fails.
- The timings are 2 or 3 calls per model, on one day. Free-tier speed can change without notice, so it is measured again once the site is deployed (#19).
- Nobody has compared the models' answers on our questions. If the M4 eval scores the first model below the PRD's 80%, this choice is looked at again. Changing a model is a change of one variable.
- The daily total for all visitors (400) is set from the first model's 500. If that number changes, `RATE_LIMIT_TOTAL_PER_DAY` changes with it.
