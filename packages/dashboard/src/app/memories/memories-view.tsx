"use client";

import { useState, useMemo, useTransition, useRef, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import type { Memory, MemoryType } from '@/lib/types';
import { MemoryCard } from './memory-card';
import { MemoryDrawer } from './memory-drawer';

const TYPES: MemoryType[] = [
  'decision',
  'incident',
  'failed_attempt',
  'accepted_pattern',
  'rejected_approach',
  'deployment_note',
  'review_correction',
  'team_preference',
  'customer_constraint',
  'agent_observation',
  'blocker',
  'dead_end',
  'state',
  'next_step',
  'implementation',
  'pattern',
  'know_how',
];

const TYPE_COLORS: Record<MemoryType, string> = {
  decision: 'bg-emerald-50 text-emerald-700 border-emerald-200/80 ring-emerald-500/10',
  blocker: 'bg-red-50 text-red-700 border-red-200/80 ring-red-500/10',
  dead_end: 'bg-amber-50 text-amber-700 border-amber-200/80 ring-amber-500/10',
  state: 'bg-blue-50 text-blue-700 border-blue-200/80 ring-blue-500/10',
  next_step: 'bg-violet-50 text-violet-700 border-violet-200/80 ring-violet-500/10',
  implementation: 'bg-zinc-50 text-zinc-600 border-zinc-200/80 ring-zinc-500/10',
  incident: 'bg-red-50 text-red-700 border-red-200/80 ring-red-500/10',
  failed_attempt: 'bg-orange-50 text-orange-700 border-orange-200/80 ring-orange-500/10',
  accepted_pattern: 'bg-teal-50 text-teal-700 border-teal-200/80 ring-teal-500/10',
  rejected_approach: 'bg-rose-50 text-rose-700 border-rose-200/80 ring-rose-500/10',
  deployment_note: 'bg-cyan-50 text-cyan-700 border-cyan-200/80 ring-cyan-500/10',
  review_correction: 'bg-fuchsia-50 text-fuchsia-700 border-fuchsia-200/80 ring-fuchsia-500/10',
  team_preference: 'bg-indigo-50 text-indigo-700 border-indigo-200/80 ring-indigo-500/10',
  customer_constraint: 'bg-lime-50 text-lime-700 border-lime-200/80 ring-lime-500/10',
  agent_observation: 'bg-sky-50 text-sky-700 border-sky-200/80 ring-sky-500/10',
  pattern: 'bg-teal-50 text-teal-700 border-teal-200/80 ring-teal-500/10',
  know_how: 'bg-cyan-50 text-cyan-700 border-cyan-200/80 ring-cyan-500/10',
};

const TYPE_COLORS_INACTIVE = 'bg-white text-zinc-400 border-zinc-200 hover:text-zinc-600 hover:border-zinc-300';

type DateFilter = 'all' | 'today' | 'yesterday' | 'week' | 'custom';

function getDateFilterRange(filter: DateFilter, customDate: string | null): { start: Date; end: Date } | null {
  if (filter === 'all') return null;
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (filter === 'today') return { start: todayStart, end: now };
  if (filter === 'yesterday') {
    const yesterdayStart = new Date(todayStart);
    yesterdayStart.setDate(yesterdayStart.getDate() - 1);
    return { start: yesterdayStart, end: todayStart };
  }
  if (filter === 'custom' && customDate) {
    const d = new Date(customDate + 'T00:00:00');
    const end = new Date(d);
    end.setDate(end.getDate() + 1);
    return { start: d, end };
  }
  const weekStart = new Date(todayStart);
  weekStart.setDate(weekStart.getDate() - 7);
  return { start: weekStart, end: now };
}

function formatSessionHeader(hourKey: string, memories: Memory[]): string {
  const date = new Date(hourKey);
  const timeStr = date.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
  const dateStr = date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const users = [...new Set(memories.map(m => m.stored_by))].join(', ');
  return `Session — ${dateStr}, ${timeStr} — ${memories.length} memories — ${users}`;
}

function groupBySession(memories: Memory[]): [string, Memory[]][] {
  const groups: Map<string, Memory[]> = new Map();
  for (const m of memories) {
    const date = new Date(m.created_at);
    const hourKey = new Date(date.getFullYear(), date.getMonth(), date.getDate(), date.getHours()).toISOString();
    if (!groups.has(hourKey)) groups.set(hourKey, []);
    groups.get(hourKey)!.push(m);
  }
  return Array.from(groups.entries());
}

function formatDateGroup(dateStr: string): string {
  const date = new Date(dateStr);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return `${diffDays} days ago`;
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function groupByDate(memories: Memory[]): [string, Memory[]][] {
  const groups: Map<string, Memory[]> = new Map();
  for (const m of memories) {
    const key = formatDateGroup(m.created_at);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(m);
  }
  return Array.from(groups.entries());
}

export function MemoriesView({ memories }: { memories: Memory[] }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [selectedTypes, setSelectedTypes] = useState<Set<MemoryType>>(new Set(TYPES));
  const [selectedUsers, setSelectedUsers] = useState<Set<string>>(new Set());
  const [hideSuperseded, setHideSuperseded] = useState(true);
  const [initialized, setInitialized] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [dateFilter, setDateFilter] = useState<DateFilter>('all');
  const [customDate, setCustomDate] = useState<string | null>(null);
  const [selectedMemoryId, setSelectedMemoryId] = useState<string | null>(null);
  const debounceRef = useRef<NodeJS.Timeout | null>(null);

  const selectedMemory = useMemo(
    () => memories.find(m => m.id === selectedMemoryId) ?? null,
    [memories, selectedMemoryId]
  );
  const supersededMemory = useMemo(
    () => (selectedMemory?.supersedes ? memories.find(m => m.id === selectedMemory.supersedes) ?? null : null),
    [memories, selectedMemory]
  );

  const handleSearchChange = useCallback((value: string) => {
    setSearchQuery(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      setDebouncedQuery(value.trim());
    }, 500);
  }, []);

  const allUsers = useMemo(() => {
    const users = new Set(memories.map(m => m.stored_by));
    return Array.from(users).sort();
  }, [memories]);

  if (!initialized && allUsers.length > 0) {
    const nonUnknown = allUsers.filter(u => u !== 'unknown');
    setSelectedUsers(new Set(nonUnknown.length > 0 ? nonUnknown : allUsers));
    setInitialized(true);
  }

  const filtered = useMemo(() => {
    const range = getDateFilterRange(dateFilter, customDate);
    return memories.filter(m => {
      if (!selectedTypes.has(m.type)) return false;
      if (selectedUsers.size > 0 && !selectedUsers.has(m.stored_by)) return false;
      if (hideSuperseded && m.is_superseded) return false;
      if (range) {
        const t = new Date(m.created_at);
        if (t < range.start || t >= range.end) return false;
      }
      if (debouncedQuery) {
        const q = debouncedQuery.toLowerCase();
        const inContent = m.content.toLowerCase().includes(q);
        const inReason = m.reason.toLowerCase().includes(q);
        const inTags = m.tags.some(t => t.toLowerCase().includes(q));
        const inFiles = m.files_touched.some(f => f.toLowerCase().includes(q));
        if (!inContent && !inReason && !inTags && !inFiles) return false;
      }
      return true;
    });
  }, [memories, selectedTypes, selectedUsers, hideSuperseded, debouncedQuery, dateFilter, customDate]);

  const useSessionGrouping = dateFilter !== 'all';
  const grouped = useMemo(() => {
    if (useSessionGrouping) return groupBySession(filtered);
    return groupByDate(filtered);
  }, [filtered, useSessionGrouping]);

  const typeCounts = useMemo(() => {
    const active = memories.filter(m => !m.is_superseded);
    return TYPES.reduce((acc, t) => {
      acc[t] = active.filter(m => m.type === t).length;
      return acc;
    }, {} as Record<MemoryType, number>);
  }, [memories]);

  function toggleType(t: MemoryType) {
    setSelectedTypes(prev => {
      const next = new Set(prev);
      if (next.has(t)) next.delete(t);
      else next.add(t);
      return next;
    });
  }

  function toggleUser(u: string) {
    setSelectedUsers(prev => {
      const next = new Set(prev);
      if (next.has(u)) next.delete(u);
      else next.add(u);
      return next;
    });
  }

  const [copied, setCopied] = useState(false);

  function copyFiltered() {
    const lines = filtered.map(m => {
      const type = m.type.replace('_', ' ').toUpperCase();
      const date = new Date(m.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
      let line = `[${type}] (${m.stored_by}, ${date}) ${m.content}`;
      if (m.reason) line += `\n  → ${m.reason}`;
      if (m.files_touched.length > 0) line += `\n  files: ${m.files_touched.join(', ')}`;
      return line;
    });
    const header = `trace — ${filtered.length} memories`;
    const activeFilters: string[] = [];
    if (debouncedQuery) activeFilters.push(`search: "${debouncedQuery}"`);
    if (dateFilter === 'custom' && customDate) activeFilters.push(`date: ${customDate}`);
    else if (dateFilter !== 'all') activeFilters.push(`date: ${dateFilter}`);
    const selectedTypesList = TYPES.filter(t => selectedTypes.has(t));
    if (selectedTypesList.length < TYPES.length) activeFilters.push(`types: ${selectedTypesList.join(', ')}`);
    if (selectedUsers.size > 0 && selectedUsers.size < allUsers.length) activeFilters.push(`users: ${[...selectedUsers].join(', ')}`);

    const filterLine = activeFilters.length > 0 ? `filters: ${activeFilters.join(' | ')}` : '';
    const text = [header, filterLine, '', ...lines].filter((l, i) => i !== 1 || l).join('\n');
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-zinc-900">Memories</h2>
          <p className="text-[13px] text-zinc-500 mt-0.5">
            {filtered.length} shown · {memories.filter(m => !m.is_superseded).length} active · {memories.length} total
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={copyFiltered}
            className={`h-8 px-3 text-[13px] font-medium rounded-md border shadow-sm transition-colors ${
              copied
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'border-zinc-200 text-zinc-600 bg-white hover:bg-zinc-50'
            }`}
          >
            {copied ? 'Copied!' : `Copy ${filtered.length}`}
          </button>
          <button
            onClick={() => startTransition(() => router.refresh())}
            disabled={isPending}
            className="h-8 px-3 text-[13px] font-medium rounded-md border border-zinc-200 text-zinc-600 bg-white hover:bg-zinc-50 shadow-sm transition-colors disabled:opacity-50"
          >
            {isPending ? 'Loading...' : 'Refresh'}
          </button>
        </div>
      </div>

      {/* Search */}
      <div className="relative">
        <svg className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
        </svg>
        <input
          type="text"
          value={searchQuery}
          onChange={e => handleSearchChange(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') {
              if (debounceRef.current) clearTimeout(debounceRef.current);
              setDebouncedQuery(searchQuery.trim());
            }
          }}
          placeholder="Search memories..."
          className="w-full h-9 bg-white border border-zinc-200 rounded-md pl-9 pr-4 text-[13px] text-zinc-900 placeholder-zinc-400 shadow-sm focus:outline-none focus:ring-2 focus:ring-zinc-900/5 focus:border-zinc-300 transition-all"
        />
        {debouncedQuery && (
          <div className="flex items-center gap-3 mt-2">
            <span className="text-[12px] text-zinc-500">
              {filtered.length} {filtered.length === 1 ? 'memory matches' : 'memories match'} &lsquo;{debouncedQuery}&rsquo;
            </span>
            <button
              onClick={() => { setSearchQuery(''); setDebouncedQuery(''); }}
              className="text-[12px] text-zinc-400 hover:text-zinc-700 transition-colors underline underline-offset-2"
            >
              Clear
            </button>
          </div>
        )}
      </div>

      {/* Filter bar */}
      <div className="space-y-3">
        {/* Date filter */}
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 bg-white border border-zinc-200 rounded-lg p-1 shadow-sm">
            {(['all', 'today', 'yesterday', 'week'] as DateFilter[]).map(f => (
              <button
                key={f}
                onClick={() => { setDateFilter(f); if (f !== 'custom') setCustomDate(null); }}
                className={`h-7 px-3 rounded-md text-[12px] font-medium transition-all ${
                  dateFilter === f
                    ? 'bg-zinc-900 text-white shadow-sm'
                    : 'text-zinc-500 hover:text-zinc-700'
                }`}
              >
                {f === 'all' ? 'All time' : f === 'week' ? 'This week' : f.charAt(0).toUpperCase() + f.slice(1)}
              </button>
            ))}
          </div>
          <input
            type="date"
            value={customDate ?? ''}
            onChange={e => {
              const val = e.target.value;
              if (val) { setCustomDate(val); setDateFilter('custom'); }
              else { setCustomDate(null); setDateFilter('all'); }
            }}
            className={`h-9 px-3 rounded-md text-[12px] font-medium border shadow-sm transition-all ${
              dateFilter === 'custom'
                ? 'bg-zinc-900 text-white border-zinc-900'
                : 'bg-white text-zinc-500 border-zinc-200 hover:border-zinc-300'
            }`}
          />
        </div>

        {/* Type & user filters */}
        <div className="flex flex-wrap items-center gap-1.5">
          {TYPES.map(t => (
            <button
              key={t}
              onClick={() => toggleType(t)}
              className={`h-7 px-2.5 rounded-md text-[11px] font-medium border transition-all ${
                selectedTypes.has(t)
                  ? `${TYPE_COLORS[t]} ring-1`
                  : TYPE_COLORS_INACTIVE
              }`}
            >
              {t.replace('_', ' ')} <span className="opacity-60 ml-0.5">{typeCounts[t]}</span>
            </button>
          ))}

          <span className="w-px h-5 bg-zinc-200 mx-1.5" />

          {allUsers.map(u => (
            <button
              key={u}
              onClick={() => toggleUser(u)}
              className={`h-7 px-2.5 rounded-md text-[11px] font-medium border transition-all ${
                selectedUsers.has(u)
                  ? 'bg-zinc-900 text-white border-zinc-900'
                  : 'bg-white text-zinc-400 border-zinc-200 hover:text-zinc-600 hover:border-zinc-300'
              }`}
            >
              {u}
            </button>
          ))}

          <span className="w-px h-5 bg-zinc-200 mx-1.5" />

          <button
            onClick={() => setHideSuperseded(!hideSuperseded)}
            className={`h-7 px-2.5 rounded-md text-[11px] font-medium border transition-all ${
              hideSuperseded
                ? 'bg-zinc-100 text-zinc-700 border-zinc-300'
                : 'bg-white text-zinc-400 border-zinc-200'
            }`}
          >
            hide superseded
          </button>
        </div>
      </div>

      {/* Grouped memories */}
      <div className="space-y-6">
        {grouped.map(([groupKey, group]) => (
          <section key={groupKey}>
            <div className="sticky top-[57px] z-10 bg-[#fafafa]/95 backdrop-blur-sm py-2 mb-3">
              <h3 className="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider">
                {useSessionGrouping ? formatSessionHeader(groupKey, group) : groupKey}
                <span className="text-zinc-300 ml-1.5 font-normal">({group.length})</span>
              </h3>
            </div>
            <div className="space-y-2">
              {group.map(memory => (
                <MemoryCard key={memory.id} memory={memory} searchQuery={debouncedQuery} onClick={() => setSelectedMemoryId(memory.id)} />
              ))}
            </div>
          </section>
        ))}
      </div>

      {filtered.length === 0 && (
        <p className="text-center text-zinc-400 py-16 text-sm">No memories match your filters.</p>
      )}

      {selectedMemory && (
        <MemoryDrawer
          memory={selectedMemory}
          supersededMemory={supersededMemory}
          onClose={() => setSelectedMemoryId(null)}
        />
      )}
    </div>
  );
}
