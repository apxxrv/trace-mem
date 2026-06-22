// Model choice seam — every model string lives here. No model names leak elsewhere.

type LLMProvider = 'bedrock' | 'anthropic';

const PROVIDER: LLMProvider = (process.env.LLM_PROVIDER as LLMProvider) || 'bedrock';

const JOBS = {
  extract: { bedrock: 'us.anthropic.claude-sonnet-4-6', anthropic: 'claude-sonnet-4-6' },
  classify: { bedrock: 'us.anthropic.claude-haiku-4-5-20251001-v1:0', anthropic: 'claude-haiku-4-5-20251001' },
  review: { bedrock: 'us.anthropic.claude-sonnet-4-6', anthropic: 'claude-sonnet-4-6' },
  repair: { bedrock: 'us.anthropic.claude-sonnet-4-6', anthropic: 'claude-sonnet-4-6' },
  rank: { bedrock: 'us.anthropic.claude-haiku-4-5-20251001-v1:0', anthropic: 'claude-haiku-4-5-20251001' },
} as const;

export type Job = keyof typeof JOBS;

export function getModel(job: Job): string {
  return JOBS[job][PROVIDER];
}

export function getProvider(): LLMProvider {
  return PROVIDER;
}

export interface LLMMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface LLMRequest {
  system?: string;
  messages: LLMMessage[];
  max_tokens: number;
  model?: string;
}

export interface LLMResponse {
  text: string;
  usage: { input_tokens: number; output_tokens: number };
}

const MAX_RETRIES = 4;
const RETRY_BASE_MS = 2000;
const MAX_WAIT_MS = 30_000;

async function bedrockComplete(req: LLMRequest, model: string): Promise<LLMResponse> {
  const { BedrockRuntimeClient, InvokeModelCommand } = await import('@aws-sdk/client-bedrock-runtime');
  const client = new BedrockRuntimeClient({ region: process.env.AWS_REGION || 'us-east-2' });

  const body: Record<string, unknown> = {
    anthropic_version: 'bedrock-2023-05-31',
    max_tokens: req.max_tokens,
    messages: req.messages,
  };
  if (req.system) body.system = req.system;

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    try {
      const command = new InvokeModelCommand({
        modelId: model,
        contentType: 'application/json',
        accept: 'application/json',
        body: JSON.stringify(body),
      });
      const response = await client.send(command);
      const parsed = JSON.parse(new TextDecoder().decode(response.body));
      const text = parsed.content
        ?.filter((b: { type: string }) => b.type === 'text')
        .map((b: { text: string }) => b.text)
        .join('') ?? '';
      return { text, usage: { input_tokens: parsed.usage?.input_tokens ?? 0, output_tokens: parsed.usage?.output_tokens ?? 0 } };
    } catch (err: unknown) {
      const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
      if (e.name === 'ThrottlingException' || e.$metadata?.httpStatusCode === 429) {
        const waitMs = Math.min(RETRY_BASE_MS * Math.pow(2, attempt), MAX_WAIT_MS);
        console.error(`[trace] Bedrock 429 (attempt ${attempt + 1}/${MAX_RETRIES}) — waiting ${(waitMs / 1000).toFixed(1)}s`);
        await new Promise(r => setTimeout(r, waitMs));
        continue;
      }
      throw err;
    }
  }
  throw new Error(`Bedrock LLM failed after ${MAX_RETRIES} retries`);
}

async function anthropicComplete(req: LLMRequest, model: string): Promise<LLMResponse> {
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  const response = await client.messages.create({
    model,
    max_tokens: req.max_tokens,
    system: req.system ?? '',
    messages: req.messages,
  });
  const text = response.content
    .filter(b => b.type === 'text')
    .map(b => (b as { type: 'text'; text: string }).text)
    .join('');
  return { text, usage: response.usage };
}

export async function complete(job: Job, req: LLMRequest): Promise<LLMResponse> {
  const model = req.model ?? getModel(job);
  switch (PROVIDER) {
    case 'bedrock': return bedrockComplete(req, model);
    case 'anthropic': return anthropicComplete(req, model);
  }
}
