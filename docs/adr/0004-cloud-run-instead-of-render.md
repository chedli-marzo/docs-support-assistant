# 0004. Cloud Run instead of Render

- **Status:** Accepted
- **Date:** 2026-12-03

## Context

In v2 the answer path runs as a FastAPI service, shipped as a Docker image with MiniLM on ONNX Runtime ([ADR 0002](0002-typescript-first-then-python-answer-path.md), [ADR 0005](0005-onnx-runtime-instead-of-pytorch.md)). It needs a free host ([PRD §7](../prd.md#7-non-functional-requirements-and-tech-stack)). The first word of an answer should arrive in under 3 seconds for 95% of requests ([PRD §3](../prd.md#3-goals-and-success-metrics)), and a demo that sleeps when idle puts that at risk ([PRD §8](../prd.md#8-risks-and-mitigations)).

## Decision

We run the FastAPI service on Google Cloud Run, in a European region on Google's free-tier list, with 0 to 1 instances, 512 MB of memory and a budget alert on the billing account. GitHub deploys it through Workload Identity Federation, with no stored key file ([architecture §7](../architecture.md#7-hosting-and-deploy)).

## Alternatives considered

- **Render.** Simpler to set up, and its free tier needs no card. But Render "spins down a Free web service that goes 15 minutes without receiving any inbound traffic", and spinning back up "takes about one minute" ([Render docs](https://render.com/docs/free), accessed 2026-12-09). The first question after an idle spell would wait far longer than the 3-second target.

## Consequences

- Cloud Run runs our own Docker image and scales to zero when idle. The PRD expects it to start in seconds ([PRD §8](../prd.md#8-risks-and-mitigations)). The v2 eval measures the real time to first word.
- It needs a Google Cloud billing account, and so a card. The one-instance cap and the budget alert limit the cost risk.
- This record quotes no Cloud Run free-tier figures: the [pricing page](https://cloud.google.com/run/pricing) could not be read as text on 2026-12-09. Check it before the first deploy.
- There is more to set up than on Render: Artifact Registry with a cleanup rule to stay inside its free storage, and Workload Identity Federation for deploys ([§7](../architecture.md#7-hosting-and-deploy)).
