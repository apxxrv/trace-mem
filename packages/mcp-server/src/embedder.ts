// packages/mcp-server/src/embedder.ts
import { VoyageAIClient } from 'voyageai';

const client = new VoyageAIClient({ apiKey: process.env.VOYAGE_API_KEY });

// Convert a single text string into a Buffer of 1024 floats (4096 bytes)
export async function embed(text: string): Promise<Buffer> {
  const response = await client.embed({
    model: 'voyage-3',
    input: text,
  });
  const floats = response.data![0].embedding as number[];
  return floatsToBuffer(floats);
}

// Batch version — more efficient when embedding multiple texts at once
export async function embedBatch(texts: string[]): Promise<Buffer[]> {
  const response = await client.embed({
    model: 'voyage-3',
    input: texts,
  });
  return response.data!.map((d: { embedding?: number[] }) => floatsToBuffer(d.embedding!));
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
