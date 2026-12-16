import 'server-only';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let client: SupabaseClient | undefined;

// The CLI, local demos and build don't need a live dashboard database.
export function getSupabase() {
  if (client) return client;
  const { SUPABASE_URL, SUPABASE_SERVICE_KEY } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
    throw new Error('Set SUPABASE_URL and SUPABASE_SERVICE_KEY in packages/dashboard/.env.local to use the dashboard.');
  }
  client = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);
  return client;
}
