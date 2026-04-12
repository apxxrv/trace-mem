// Stub — Person 2 will implement Voyage-3 embedding logic here.

export async function embed(_text: string): Promise<Buffer> {
  return Buffer.alloc(0);
}

export async function embedBatch(_texts: string[]): Promise<Buffer[]> {
  return [];
}

export function floatsToBuffer(floats: number[]): Buffer {
  const buf = Buffer.allocUnsafe(floats.length * 4);
  floats.forEach((f, i) => buf.writeFloatLE(f, i * 4));
  return buf;
}

export function bufferToFloats(buf: Buffer): number[] {
  const floats: number[] = [];
  for (let i = 0; i < buf.length; i += 4) {
    floats.push(buf.readFloatLE(i));
  }
  return floats;
}
