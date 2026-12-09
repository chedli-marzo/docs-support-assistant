# 0007. Functional core, imperative shell

- **Status:** Accepted
- **Date:** 2026-12-07

## Context

The codebase is small: one Python API, one Python ingest job and one Next.js app ([architecture §9](../architecture.md#9-repo-layout)). Most of its logic decides things: whether to answer or say "I don't know", how similar two vectors are, how to build the prompt, which sources to show, how to chunk a page, and whether a visitor is over the rate limit. The rest talks to the outside world: HTTP routes, Gemini, pgvector in Supabase and the ONNX session. Tests must never call Gemini or Supabase. We want loose coupling between modules and high cohesion inside each one, without the cost of a layered framework.

## Decision

We use a functional core with an imperative shell. Pure functions over plain data (frozen dataclasses, Pydantic models) hold the logic. The edges (routes, the Gemini client, pgvector, the ONNX session) do the I/O and are injected, with `Depends` in Python or as arguments in TypeScript. Edges depend on the core, never the reverse. This keeps Clean Architecture's dependency rule without its layers.

Classes are used only where they hold a client. A `typing.Protocol` is added only once two real implementations exist, as the v1 Gemini embedder and the v2 MiniLM embedder will. The exact rules are in [`CLAUDE.md` → Code style](../../CLAUDE.md#code-style). This record gives the reasons.

## Alternatives considered

- **Layered Clean Architecture,** with entities, use cases and adapters in separate folders. It enforces the same dependency rule through folder structure, but for a codebase this size it adds files and indirection without adding safety.
- **Object-oriented layers,** with Repository, Service and Factory classes. They spread each piece of logic across several classes and interfaces with one implementation each, which makes the logic harder to test and to follow.

## Consequences

- Core logic is tested with plain inputs and no fakes. Only the edges are faked, through `app.dependency_overrides` in Python or mocks in TypeScript.
- There are fewer files and less indirection to read and review.
- Readers who expect layers find no `use_cases/` or `repositories/` folders.
- The boundary is kept by convention and review, not by folder structure. A core module that imports `fastapi`, `google.genai`, Supabase or ONNX Runtime must be caught in review.
- We revisit this if the codebase grows past what one reviewer can hold.
