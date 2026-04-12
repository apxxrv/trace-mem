import 'dotenv/config';
import { saveMemory, initDB } from '../../mcp-server/src/store.js';
import { embed } from '../../mcp-server/src/embedder.js';
import type { MemoryType } from '../../mcp-server/src/schema.js';

// /trace add — manual escape hatch, bypasses extraction entirely.
// User writes the memory directly: type, content, tags.
// Example: trace add --type blocker --content "no GPU on dev machine" --project trace
export async function addManual(
  type: MemoryType,
  content: string,
  tags: string[],
  project: string
): Promise<void> {
  initDB();
  const embedding = await embed(content);
  const id = saveMemory({ type, content, tags, project, created_by: 'manual' }, embedding);
  console.log(`[trace] stored manually: ${id}`);
}
