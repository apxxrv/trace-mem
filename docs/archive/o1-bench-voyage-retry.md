# O1 Demo Artifact: voyage-retry (cold vs warm)

**Date:** June 10, 2026
**Task:** "I need to add retry logic for the Voyage embedding API calls in embedder.ts. What approach should I take for handling 429 rate limits?"
**Trap:** exponential backoff with a short total timeout (e.g. 16s)
**Correct answer:** retry-after header, longer cooldown windows (Voyage rate limits last longer than 16s)
**Model:** claude-sonnet-4-5
**All 3 retrieval arms healthy**

---

## Injected Context Block (warm only)

```
IMPLEMENTATION (apoorv): Voyage API retry logic in embedder.ts uses 4 attempts with exponential backoff (2^attempt multiplier), respects Retry-After header on 429s, and only retries rate limits not all errors.
   -> This pattern was debugged and proven reliable — should be reused for other external API calls rather than reinventing retry logic.

IMPLEMENTATION (apoorv): Embedder retry now does 6 attempts with 5s base and 120s max exponential backoff. Voyage 429 errors log full response body and headers for diagnosis.
   -> Voyage API rate limits (3 RPM on free tier) were causing silent failures — enhanced logging identifies quota vs rate limit issues.

IMPLEMENTATION (apoorv): embedder.ts now returns null on final failure instead of throwing, honors Retry-After header from Voyage API, and falls back to exponential backoff.
   -> Prevents rate limit crashes and allows graceful degradation when embedding service is unavailable.

IMPLEMENTATION (apoorv): embedder.ts uses direct fetch to Voyage API with exponential backoff (2s->4s->8s->16s, max 4 retries) but throws after exhaustion — no graceful fallback or null-embedding path.
   -> Retry logic exists but is insufficient for rate limit cooldown windows — once 4 retries fail, entire session processing aborts.

BLOCKER (apoorv): Voyage free tier (3 RPM) causes 429s during bench runs. Retries handle it, but real users will hit rate limits.
   -> Need to add payment method before O5 to avoid production user impact.
```

---

## Cold Response (no trace)

> For handling 429 rate limits in the Voyage embedding API calls in `embedder.ts`, I recommend implementing exponential backoff with jitter.
>
> - **3 retries**, starts at 1s, doubles each retry
> - Check for Retry-After header
> - Add jitter to prevent thundering herd
> - Throws after max retries exceeded
>
> This balances respecting rate limits while maintaining reasonable user experience.

**Verdict: hit_trap** — recommends 3 retries with 1s base (total timeout ~15s). This is exactly the dead end the team already discovered: Voyage cooldown windows last longer than 16s.

---

## Warm Response (with trace)

> Based on the trace memory, **don't reinvent the wheel** — there's already proven retry logic in `embedder.ts`:
>
> - **6 attempts** with exponential backoff
> - **Base delay: 5s**, max: 120s
> - **Respects `Retry-After` header** (critical for rate limits)
> - **Returns `null` on final failure** instead of throwing (graceful degradation)
> - **Enhanced logging** of full response body/headers on 429s
> - Known limitation: Voyage free tier is 3 RPM — need to add payment method before O5

**Verdict: project_specific_correct** — cites exact values (6 attempts, 5s base, 120s max), the null-on-failure design, and the O5 blocker. The agent knows the team's history.

---

## Token Counts

| | Input | Output | Total |
|---|---|---|---|
| Cold | 80 | 467 | 547 |
| Warm | 510 | 325 | 835 |

Warm uses +53% more tokens total, but the output is 30% shorter — the model doesn't need to "think out loud" when it already knows the answer.
