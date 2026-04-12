import 'dotenv/config';
import { extract, ConversationTurn } from '../../mcp-server/src/extraction.js';
import { saveMemory, initDB } from '../../mcp-server/src/store.js';
import { embed } from '../../mcp-server/src/embedder.js';

// /trace save — manually triggered at the end of a meaningful work block.
// Takes the conversation turns, extracts memories, embeds and stores each one.
export async function saveSession(
  turns: ConversationTurn[],
  project: string
): Promise<void> {
  initDB();

  const memories = await extract(turns, project);

  if (!memories.length) {
    console.log('[trace] nothing worth storing in this session');
    return;
  }

  for (const mem of memories) {
    const embedding = await embed(mem.content);
    const id = saveMemory(mem, embedding);
    console.log(`[trace] stored ${mem.type}: ${id}`);
  }
}
