# Spec NNN: `<issue title>`

**Issue:** #N · **Milestone:** M? · **Status:** Draft | Spec approved (date) | Plan approved (date) | Tests approved (date)

## Goal

<1 to 2 sentences: what changes for the user or the system, and why.>

## Context

- **PRD:**
- **Architecture:**
- **Invariants that apply:**
- **Depends on:**

## Scope

**In:**

- ...

**Out:**

- ...

## Interface

<API contract, function signature, CLI or UI behaviour. For an endpoint: method, path, request body, response body, status codes.>

## Data changes

<Tables, columns, migrations, settings, env variables. "None" if none.>

## Acceptance criteria

- **AC1:** Given `<state>`, when `<action>`, then `<result>`.
- **AC2:** ...

## Test plan

| Criterion | Test |
| --- | --- |
| AC1 | `test_<behaviour>` |

## Plan

<Filled by /plan-from-spec once the spec is approved: numbered steps, each with the files it touches and the criteria it covers.>

## Open questions

- ...

## Done when

- [ ] All criteria have passing tests
- [ ] Lint passes
- [ ] `/verify-spec` shows no gaps
- [ ] PR into `develop` with `Closes #N`
