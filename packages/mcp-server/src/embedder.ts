const VOYAGE_API_URL = 'https://api.voyageai.com/v1/embeddings';
const MAX_RETRIES = 4;
const RETRY_BASE_MS = 2000;

async function voyageEmbed(input: string | string[]): Promise<number[][]> {
  let lastError: Error | null = null;

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    const res = await fetch(VOYAGE_API_URL, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${process.env.VOYAGE_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ model: 'voyage-3', input }),
    });

    if (res.ok) {
      const json = await res.json() as { data: { embedding: number[] }[] };
      return json.data.map(d => d.embedding);
    }

    if (res.status === 429) {
      const waitMs = RETRY_BASE_MS * Math.pow(2, attempt);
      console.error(`[trace] Voyage rate limit — retrying in ${waitMs / 1000}s (attempt ${attempt + 1}/${MAX_RETRIES})`);
      await new Promise(r => setTimeout(r, waitMs));
      lastError = new Error(`Voyage 429 after ${attempt + 1} attempts`);
      continue;
    }

    throw new Error(`Voyage API error: ${res.status} ${await res.text()}`);
  }

  throw lastError ?? new Error('Voyage embed failed after retries');
}

// Embed a single string — returns a 1024-element float array.
export async function embed(text: string): Promise<number[]> {
  const [floats] = await voyageEmbed(text);
  return floats;
}

// Embed multiple strings in one API call — more efficient for batch operations.
export async function embedBatch(texts: string[]): Promise<number[][]> {
  return voyageEmbed(texts);
}
