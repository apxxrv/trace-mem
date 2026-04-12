import Anthropic from '@anthropic-ai/sdk';
import type { StoreMemoryInput } from './schema.js';

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

export interface ConversationTurn {
  role: 'user' | 'assistant';
  content: string;
}

// Takes a conversation slice, asks Claude what's worth remembering.
// toolContext: optional string listing files modified/read in this batch — gives Claude
//   signal even when message text is sparse (most assistant turns are tool calls).
// onUsage: optional callback for tracking token consumption.
export async function extract(
  turns: ConversationTurn[],
  project: string,
  onUsage?: (usage: { input_tokens: number; output_tokens: number }) => void,
  toolContext?: string
): Promise<StoreMemoryInput[]> {
  if (!turns.length && !toolContext) return [];

  const conversationParts: string[] = [];
  if (toolContext) conversationParts.push(toolContext);
  conversationParts.push(
    ...turns.map(t => `${t.role.toUpperCase()}: ${t.content}`).filter(t => t.length > 10)
  );

  if (!conversationParts.length) return [];
  const conversation = conversationParts.join('\n\n');

  const response = await client.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: 1024,
    system: EXTRACTION_PROMPT,
    messages: [{ role: 'user', content: conversation }],
  });

  onUsage?.(response.usage);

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
You are a project memory extractor. Read a conversation between a developer and an AI coding agent,
plus a list of files that were modified or read in this batch.

Extract information worth remembering across future sessions. Err on the side of extracting — it is
better to store a memory that turns out redundant than to miss something useful.

Return a JSON array of memory objects. Each object has:
- type: 'decision' | 'dead_end' | 'state' | 'next_step' | 'blocker' | 'implementation'
- content: one or two dense sentences capturing the memory
- reason: one sentence explaining WHY this matters — the cause, constraint, or evidence
- tags: array of 2-5 relevant keywords

TYPE GUIDE:
- decision:       a deliberate choice was made (algorithm, library, approach, priority)
- dead_end:       something was tried and failed — include WHY so it is never retried blindly
- state:          current status of a feature or system at the END of this batch
- next_step:      an agreed next action or thing to try
- blocker:        something preventing progress and what is needed to unblock
- implementation: a concrete piece of logic was added or changed in a specific file — capture WHAT and WHERE

RULES:
1. Always extract at least one memory if files were modified — use implementation type.
2. Extract CONCLUSIONS not process. Multiple failed attempts + one solution = 1 dead_end + 1 decision.
3. dead_end must include WHY it failed.
4. state must reflect status at END of the batch, not mid-debugging.
5. Content must be specific to this project. Never general programming facts.
6. Return ONLY the JSON array. No preamble, no markdown fences, nothing else.
7. Return [] only if the batch contains zero code changes AND zero decisions.

Examples:
{"type":"implementation","content":"Gap/Old Navy/Banana Republic gender detection in content.js now checks breadcrumbs first, then nav links, then dataLayer.","reason":"Breadcrumbs and nav links are more reliable than dataLayer which can be stale.","tags":["Gap","gender-detection","breadcrumbs","content.js"]}
{"type":"dead_end","content":"fp16 LoRA weights crash on bf16 base model — do not retry fp16.","reason":"PyTorch throws dtype mismatch on load — bf16 base cannot accept fp16 adapter weights without explicit cast.","tags":["LoRA","fp16","bf16"]}
{"type":"decision","content":"Switched to CatVTON — IDM-VTON rejected for real-time use.","reason":"IDM-VTON inference is 8s/image on T4, making real-time try-on impossible. CatVTON runs in under 2s.","tags":["CatVTON","IDM-VTON","latency"]}
{"type":"state","content":"GAP retailer detection fully working — gender, category, and size chart all resolved.","reason":"All three detection layers tested and passing on live GAP product pages.","tags":["GAP","detection","state"]}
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
