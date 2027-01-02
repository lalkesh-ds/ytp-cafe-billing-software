import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Express } from 'express';

const {
  getSupabaseAdminClient,
  isSupabaseConfigured,
} = require('../src/backend/db/supabaseClient') as typeof import('../src/backend/db/supabaseClient');
const {
  createSupabaseApiApp,
} = require('../src/backend/supabaseServer') as typeof import('../src/backend/supabaseServer');

let cachedApp: Express | null = null;

function getApp(): Express {
  if (!cachedApp) {
    const supabase = getSupabaseAdminClient();
    cachedApp = createSupabaseApiApp(supabase, {
      uploadsDir: process.env.VERCEL ? '/tmp/ytp-cafe-uploads' : undefined,
    });
  }
  return cachedApp;
}

function handler(req: IncomingMessage, res: ServerResponse): void {
  if (!isSupabaseConfigured()) {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        error:
          'Supabase is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Vercel Environment Variables.',
      })
    );
    return;
  }

  const app = getApp();
  app(req as Parameters<Express>[0], res as Parameters<Express>[1]);
}

module.exports = handler;
