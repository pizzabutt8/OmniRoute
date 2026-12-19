import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const SUPABASE_URL = (process.env.SUPABASE_URL || "").trim().replace(/\/+$/, "");
const SUPABASE_KEY = (process.env.SUPABASE_SECRET_KEY || "").trim();
const DATA_DIR = path.resolve(process.env.DATA_DIR || "/app/data");
const BUCKET = "omniroute-state";
const OBJECT_KEY = "omniroute_backup.json.gz";
const DB_FILE = path.join(DATA_DIR, "storage.sqlite");
const SYNC_INTERVAL_MS = 15000;

if (!SUPABASE_URL || !SUPABASE_KEY) {
  process.exit(0);
}

const headers = (extra = {}) => ({
  apikey: SUPABASE_KEY,
  Authorization: `Bearer ${SUPABASE_KEY}`,
  ...extra,
});

async function ensureBucket() {
  try {
    const res = await fetch(`${SUPABASE_URL}/storage/v1/bucket`, {
      method: "POST",
      headers: headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({ id: BUCKET, name: BUCKET, public: false }),
    });
    if (!res.ok && res.status !== 409) {
      const txt = await res.text().catch(() => "");
      console.error(`[supabase-sync] ensureBucket HTTP ${res.status}: ${txt.slice(0, 180)}`);
    }
  } catch (err) {
    console.error("[supabase-sync] ensureBucket error:", err?.message || err);
  }
}

async function restore() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  await ensureBucket();
  try {
    const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}/${OBJECT_KEY}`, {
      method: "GET",
      headers: headers(),
    });
    if (res.status === 404 || res.status === 400) {
      console.log("[supabase-sync] No existing Supabase snapshot yet; starting fresh.");
      return;
    }
    if (!res.ok) {
      console.error(`[supabase-sync] restore HTTP ${res.status}`);
      return;
    }
    const gzBuf = Buffer.from(await res.arrayBuffer());
    const payload = JSON.parse(zlib.gunzipSync(gzBuf).toString("utf8"));
    const files = payload?.files || {};
    let restoredCount = 0;
    for (const [relName, b64] of Object.entries(files)) {
      if (!relName || relName.includes("..") || path.isAbsolute(relName)) continue;
      const dest = path.join(DATA_DIR, relName);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      const tmp = `${dest}.restore.tmp`;
      fs.writeFileSync(tmp, Buffer.from(String(b64), "base64"));
      fs.renameSync(tmp, dest);
      restoredCount += 1;
    }
    console.log(`[supabase-sync] Restored ${restoredCount} file(s) from Supabase into ${DATA_DIR}.`);
  } catch (err) {
    console.error("[supabase-sync] restore error:", err?.message || err);
  }
}

function dataFingerprint() {
  const parts = [];
  for (const name of ["storage.sqlite", "storage.sqlite-wal", "storage.sqlite-shm"]) {
    const p = path.join(DATA_DIR, name);
    try {
      const st = fs.statSync(p);
      parts.push(`${name}:${st.size}:${Math.floor(st.mtimeMs)}`);
    } catch {}
  }
  return parts.join("|");
}

async function createSnapshotPayload() {
  const files = {};
  if (fs.existsSync(DB_FILE)) {
    const tmpDb = path.join("/tmp", `omniroute_snap_${process.pid}.sqlite`);
    try {
      const Database = require("better-sqlite3");
      const db = new Database(DB_FILE, { readonly: true, fileMustExist: true });
      await db.backup(tmpDb);
      db.close();
      files["storage.sqlite"] = fs.readFileSync(tmpDb).toString("base64");
    } catch {
      files["storage.sqlite"] = fs.readFileSync(DB_FILE).toString("base64");
    } finally {
      try { fs.unlinkSync(tmpDb); } catch {}
    }
  }
  // Also preserve small key/config files in DATA_DIR (e.g. .key, *.json)
  try {
    for (const entry of fs.readdirSync(DATA_DIR, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      if (entry.name.startsWith("storage.sqlite")) continue;
      if (entry.name.endsWith(".tmp") || entry.name.endsWith(".log")) continue;
      const p = path.join(DATA_DIR, entry.name);
      const st = fs.statSync(p);
      if (st.size > 0 && st.size <= 2 * 1024 * 1024) {
        files[entry.name] = fs.readFileSync(p).toString("base64");
      }
    }
  } catch {}
  return zlib.gzipSync(JSON.stringify({ updatedAt: new Date().toISOString(), files }));
}

async function backupOnce() {
  if (!fs.existsSync(DB_FILE)) return false;
  const gzBuf = await createSnapshotPayload();
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}/${OBJECT_KEY}`, {
    method: "POST",
    headers: headers({
      "Content-Type": "application/gzip",
      "x-upsert": "true",
    }),
    body: gzBuf,
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    console.error(`[supabase-sync] backup HTTP ${res.status}: ${txt.slice(0, 180)}`);
    return false;
  }
  return true;
}

const mode = process.argv[2] || "restore";
if (mode === "restore") {
  await restore();
} else if (mode === "daemon") {
  let lastFp = dataFingerprint();
  let syncing = false;
  const tick = async () => {
    if (syncing) return;
    const fp = dataFingerprint();
    if (!fp || fp === lastFp) return;
    syncing = true;
    try {
      if (await backupOnce()) {
        lastFp = fp;
      }
    } catch (err) {
      console.error("[supabase-sync] tick error:", err?.message || err);
    } finally {
      syncing = false;
    }
  };
  const timer = setInterval(tick, SYNC_INTERVAL_MS);
  timer.unref();
  // Keep alive while parent container runs; flush on SIGTERM/SIGINT
  const shutdown = async () => {
    try { await backupOnce(); } catch {}
    process.exit(0);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
  setInterval(() => {}, 60000);
}
