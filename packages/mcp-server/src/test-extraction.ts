import 'dotenv/config';
import { extract } from './extraction.js';

// Real JSONL entry format — same structure as ~/.claude/projects/.../session.jsonl
const jsonlEntries = [
  {
    type: 'user',
    uuid: 'aaa-001',
    timestamp: '2026-04-12T10:00:00.000Z',
    sessionId: 'test-session',
    message: {
      role: 'user',
      content: [
        {
          type: 'text',
          text: 'the fit score for Zara womens is completely wrong. a user with 88cm bust is getting recommended XL when she should be M. something is broken in the scoring logic'
        }
      ]
    }
  },
  {
    type: 'assistant',
    uuid: 'aaa-002',
    timestamp: '2026-04-12T10:00:05.000Z',
    sessionId: 'test-session',
    message: {
      role: 'assistant',
      content: [
        {
          type: 'thinking',
          thinking: 'The user says Zara womens fit scoring is wrong. 88cm bust should be M (bust: 88) but is getting XL. Let me check ZaraEngine.js and see how it scores.'
        },
        {
          type: 'tool_use',
          name: 'Read',
          input: { file_path: '/backend/src/services/fit/brands/ZaraEngine.js' }
        }
      ]
    }
  },
  {
    type: 'user',
    uuid: 'aaa-003',
    timestamp: '2026-04-12T10:00:06.000Z',
    sessionId: 'test-session',
    message: {
      role: 'user',
      content: [
        {
          type: 'tool_result',
          text: `calculateScore(userMeasurements, sizeData) {
  const bustDiff = Math.abs(userMeasurements.bust - sizeData.bust);
  const score = 100 - (bustDiff * 3);
  return score;
}`
        }
      ]
    }
  },
  {
    type: 'assistant',
    uuid: 'aaa-004',
    timestamp: '2026-04-12T10:00:10.000Z',
    sessionId: 'test-session',
    message: {
      role: 'assistant',
      content: [
        {
          type: 'thinking',
          thinking: 'Found it. The penalty multiplier is 3 per cm. For Zara womens, sizeCharts has XS=80, S=84, M=88, L=92, XL=96. User bust=88. Diff from M=0, score=100. Diff from XL=8, score=76. So M should win. But wait — Zara womens has fitBias: -1. If the engine applies fitBias by shifting the recommendation down by 1 size after scoring, that would push M → S... no that would go the wrong direction. Let me check how fitBias is applied.'
        },
        {
          type: 'text',
          text: 'Found the bug. The `fitBias` for Zara womens is -1 (runs small, size up). But the engine is applying it in the wrong direction — it shifts the final recommendation *down* by 1 size instead of up. So M becomes S, and the algorithm then recalculates and lands on XL. Fixing now.'
        },
        {
          type: 'tool_use',
          name: 'Edit',
          input: {
            file_path: '/backend/src/services/fit/brands/ZaraEngine.js',
            old_string: 'const adjustedIndex = bestIndex - this.fitBias;',
            new_string: 'const adjustedIndex = bestIndex + this.fitBias;'
          }
        }
      ]
    }
  },
  {
    type: 'user',
    uuid: 'aaa-005',
    timestamp: '2026-04-12T10:00:11.000Z',
    sessionId: 'test-session',
    message: {
      role: 'user',
      content: [
        { type: 'tool_result', text: 'File updated successfully.' }
      ]
    }
  },
  {
    type: 'assistant',
    uuid: 'aaa-006',
    timestamp: '2026-04-12T10:00:12.000Z',
    sessionId: 'test-session',
    message: {
      role: 'assistant',
      content: [
        {
          type: 'text',
          text: 'Also need to fix the same bug in the base FitEngine since other brands inherit from it.'
        },
        {
          type: 'tool_use',
          name: 'Edit',
          input: {
            file_path: '/backend/src/services/fit/FitEngine.js',
            old_string: 'const adjustedIndex = bestIndex - this.fitBias;',
            new_string: 'const adjustedIndex = bestIndex + this.fitBias;'
          }
        }
      ]
    }
  },
  {
    type: 'user',
    uuid: 'aaa-007',
    timestamp: '2026-04-12T10:00:13.000Z',
    sessionId: 'test-session',
    message: {
      role: 'user',
      content: [
        { type: 'tool_result', text: 'File updated successfully.' }
      ]
    }
  },
  {
    type: 'user',
    uuid: 'aaa-008',
    timestamp: '2026-04-12T10:01:00.000Z',
    sessionId: 'test-session',
    message: {
      role: 'user',
      content: [
        { type: 'text', text: 'tested it, 88cm bust now correctly returns M for Zara. the fix works. also H&M and ASOS scores look better too now that the base engine is fixed' }
      ]
    }
  },
];

// --- Replicate what process-session.ts does ---

// Step 1: extract text from each entry (same as getMessageText)
function getMessageText(entry: typeof jsonlEntries[0]): string {
  if (!entry.message?.content) return '';
  return entry.message.content
    .filter((b: any) => b.type === 'text' || b.type === 'thinking')
    .map((b: any) => b.text ?? b.thinking ?? '')
    .join('\n')
    .trim();
}

// Step 2: extract files_touched from Edit/Write tool_use blocks
function extractFilesTouched(entries: typeof jsonlEntries): string[] {
  const files = new Set<string>();
  for (const entry of entries) {
    if (!entry.message?.content) continue;
    for (const block of entry.message.content as any[]) {
      if (
        block.type === 'tool_use' &&
        (block.name === 'Edit' || block.name === 'Write') &&
        block.input?.file_path
      ) {
        files.add(block.input.file_path);
      }
    }
  }
  return [...files];
}

// Build conversation turns
const turns = jsonlEntries
  .map(e => ({
    role: e.message.role as 'user' | 'assistant',
    content: getMessageText(e),
  }))
  .filter(t => t.content.length > 0);

// Extract files touched
const filesTouched = extractFilesTouched(jsonlEntries);

console.log('=== turns sent to extraction ===');
turns.forEach((t, i) => console.log(`[${i+1}] ${t.role.toUpperCase()}: ${t.content.slice(0, 100)}...`));
console.log('\n=== files_touched parsed from tool_use ===');
filesTouched.forEach(f => console.log(' ', f));
console.log('\nSending to claude-sonnet-4-5...\n');

const memories = await extract(turns, 'stiled');

console.log('=== extracted memories ===');
console.log(JSON.stringify(memories.map(m => ({ ...m, files_touched: filesTouched })), null, 2));
console.log(`\n→ ${memories.length} memories extracted`);
