"use client";

import { useEffect, useRef } from 'react';
import type { Memory, MemoryType } from '@/lib/types';

const TYPE_COLORS: Record<MemoryType, string> = {
  decision: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  blocker: 'bg-red-50 text-red-700 border-red-200',
  dead_end: 'bg-amber-50 text-amber-700 border-amber-200',
  state: 'bg-blue-50 text-blue-700 border-blue-200',
  next_step: 'bg-violet-50 text-violet-700 border-violet-200',
  implementation: 'bg-zinc-100 text-zinc-600 border-zinc-200',
  incident: 'bg-red-50 text-red-700 border-red-200',
  failed_attempt: 'bg-orange-50 text-orange-700 border-orange-200',
  accepted_pattern: 'bg-teal-50 text-teal-700 border-teal-200',
  rejected_approach: 'bg-rose-50 text-rose-700 border-rose-200',
  deployment_note: 'bg-cyan-50 text-cyan-700 border-cyan-200',
  review_correction: 'bg-fuchsia-50 text-fuchsia-700 border-fuchsia-200',
  team_preference: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  customer_constraint: 'bg-lime-50 text-lime-700 border-lime-200',
  agent_observation: 'bg-sky-50 text-sky-700 border-sky-200',
  pattern: 'bg-teal-50 text-teal-700 border-teal-200',
  know_how: 'bg-cyan-50 text-cyan-700 border-cyan-200',
};

function formatDate(dateStr: string): string {
  return new Date(dateStr).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

interface MemoryDrawerProps {
  memory: Memory;
  supersededMemory: Memory | null;
  onClose: () => void;
}

export function MemoryDrawer({ memory, supersededMemory, onClose }: MemoryDrawerProps) {
  const drawerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  function handleBackdropClick(e: React.MouseEvent) {
    if (drawerRef.current && !drawerRef.current.contains(e.target as Node)) {
      onClose();
    }
  }

  function copyContent() {
    navigator.clipboard.writeText(memory.content);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      onClick={handleBackdropClick}
    >
      <div className="absolute inset-0 bg-black/10 backdrop-blur-[1px]" />
      <div
        ref={drawerRef}
        className="relative w-full max-w-md bg-white border-l border-zinc-200 h-full overflow-y-auto animate-slide-in shadow-2xl"
      >
        <div className="p-6 space-y-5">
          {/* Header */}
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-2 flex-wrap">
              <span className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border ${TYPE_COLORS[memory.type]}`}>
                {memory.type.replace('_', ' ').toUpperCase()}
              </span>
              {memory.is_superseded && (
                <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-zinc-100 text-zinc-400 line-through">
                  superseded
                </span>
              )}
            </div>
            <button
              onClick={onClose}
              className="h-6 w-6 flex items-center justify-center rounded-md text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100 transition-colors"
            >
              <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          {/* Content */}
          <div>
            <p className="text-[13px] text-zinc-800 leading-relaxed whitespace-pre-wrap">{memory.content}</p>
          </div>

          {/* Reason */}
          {memory.reason && (
            <div className="bg-zinc-50 rounded-lg p-3 border border-zinc-100">
              <h4 className="text-[10px] font-semibold text-zinc-400 uppercase tracking-wider mb-1">Why</h4>
              <p className="text-[13px] text-zinc-600 leading-relaxed">{memory.reason}</p>
            </div>
          )}

          {/* Metadata grid */}
          <div className="grid grid-cols-2 gap-3">
            <div className="bg-zinc-50 rounded-lg p-2.5 border border-zinc-100">
              <h4 className="text-[10px] font-semibold text-zinc-400 uppercase tracking-wider mb-0.5">Stored by</h4>
              <p className="text-[13px] text-zinc-700 font-medium">{memory.stored_by}</p>
            </div>
            <div className="bg-zinc-50 rounded-lg p-2.5 border border-zinc-100">
              <h4 className="text-[10px] font-semibold text-zinc-400 uppercase tracking-wider mb-0.5">Created</h4>
              <p className="text-[13px] text-zinc-700">{formatDate(memory.created_at)}</p>
            </div>
            <div className="bg-zinc-50 rounded-lg p-2.5 border border-zinc-100">
              <h4 className="text-[10px] font-semibold text-zinc-400 uppercase tracking-wider mb-0.5">Source</h4>
              <p className="text-[13px] text-zinc-700">{memory.created_by}</p>
            </div>
            <div className="bg-zinc-50 rounded-lg p-2.5 border border-zinc-100">
              <h4 className="text-[10px] font-semibold text-zinc-400 uppercase tracking-wider mb-0.5">Agent</h4>
              <p className="text-[13px] text-zinc-700">{memory.agent_type}</p>
            </div>
          </div>

          {/* Tags */}
          {memory.tags.length > 0 && (
            <div>
              <h4 className="text-[10px] font-semibold text-zinc-400 uppercase tracking-wider mb-2">Tags</h4>
              <div className="flex flex-wrap gap-1.5">
                {memory.tags.map(tag => (
                  <span key={tag} className="text-[11px] px-2 py-0.5 rounded-md bg-zinc-100 text-zinc-600 border border-zinc-200">
                    {tag}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Files touched */}
          {memory.files_touched.length > 0 && (
            <div>
              <h4 className="text-[10px] font-semibold text-zinc-400 uppercase tracking-wider mb-2">Files touched</h4>
              <div className="flex flex-wrap gap-1.5">
                {memory.files_touched.map(f => (
                  <span key={f} className="text-[11px] px-2 py-0.5 rounded-md bg-zinc-50 text-zinc-600 font-mono border border-zinc-200">
                    {f}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Supersedes chain */}
          {supersededMemory && (
            <div>
              <h4 className="text-[10px] font-semibold text-zinc-400 uppercase tracking-wider mb-2">Supersedes</h4>
              <div className="border border-zinc-200 rounded-lg p-3 bg-zinc-50/50 opacity-70">
                <div className="flex items-center gap-2 mb-1">
                  <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${TYPE_COLORS[supersededMemory.type]}`}>
                    {supersededMemory.type.replace('_', ' ')}
                  </span>
                  <span className="text-[11px] text-zinc-400">{formatDate(supersededMemory.created_at)}</span>
                </div>
                <p className="text-[12px] text-zinc-500 leading-relaxed">{supersededMemory.content}</p>
              </div>
            </div>
          )}

          {/* ID */}
          <div className="pt-3 border-t border-zinc-100">
            <p className="text-[11px] text-zinc-400 font-mono">{memory.id}</p>
          </div>

          {/* Copy button */}
          <button
            onClick={copyContent}
            className="w-full h-9 text-[13px] font-medium rounded-md border border-zinc-200 text-zinc-600 bg-white hover:bg-zinc-50 shadow-sm transition-colors"
          >
            Copy content
          </button>
        </div>
      </div>
    </div>
  );
}
