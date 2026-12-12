// npm run db:push [-- --dry-run]
// Applies supabase/migrations (+ supabase/seed.sql) to the hosted database
// in SUPABASE_DB_URL. Cross-platform: runs the local Supabase CLI directly.
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const url = process.env.SUPABASE_DB_URL;
if (!url) {
  console.error("Set SUPABASE_DB_URL in .env.local (Supabase dashboard -> Connect -> Session pooler URI).");
  process.exit(1);
}

const cli = join(process.cwd(), "node_modules", "supabase", "dist", "supabase.js");
const args = [cli, "db", "push", `--remote=${url}`, "--include-seed", ...process.argv.slice(2)];
const host = (() => {
  try {
    return new URL(url).host;
  } catch {
    return "(unparseable URL)";
  }
})();
console.log(`Pushing migrations + seed to ${host} ...`);
const result = spawnSync(process.execPath, args, { stdio: "inherit" });
process.exit(result.status ?? 1);
