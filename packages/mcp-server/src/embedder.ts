// packages/mcp-server/src/embedder.ts

const VOYAGE_API_URL = 'https://api.voyageai.com/v1/embeddings';
const MAX_RETRIES = 4;
const RETRY_BASE_MS = 2000; // doubles each attempt: 2s, 4s, 8s, 16s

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
      console.error(`[trace] Voyage rate limit hit — retrying in ${waitMs / 1000}s (attempt ${attempt + 1}/${MAX_RETRIES})`);
      await new Promise(r => setTimeout(r, waitMs));
      lastError = new Error(`Voyage 429 after ${attempt + 1} attempts`);
      continue;
    }

    throw new Error(`Voyage API error: ${res.status} ${await res.text()}`);
  }

  throw lastError ?? new Error('Voyage embed failed after retries');
}

// Convert a single text string into a Buffer of 1024 floats (4096 bytes)
export async function embed(text: string): Promise<Buffer> {
  const [floats] = await voyageEmbed(text);
  return floatsToBuffer(floats);
}

// Batch version — more efficient when embedding multiple texts at once
export async function embedBatch(texts: string[]): Promise<Buffer[]> {
  const embeddings = await voyageEmbed(texts);
  return embeddings.map(floatsToBuffer);
}

// Pack an array of numbers into a binary Buffer (Float32, little-endian)
// This is how embeddings are stored in SQLite as BLOBs
export function floatsToBuffer(floats: number[]): Buffer {
  const buf = Buffer.allocUnsafe(floats.length * 4);
  floats.forEach((f, i) => buf.writeFloatLE(f, i * 4));
  return buf;
}

// Unpack a Buffer back into an array of numbers for cosine math
export function bufferToFloats(buf: Buffer): number[] {
  const floats: number[] = [];
  for (let i = 0; i < buf.length; i += 4) {
    floats.push(buf.readFloatLE(i));
  }
  return floats;
}
