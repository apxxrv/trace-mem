"use client";

import type { Memory, MemoryType } from '@/lib/types';

const TYPE_COLORS: Record<MemoryType, string> = {
  decision: 'bg-emerald-50 text-emerald-700',
  blocker: 'bg-red-50 text-red-700',
  dead_end: 'bg-amber-50 text-amber-700',
  state: 'bg-blue-50 text-blue-700',
  next_step: 'bg-violet-50 text-violet-700',
  implementation: 'bg-zinc-100 text-zinc-600',
  incident: 'bg-red-50 text-red-700',
  failed_attempt: 'bg-orange-50 text-orange-700',
  accepted_pattern: 'bg-teal-50 text-teal-700',
  rejected_approach: 'bg-rose-50 text-rose-700',
  deployment_note: 'bg-cyan-50 text-cyan-700',
  review_correction: 'bg-fuchsia-50 text-fuchsia-700',
  team_preference: 'bg-indigo-50 text-indigo-700',
  customer_constraint: 'bg-lime-50 text-lime-700',
  agent_observation: 'bg-sky-50 text-sky-700',
  pattern: 'bg-teal-50 text-teal-700',
  know_how: 'bg-cyan-50 text-cyan-700',
};

function highlightMatch(text: string, query: string): React.ReactNode {
  if (!query) return text;
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`(${escaped})`, 'gi');
  const parts = text.split(regex);
  if (parts.length === 1) return text;
  return parts.map((part, i) =>
    regex.test(part) ? <mark key={i} className="bg-yellow-100 text-yellow-900 rounded-sm px-0.5">{part}</mark> : part
  );
}

function timeAgo(dateStr: string): string {
  const seconds = Math.floor((Date.now() - new Date(dateStr).getTime()) / 1000);
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export function MemoryCard({ memory, searchQuery = '', onClick }: { memory: Memory; searchQuery?: string; onClick?: () => void }) {
  return (
    <div
      onClick={onClick}
      className={`border rounded-lg p-4 transition-all cursor-pointer ${
        memory.is_superseded
          ? 'border-zinc-100 bg-zinc-50/50 opacity-50'
          : 'border-zinc-200/80 bg-white hover:shadow-md hover:border-zinc-300 shadow-sm'
      }`}
    >
      <div className="flex items-start justify-between gap-4">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5 mb-2">
            <span className={`px-1.5 py-0.5 rounded text-[11px] font-medium ${TYPE_COLORS[memory.type]}`}>
              {memory.type.replace('_', ' ')}
            </span>
            {memory.is_superseded && (
              <span className="px-1.5 py-0.5 rounded text-[11px] font-medium bg-zinc-100 text-zinc-400 line-through">
                superseded
              </span>
            )}
            {memory.supersedes && (
              <span className="text-[11px] text-zinc-400">
                replaces older
              </span>
            )}
          </div>
          <p className="text-[13px] text-zinc-800 leading-relaxed">{highlightMatch(memory.content, searchQuery)}</p>
          {memory.reason && (
            <p className="text-[12px] text-zinc-500 mt-1.5 leading-relaxed">{highlightMatch(memory.reason, searchQuery)}</p>
          )}
          {memory.files_touched.length > 0 && (
            <div className="flex flex-wrap gap-1 mt-2.5">
              {memory.files_touched.slice(0, 5).map(f => (
                <span key={f} className="text-[11px] px-1.5 py-0.5 rounded-md bg-zinc-100 text-zinc-500 font-mono">
                  {f.split('/').pop()}
                </span>
              ))}
              {memory.files_touched.length > 5 && (
                <span className="text-[11px] text-zinc-400">+{memory.files_touched.length - 5}</span>
              )}
            </div>
          )}
        </div>
        <div className="text-right shrink-0 space-y-0.5">
          <p className="text-[11px] text-zinc-400">{timeAgo(memory.created_at)}</p>
          <p className="text-[11px] text-zinc-500 font-medium">{memory.stored_by}</p>
          {memory.agent_type !== 'claude-code' && (
            <p className="text-[11px] text-zinc-400">{memory.agent_type}</p>
          )}
        </div>
      </div>
    </div>
  );
}
