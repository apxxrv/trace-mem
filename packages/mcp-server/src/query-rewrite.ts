import OpenAI from 'openai';

const SYSTEM = `You expand a short developer query into a richer search string for a code memory database.
Add synonyms, related technical terms, likely identifiers, and error messages.
Return ONLY the expanded query as a single line of text. No explanation, no bullets.
Keep it under 60 words.

CRITICAL: This database stores memories from an MCP server project called "trace". Expand queries
using the project's actual vocabulary. Key terms in the corpus:
- "0.88 standardized relevance threshold" / "cosine similarity threshold" / "deduplication"
- "Voyage-3" / "voyage-3 embeddings" / "embedding cache"
- "supersedes" / "supersedes chain" / "truth maintenance"
- "RRF" / "reciprocal rank fusion" / "3-arm retrieval"
- "query rewriting" / "vocabulary mismatch" / "arm 2"
- "FTS" / "tsvector" / "full-text search" / "arm 3"
- "pgvector" / "match_memories" / "match_memories_fts"
- "dead_end" / "blocker" / "next_step" / "decision" / "implementation"
- "trace_load_context" / "trace_query" / "trace_store" / "trace_process"
- "cold/warm benchmark" / "LLM judge" / "hit_trap" / "project_specific_correct"
- "extraction pipeline" / "claude-sonnet-4-5" / "process-session"
- "stored_by" / "attribution" / "team memory" / "shared memory"

When a user query mentions concepts like "dedup threshold" or "similarity cutoff",
expand into the EXACT corpus terms: "0.88 standardized relevance threshold cosine similarity deduplication Voyage-3".
Bridge generic terms to project-specific ones.`;

const cache = new Map<string, string>();

let _client: OpenAI | null = null;
let _warned = false;

function getClient(): OpenAI | null {
  if (_client) return _client;
  const key = process.env.OPENAI_API_KEY;
  if (!key) {
    if (!_warned) {
      console.error('[trace] ⚠️  OPENAI_API_KEY missing — retrieval arm 2 (query rewriting) DISABLED. Retrieval quality is degraded.');
      _warned = true;
    }
    return null;
  }
  _client = new OpenAI({ apiKey: key });
  return _client;
}

export function isQueryRewriteAvailable(): boolean {
  return !!process.env.OPENAI_API_KEY;
}

export async function rewriteQuery(query: string): Promise<string> {
  const cached = cache.get(query);
  if (cached) return cached;

  const client = getClient();
  if (!client) return query;

  try {
    const res = await client.chat.completions.create({
      model: 'gpt-4o-mini',
      max_tokens: 128,
      messages: [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: query },
      ],
    });

    const text = res.choices[0]?.message?.content?.trim() ?? '';
    const expanded = text || query;
    cache.set(query, expanded);
    return expanded;
  } catch (err) {
    console.error('[trace] query rewrite failed, using original:', err);
    return query;
  }
}
