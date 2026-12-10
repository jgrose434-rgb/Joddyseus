// backup.ts: a copy of the whole database before anything can be lost.
// The copies sit next to the database file, so a host disk keeps them.
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, statfsSync } from "node:fs";
import { dirname, join } from "node:path";
import { DB_PATH, db } from "./db.ts";

const KEEP = 8;
const MIN_FREE_BYTES = 20 * 1024 * 1024;
const DAY_MS = 12 * 60 * 60 * 1000;

function backupDir(): string {
  return join(dirname(DB_PATH), "backups");
}

function listBackups(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.startsWith("app-") && name.endsWith(".db"))
    .sort()
    .reverse();
}

/** Free space on the disk that holds the database. Undefined when unknown. */
function freeBytes(dir: string): number | undefined {
  try {
    const stat = statfsSync(dir);
    return Number(stat.bavail) * Number(stat.bsize);
  } catch {
    return undefined;
  }
}

/** Write one compacted copy, then keep only the newest few. */
export function backupNow(reason: string): string | null {
  const dir = backupDir();
  try {
    mkdirSync(dir, { recursive: true });
    const free = freeBytes(dir);
    if (free !== undefined && free < MIN_FREE_BYTES) {
      console.warn(`backup skipped: only ${Math.round(free / 1_000_000)} MB free`);
      return null;
    }
    // Milliseconds in the name, so two deletes in one second both keep a copy.
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").replace("T", "_").slice(0, 23);
    const file = join(dir, `app-${stamp}.db`);
    if (existsSync(file)) return file;
    db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    for (const old of listBackups(dir).slice(KEEP)) rmSync(join(dir, old), { force: true });
    console.log(`backup: ${file} (${reason})`);
    return file;
  } catch (error) {
    console.error(`backup failed (${reason}):`, (error as Error).message);
    return null;
  }
}

/** One copy a day is enough at start; deletes take their own copy. */
export function dailyBackup(): void {
  const dir = backupDir();
  const newest = listBackups(dir)[0];
  if (newest) {
    const age = Date.now() - statSync(join(dir, newest)).mtimeMs;
    if (age < DAY_MS) return;
  }
  backupNow("daily");
}

/** The copies on disk, newest first. Used by the health check. */
export function backupList(): { name: string; bytes: number; at: string }[] {
  const dir = backupDir();
  return listBackups(dir).map((name) => {
    const stat = statSync(join(dir, name));
    return { name, bytes: stat.size, at: stat.mtime.toISOString() };
  });
}
