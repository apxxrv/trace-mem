// Unified LLM client — mirrors the embedder.ts provider pattern.
// LLM_PROVIDER=bedrock (default) | anthropic
// Bedrock uses AWS credentials from env/profile; Anthropic uses ANTHROPIC_API_KEY.

type LLMProvider = 'bedrock' | 'anthropic';

const PROVIDER: LLMProvider = (process.env.LLM_PROVIDER as LLMProvider) || 'bedrock';

const BEDROCK_MODEL = 'us.anthropic.claude-sonnet-4-5-20250929-v1:0';
const ANTHROPIC_MODEL = 'claude-sonnet-4-5';

const MAX_RETRIES = 4;
const RETRY_BASE_MS = 2000;
const MAX_WAIT_MS = 30_000;

export interface LLMMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface LLMRequest {
  system?: string;
  messages: LLMMessage[];
  max_tokens: number;
}

export interface LLMResponse {
  text: string;
  usage: { input_tokens: number; output_tokens: number };
}

async function bedrockComplete(req: LLMRequest): Promise<LLMResponse> {
  const { BedrockRuntimeClient, InvokeModelCommand } = await import('@aws-sdk/client-bedrock-runtime');
  const client = new BedrockRuntimeClient({
    region: process.env.AWS_REGION || 'us-east-2',
  });

  const body: Record<string, any> = {
    anthropic_version: 'bedrock-2023-05-31',
    max_tokens: req.max_tokens,
    messages: req.messages,
  };
  if (req.system) body.system = req.system;

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    try {
      const command = new InvokeModelCommand({
        modelId: BEDROCK_MODEL,
        contentType: 'application/json',
        accept: 'application/json',
        body: JSON.stringify(body),
      });

      const response = await client.send(command);
      const parsed = JSON.parse(new TextDecoder().decode(response.body));

      const text = parsed.content
        ?.filter((b: any) => b.type === 'text')
        .map((b: any) => b.text)
        .join('') ?? '';

      return {
        text,
        usage: {
          input_tokens: parsed.usage?.input_tokens ?? 0,
          output_tokens: parsed.usage?.output_tokens ?? 0,
        },
      };
    } catch (err: any) {
      if (err.name === 'ThrottlingException' || err.$metadata?.httpStatusCode === 429) {
        const waitMs = Math.min(RETRY_BASE_MS * Math.pow(2, attempt), MAX_WAIT_MS);
        console.error(`[trace] ⚠️  Bedrock LLM 429 (attempt ${attempt + 1}/${MAX_RETRIES}) — waiting ${(waitMs / 1000).toFixed(1)}s`);
        await new Promise(r => setTimeout(r, waitMs));
        continue;
      }
      throw err;
    }
  }

  throw new Error(`Bedrock LLM failed after ${MAX_RETRIES} retries`);
}

async function anthropicComplete(req: LLMRequest): Promise<LLMResponse> {
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

  const response = await client.messages.create({
    model: ANTHROPIC_MODEL,
    max_tokens: req.max_tokens,
    system: req.system ?? '',
    messages: req.messages,
  });

  const text = response.content
    .filter(b => b.type === 'text')
    .map(b => (b as any).text)
    .join('');

  return {
    text,
    usage: response.usage,
  };
}

export async function complete(req: LLMRequest): Promise<LLMResponse> {
  switch (PROVIDER) {
    case 'bedrock': return bedrockComplete(req);
    case 'anthropic': return anthropicComplete(req);
    default:
      console.error(`[trace] ⚠️  Unknown LLM_PROVIDER: ${PROVIDER}, falling back to bedrock`);
      return bedrockComplete(req);
  }
}

export function getLLMProvider(): string {
  return PROVIDER;
}

export function getLLMModel(): string {
  return PROVIDER === 'bedrock' ? BEDROCK_MODEL : ANTHROPIC_MODEL;
}
