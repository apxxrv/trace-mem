import { createHash } from 'crypto';
import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';

// Multi-provider embedding: bedrock (Titan V2) | openai (text-embedding-3-small) | voyage
// All produce 1024-dim vectors — pgvector column unchanged.
type EmbeddingProvider = 'bedrock' | 'openai' | 'voyage';

const PROVIDER: EmbeddingProvider = (process.env.EMBEDDING_PROVIDER as EmbeddingProvider) || 'bedrock';
const MAX_RETRIES = 6;
const RETRY_BASE_MS = 5000;
const MAX_WAIT_MS = 120_000;

const CACHE_PATH = join(process.cwd(), '.embedding-cache.json');

let embeddingCache: Record<string, number[]> = {};
try {
  embeddingCache = JSON.parse(readFileSync(CACHE_PATH, 'utf-8'));
} catch {}

const MODEL_TAG: Record<EmbeddingProvider, string> = {
  bedrock: 'titan-v2',
  openai: 'emb3-small',
  voyage: 'voyage-3',
};

function cacheKey(text: string): string {
  return `${MODEL_TAG[PROVIDER]}:${createHash('sha256').update(text).digest('hex').slice(0, 16)}`;
}

function persistCache(): void {
  try { writeFileSync(CACHE_PATH, JSON.stringify(embeddingCache)); } catch {}
}

export function getEmbeddingProvider(): string {
  return PROVIDER;
}

// ─── Provider: Bedrock Titan Text Embeddings V2 ───
// 1024-dim natively, us-east-2 sandbox, uses AWS credentials from env/profile

async function bedrockEmbed(input: string[]): Promise<number[][] | null> {
  const { BedrockRuntimeClient, InvokeModelCommand } = await import('@aws-sdk/client-bedrock-runtime');
  const client = new BedrockRuntimeClient({
    region: process.env.AWS_REGION || 'us-east-2',
  });

  const results: number[][] = [];

  for (const text of input) {
    let lastError: Error | null = null;
    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      try {
        const command = new InvokeModelCommand({
          modelId: 'amazon.titan-embed-text-v2:0',
          contentType: 'application/json',
          accept: 'application/json',
          body: JSON.stringify({
            inputText: text,
            dimensions: 1024,
            normalize: true,
          }),
        });

        const response = await client.send(command);
        const body = JSON.parse(new TextDecoder().decode(response.body));
        results.push(body.embedding);
        break;
      } catch (err: any) {
        lastError = err;
        if (err.name === 'ThrottlingException' || err.$metadata?.httpStatusCode === 429) {
          const waitMs = Math.min(RETRY_BASE_MS * Math.pow(2, attempt), MAX_WAIT_MS);
          console.error(`[trace] ⚠️  Bedrock 429 (attempt ${attempt + 1}/${MAX_RETRIES}) — waiting ${(waitMs / 1000).toFixed(1)}s`);
          await new Promise(r => setTimeout(r, waitMs));
          continue;
        }
        console.error(`[trace] ⚠️  Bedrock embed error: ${err.message}`);
        break;
      }
    }
    if (results.length < input.indexOf(text) + 1) {
      console.error(`[trace] ⚠️  Bedrock embedding failed for text — returning null`);
      return null;
    }
  }

  return results;
}

// ─── Provider: OpenAI text-embedding-3-small ───
// 1024-dim via dimensions param, uses OPENAI_API_KEY

async function openaiEmbed(input: string[]): Promise<number[][] | null> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    console.error('[trace] ⚠️  OPENAI_API_KEY missing for embedding');
    return null;
  }

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    const res = await fetch('https://api.openai.com/v1/embeddings', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'text-embedding-3-small',
        input,
        dimensions: 1024,
      }),
    });

    if (res.ok) {
      const json = await res.json() as { data: { embedding: number[]; index: number }[] };
      return json.data.sort((a, b) => a.index - b.index).map(d => d.embedding);
    }

    if (res.status === 429) {
      const retryAfter = res.headers.get('retry-after');
      const waitMs = retryAfter
        ? Math.min(Math.ceil(parseFloat(retryAfter) * 1000), MAX_WAIT_MS)
        : Math.min(RETRY_BASE_MS * Math.pow(2, attempt), MAX_WAIT_MS);
      console.error(`[trace] ⚠️  OpenAI embed 429 (attempt ${attempt + 1}/${MAX_RETRIES}) — waiting ${(waitMs / 1000).toFixed(1)}s`);
      await new Promise(r => setTimeout(r, waitMs));
      continue;
    }

    const body = await res.text();
    console.error(`[trace] ⚠️  OpenAI embed error: ${res.status} ${body}`);
    return null;
  }

  console.error(`[trace] ⚠️  OpenAI embedding failed after ${MAX_RETRIES} retries`);
  return null;
}

// ─── Provider: Voyage-3 (legacy) ───

async function voyageEmbed(input: string[]): Promise<number[][] | null> {
  const apiKey = process.env.VOYAGE_API_KEY;
  if (!apiKey) {
    console.error('[trace] ⚠️  VOYAGE_API_KEY missing for embedding');
    return null;
  }

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    const res = await fetch('https://api.voyageai.com/v1/embeddings', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ model: 'voyage-3', input }),
    });

    if (res.ok) {
      const json = await res.json() as { data: { embedding: number[] }[] };
      return json.data.map(d => d.embedding);
    }

    if (res.status === 429) {
      const retryAfter = res.headers.get('retry-after') || res.headers.get('Retry-After');
      const waitMs = retryAfter
        ? Math.min(Math.ceil(parseFloat(retryAfter) * 1000), MAX_WAIT_MS)
        : Math.min(RETRY_BASE_MS * Math.pow(2, attempt), MAX_WAIT_MS);
      console.error(`[trace] ⚠️  Voyage 429 (attempt ${attempt + 1}/${MAX_RETRIES}) — waiting ${(waitMs / 1000).toFixed(1)}s`);
      await new Promise(r => setTimeout(r, waitMs));
      continue;
    }

    const body = await res.text();
    console.error(`[trace] ⚠️  Voyage embed error: ${res.status} ${body}`);
    return null;
  }

  console.error(`[trace] ⚠️  Voyage embedding failed after ${MAX_RETRIES} retries`);
  return null;
}

// ─── Unified interface ───

async function embedRaw(input: string[]): Promise<number[][] | null> {
  switch (PROVIDER) {
    case 'bedrock': return bedrockEmbed(input);
    case 'openai': return openaiEmbed(input);
    case 'voyage': return voyageEmbed(input);
    default:
      console.error(`[trace] ⚠️  Unknown EMBEDDING_PROVIDER: ${PROVIDER}, falling back to bedrock`);
      return bedrockEmbed(input);
  }
}

export async function embed(text: string): Promise<number[] | null> {
  const key = cacheKey(text);
  if (embeddingCache[key]) return embeddingCache[key];

  const result = await embedRaw([text]);
  if (result) {
    embeddingCache[key] = result[0];
    persistCache();
    return result[0];
  }
  return null;
}

export async function embedBatch(texts: string[]): Promise<(number[] | null)[]> {
  if (!texts.length) return [];

  const results: (number[] | null)[] = new Array(texts.length).fill(null);
  const uncached: { index: number; text: string }[] = [];

  for (let i = 0; i < texts.length; i++) {
    const key = cacheKey(texts[i]);
    if (embeddingCache[key]) {
      results[i] = embeddingCache[key];
    } else {
      uncached.push({ index: i, text: texts[i] });
    }
  }

  if (!uncached.length) return results;

  // Bedrock doesn't support batch — send individually
  // OpenAI and Voyage support batch natively
  if (PROVIDER === 'bedrock') {
    for (const { index, text } of uncached) {
      const single = await embedRaw([text]);
      if (single) {
        const key = cacheKey(text);
        embeddingCache[key] = single[0];
        results[index] = single[0];
      }
    }
    persistCache();
  } else {
    const apiResult = await embedRaw(uncached.map(u => u.text));
    if (apiResult) {
      for (let i = 0; i < uncached.length; i++) {
        const key = cacheKey(uncached[i].text);
        embeddingCache[key] = apiResult[i];
        results[uncached[i].index] = apiResult[i];
      }
      persistCache();
    }
  }

  return results;
}
