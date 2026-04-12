import Anthropic from '@anthropic-ai/sdk';
import type { StoreMemoryInput } from './schema.js';

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

export interface ConversationTurn {
  role: 'user' | 'assistant';
  content: string;
}

// Takes a conversation slice, asks Claude what's worth remembering.
// Returns 0-3 memory objects, or empty array if nothing significant happened.
export async function extract(
  turns: ConversationTurn[],
  project: string
): Promise<StoreMemoryInput[]> {
  if (!turns.length) return [];

  const conversation = turns
    .map(t => `${t.role.toUpperCase()}: ${t.content}`)
    .join('\n\n');

  const response = await client.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: 1024,
    system: EXTRACTION_PROMPT,
    messages: [{ role: 'user', content: conversation }],
  });

  const text = response.content
    .filter(b => b.type === 'text')
    .map(b => (b as any).text)
    .join('');

  try {
    const cleaned = text.replace(/```json|```/g, '').trim();
    const parsed = JSON.parse(cleaned) as StoreMemoryInput[];
    return parsed.map(m => ({ ...m, project }));
  } catch {
    return [];
  }
}

// Takes the full buffer, asks Claude which messages form complete problem-solution arcs.
// Returns: complete slice to extract now + leftover messages to roll to next batch.
export async function triage(
  turns: ConversationTurn[]
): Promise<{ complete: ConversationTurn[]; remainder: ConversationTurn[] }> {
  if (!turns.length) return { complete: [], remainder: [] };

  const numbered = turns
    .map((t, i) => `[${i + 1}] ${t.role.toUpperCase()}: ${t.content}`)
    .join('\n\n');

  const response = await client.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: 256,
    system: TRIAGE_PROMPT,
    messages: [{ role: 'user', content: numbered }],
  });

  const text = response.content
    .filter(b => b.type === 'text')
    .map(b => (b as any).text)
    .join('');

  try {
    const cleaned = text.replace(/```json|```/g, '').trim();
    const parsed = JSON.parse(cleaned) as { completeUpTo: number };
    const cutoff = Math.min(parsed.completeUpTo, turns.length);
    return {
      complete: turns.slice(0, cutoff),
      remainder: turns.slice(cutoff),
    };
  } catch {
    // If triage fails, treat everything as complete rather than losing data
    return { complete: turns, remainder: [] };
  }
}

const EXTRACTION_PROMPT = `
You are a project memory extractor. Read a conversation between a developer and an AI coding agent.
Extract ONLY information genuinely worth remembering across future sessions.

Return a JSON array of memory objects. Each object has:
- type: 'decision' | 'dead_end' | 'state' | 'next_step' | 'blocker'
- content: single dense sentence capturing the memory
- tags: array of 2-5 relevant keywords

RULES — follow strictly:
1. Return [] if nothing genuinely new was decided or learned. Most conversations produce zero memories.
2. Only extract CONCLUSIONS not process. 5 attempts + 1 solution = 1 memory, not 5.
3. dead_end must include WHY it failed, not just that it failed.
4. blocker must include what is blocked and what is needed to unblock.
5. state must reflect state at END of conversation, not mid-debugging.
6. Content must be under 2 sentences. Dense, specific, no filler words.
7. Only project-specific knowledge. Never general programming facts.
8. Return ONLY the JSON array. No preamble, no markdown fences, nothing else.

Examples of what TO extract:
{"type":"dead_end","content":"fp16 LoRA weights crash on bf16 base model — do not retry fp16.","tags":["LoRA","fp16","bf16"]}
{"type":"decision","content":"Switched to CatVTON — IDM-VTON rejected for 8s inference latency on T4.","tags":["CatVTON","IDM-VTON","latency"]}
{"type":"blocker","content":"Cannot test LoRA pipeline — no GPU on dev machine. Need cloud instance.","tags":["LoRA","GPU","blocker"]}

Examples of what NOT to extract:
- Generic debugging steps (checked the console logs)
- Questions without answers (wondering if X might work)
- Things immediately undone
- General language or framework knowledge
`;

const TRIAGE_PROMPT = `
You are analyzing a numbered conversation to find where complete problem-solution arcs end.
A complete arc = a problem was raised AND a conclusion was reached (solved, decided, or confirmed as dead end).
An incomplete arc = a problem was raised but no conclusion yet.

Return a JSON object with one field:
- completeUpTo: the index (1-based) of the last message that belongs to a complete arc

If no complete arc exists, return { "completeUpTo": 0 }.
If all messages form complete arcs, return the total message count.

Return ONLY the JSON object. No explanation.
`;
