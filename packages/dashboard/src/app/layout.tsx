import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'trace',
  description: 'Shared memory for AI coding agents',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="bg-[#fafafa] text-zinc-900 min-h-screen antialiased font-sans">
        <nav className="bg-white border-b border-zinc-200/80 px-6 py-3.5 sticky top-0 z-40">
          <div className="max-w-6xl mx-auto flex items-center gap-6">
            <h1 className="text-[15px] font-semibold tracking-tight">trace</h1>
            <a href="/overview" className="text-[13px] text-zinc-500 hover:text-zinc-900 transition-colors">
              overview
            </a>
            <a href="/memories" className="text-[13px] text-zinc-500 hover:text-zinc-900 transition-colors">
              memories
            </a>
            <a href="/rules" className="text-[13px] text-zinc-500 hover:text-zinc-900 transition-colors">
              rules
            </a>
            <a href="/memories/new" className="text-[13px] text-zinc-500 hover:text-zinc-900 transition-colors">
              new memory
            </a>
          </div>
        </nav>
        <main className="max-w-6xl mx-auto px-6 py-8">
          {children}
        </main>
      </body>
    </html>
  );
}
