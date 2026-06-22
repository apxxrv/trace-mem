/**
 * Shared plumbing for the benchmark harness.
 * Single source of truth for: LLM calls, code prep, sandbox lifecycle.
 */
import { writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// ============================================================================
// LLM
// ============================================================================
export async function callLLM(systemPrompt: string, userPrompt: string): Promise<string> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("OPENAI_API_KEY is not set");

  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: "gpt-4o-mini",
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      temperature: 0.2,
      max_tokens: 2048,
    }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`OpenAI API error (${response.status}): ${body}`);
  }

  const data = (await response.json()) as { choices: { message: { content: string } }[] };
  return data.choices[0]?.message?.content ?? "";
}

// ============================================================================
// Code preparation (strip fences + TS annotations for .mjs sandbox execution)
// ============================================================================
export function stripCodeFences(code: string): string {
  return code
    .replace(/^```(?:typescript|ts|javascript|js)?\s*\n?/gm, '')
    .replace(/^```\s*$/gm, '');
}

export function stripTypeAnnotations(code: string): string {
  return code
    .replace(/^import\s+type\s+.*$/gm, '')
    .replace(/:\s*(?:string|number|boolean|any|void|null|undefined|never|unknown|object)\b(\s*[|&]\s*\w+)*/g, '')
    .replace(/:\s*(?:Partial|Promise|Record|Array|Map|Set|Readonly)\s*<[^>]*>/g, '')
    .replace(/:\s*[A-Z]\w*(?:\[\])?\s*(?=[,)\s=\{])/g, '')
    .replace(/<\w+(?:\s+extends\s+\w+)?>/g, '')
    .replace(/^(?:export\s+)?(?:interface|type)\s+\w+[^{]*\{[^}]*\}\s*$/gm, '')
    .replace(/\s+as\s+\w+(?:<[^>]*>)?/g, '');
}

export function prepareCode(rawCode: string): string {
  return stripTypeAnnotations(stripCodeFences(rawCode));
}

// ============================================================================
// Sandbox lifecycle
// ============================================================================
export interface SandboxResult {
  stdout: string;
  success: boolean;
  error?: string;
}

export function runInSandbox(
  files: Record<string, string>,
  command: string,
  timeoutMs = 5000,
): SandboxResult {
  const sandboxDir = join(tmpdir(), 'trace-oracle-' + randomUUID());
  mkdirSync(sandboxDir, { recursive: true });

  try {
    for (const [name, content] of Object.entries(files)) {
      writeFileSync(join(sandboxDir, name), content);
    }

    const output = execSync(command, {
      timeout: timeoutMs,
      encoding: 'utf-8',
      cwd: sandboxDir,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    return { stdout: output, success: true };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return { stdout: '', success: false, error: message.split('\n')[0] };
  } finally {
    rmSync(sandboxDir, { recursive: true, force: true });
  }
}
