import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import dotenv from 'dotenv';
import { getSupabaseAdminClient } from './db/supabaseClient';
import { createSupabaseApiApp } from './supabaseServer';

dotenv.config();

const port = Number.parseInt(process.env.PORT || process.env.POS_API_PORT || '47821', 10);
const host = process.env.HOST || '0.0.0.0';
const uploadsDir = path.resolve(process.cwd(), 'data', 'uploads');
const distDir = fs.existsSync(path.resolve(process.cwd(), 'dist'))
  ? path.resolve(process.cwd(), 'dist')
  : path.resolve(__dirname, '../../../dist');

async function main() {
  const supabase = getSupabaseAdminClient();
  const { error } = await supabase.from('cafe_settings').select('id').eq('id', 1).maybeSingle();
  if (error) {
    throw new Error(`Supabase startup verification failed: ${error.message}`);
  }

  const app = createSupabaseApiApp(supabase, {
    uploadsDir,
    host,
  });

  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/uploads')) {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(port, host, () => {
    console.info(`[ytp-cafe-pos] Standalone server listening on http://${host}:${port} (DB: Supabase)`);
  });
}

main().catch((err) => {
  console.error('[ytp-cafe-pos] Fatal startup error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
