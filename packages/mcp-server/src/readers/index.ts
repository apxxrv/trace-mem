import type { ConversationTurn } from '../extraction.js';

export type AgentType = 'claude-code' | 'codex';

export interface SessionReader {
  agentType: AgentType;
  readSession(sessionPath: string): Promise<ConversationTurn[]>;
  findLatestSession(cwd: string, sessionId?: string): Promise<string | null>;
}

export type { ConversationTurn };
