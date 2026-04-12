// packages/mcp-server/src/embedder.ts

const VOYAGE_API_URL = 'https://api.voyageai.com/v1/embeddings';

async function voyageEmbed(input: string | string[]): Promise<number[][]> {
  const res = await fetch(VOYAGE_API_URL, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${process.env.VOYAGE_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ model: 'voyage-3', input }),
  });
  if (!res.ok) throw new Error(`Voyage API error: ${res.status} ${await res.text()}`);
  const json = await res.json() as { data: { embedding: number[] }[] };
  return json.data.map(d => d.embedding);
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
