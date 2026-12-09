import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';

export const isNative = Capacitor.isNativePlatform();
const PREFIX = 'eightbit:';

export function nowString() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export async function ensureDirs() {
  if (!isNative) return;
  for (const dir of ['memory', 'memory/images']) {
    try {
      await Filesystem.mkdir({ path: dir, directory: Directory.Data, recursive: true });
    } catch (_) {
      /* already exists */
    }
  }
}

export async function readText(path) {
  if (!isNative) {
    return localStorage.getItem(PREFIX + path);
  }
  try {
    const res = await Filesystem.readFile({ path, directory: Directory.Data, encoding: Encoding.UTF8 });
    return typeof res.data === 'string' ? res.data : '';
  } catch (_) {
    return null;
  }
}

export async function writeText(path, data) {
  if (!isNative) {
    localStorage.setItem(PREFIX + path, data);
    return;
  }
  await Filesystem.writeFile({ path, data, directory: Directory.Data, encoding: Encoding.UTF8, recursive: true });
}

export async function fileExists(path) {
  if (!isNative) {
    return localStorage.getItem(PREFIX + path) !== null;
  }
  try {
    await Filesystem.stat({ path, directory: Directory.Data });
    return true;
  } catch (_) {
    return false;
  }
}

export async function deleteFile(path) {
  if (!isNative) {
    localStorage.removeItem(PREFIX + path);
    return;
  }
  try {
    await Filesystem.deleteFile({ path, directory: Directory.Data });
  } catch (_) {
    /* not found */
  }
}

export async function wipeAllUserData({ keepApi = false } = {}) {
  const skip = new Set();
  if (keepApi) skip.add('api_config.json');
  if (!isNative) {
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(PREFIX)) keys.push(key);
    }
    for (const key of keys) {
      const path = key.slice(PREFIX.length);
      if (skip.has(path)) continue;
      localStorage.removeItem(key);
    }
    return;
  }
  for (const path of ['persona.txt', 'config.json', 'api_config.json']) {
    if (skip.has(path)) continue;
    await deleteFile(path);
  }
  const images = await listDir('memory/images');
  for (const name of images) {
    await deleteFile(`memory/images/${name}`);
  }
  const mem = await listDir('memory');
  for (const name of mem) {
    if (name === 'images') continue;
    await deleteFile(`memory/${name}`);
  }
}

export async function listDir(path) {
  if (!isNative) {
    const prefix = PREFIX + path.replace(/\/$/, '') + '/';
    const names = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(prefix)) {
        const rest = key.slice(prefix.length);
        if (rest && !rest.includes('/')) names.push(rest);
      }
    }
    return names;
  }
  try {
    const res = await Filesystem.readdir({ path, directory: Directory.Data });
    return (res.files || []).map((f) => (typeof f === 'string' ? f : f.name)).filter(Boolean);
  } catch (_) {
    return [];
  }
}

/**
 * Recover an array literal that was cut off mid-write.
 * Returns the largest prefix that still forms a valid JSON array, or null.
 */
function repairTruncatedArray(raw) {
  const s = String(raw);
  const open = s.indexOf('[');
  if (open === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;
  let lastComplete = -1;

  for (let i = open; i < s.length; i += 1) {
    const ch = s[i];

    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }

    if (ch === '{' || ch === '[') {
      depth += 1;
      continue;
    }

    if (ch === '}' || ch === ']') {
      depth -= 1;
      if (depth === 1) {
        lastComplete = i;
      } else if (depth === 0) {
        break;
      }
      continue;
    }
  }

  if (lastComplete === -1) return '[]';
  return `${s.slice(open, lastComplete + 1)}]`;
}

function parseLenient(raw) {
  try {
    return { status: 'ok', data: JSON.parse(raw) };
  } catch (_) {
    /* fall through to repair */
  }
  const head = String(raw).trimStart()[0];
  if (head !== '[') return { status: 'corrupt', data: null };

  const repaired = repairTruncatedArray(raw);
  if (repaired === null) return { status: 'corrupt', data: null };
  try {
    return { status: 'recovered', data: JSON.parse(repaired) };
  } catch (_) {
    return { status: 'corrupt', data: null };
  }
}

/**
 * Read JSON with truncation tolerance.
 * status: 'missing' | 'ok' | 'recovered' | 'corrupt'
 */
export async function readJSONSafe(path) {
  const raw = await readText(path);
  if (raw === null || raw === '') {
    return { status: raw === null ? 'missing' : 'corrupt', data: null };
  }

  const parsed = parseLenient(raw);
  if (parsed.status === 'corrupt') {
    return { status: 'corrupt', data: null };
  }

  const data = parsed.data;
  if (Array.isArray(data)) {
    for (const item of data) {
      if (item && typeof item === 'object' && 'role' in item && !('time' in item)) {
        item.time = nowString();
      }
    }
  }

  if (parsed.status === 'recovered') {
    try {
      await writeJSONAtomic(path, data);
    } catch (_) {
      /* keep going with in-memory data */
    }
  }

  return { status: parsed.status, data };
}

export async function readJSON(path, defaultValue) {
  const res = await readJSONSafe(path);
  if (res.status === 'ok' || res.status === 'recovered') return res.data;
  return defaultValue;
}

/**
 * Atomic write: temp file -> backup swap -> commit, so a crash can never
 * leave the real file truncated.
 *
 * Writes to the same path are serialised through a per-path promise chain:
 * several callers (e.g. appendMessage + repairMissingEmbeddings) can fire at
 * once, and overlapping temp/backup swaps on one file would otherwise corrupt
 * it or lose an update.
 */
const writeLocks = new Map();

export async function writeTextAtomic(path, data) {
  if (!isNative) {
    localStorage.setItem(PREFIX + path, data);
    return;
  }
  const previous = writeLocks.get(path) || Promise.resolve();
  const task = previous.catch(() => {}).then(() => writeTextAtomicInner(path, data));
  writeLocks.set(path, task);
  try {
    await task;
  } finally {
    if (writeLocks.get(path) === task) writeLocks.delete(path);
  }
}

async function writeTextAtomicInner(path, data) {
  const tmp = `${path}.tmp`;
  const bak = `${path}.bak`;

  await Filesystem.writeFile({
    path: tmp,
    data,
    directory: Directory.Data,
    encoding: Encoding.UTF8,
    recursive: true,
  });

  await deleteFile(bak);
  const hadTarget = await fileExists(path);

  if (hadTarget) {
    await Filesystem.rename({ from: path, to: bak, directory: Directory.Data });
  }

  try {
    await Filesystem.rename({ from: tmp, to: path, directory: Directory.Data });
  } catch (e) {
    if (hadTarget) {
      try {
        await Filesystem.rename({ from: bak, to: path, directory: Directory.Data });
      } catch (_) {
        /* best effort rollback */
      }
    }
    try {
      await Filesystem.writeFile({
        path,
        data,
        directory: Directory.Data,
        encoding: Encoding.UTF8,
        recursive: true,
      });
      await deleteFile(tmp);
    } catch (_) {
      throw e;
    }
  }

  await deleteFile(bak);
}

export async function writeJSONAtomic(path, data) {
  await writeTextAtomic(path, JSON.stringify(data, null, 2));
}

export async function writeJSON(path, data) {
  await writeTextAtomic(path, JSON.stringify(data, null, 2));
}

/**
 * Clean up leftovers from an interrupted atomic write.
 * - *.tmp with no base file  -> promote (the write finished but rename did not)
 * - *.bak with no base file  -> restore (the swap was interrupted)
 * - otherwise                 -> discard stale leftover
 */
export async function reconcileDir(dir) {
  if (!isNative) return;
  const names = await listDir(dir);
  const leftovers = names.filter((n) => n.endsWith('.tmp') || n.endsWith('.bak'));
  for (const name of leftovers) {
    const base = name.slice(0, -4);
    const basePath = `${dir}/${base}`;
    const leftoverPath = `${dir}/${name}`;
    const baseExists = await fileExists(basePath);
    try {
      if (!baseExists) {
        await Filesystem.rename({ from: leftoverPath, to: basePath, directory: Directory.Data });
      } else {
        await Filesystem.deleteFile({ path: leftoverPath, directory: Directory.Data });
      }
    } catch (_) {
      /* ignore and continue */
    }
  }
}

export async function writeBase64File(path, base64) {
  if (!isNative) {
    localStorage.setItem(PREFIX + path, base64);
    return;
  }
  await Filesystem.writeFile({ path, data: base64, directory: Directory.Data, recursive: true });
}

export async function readBase64File(path) {
  if (!isNative) {
    const raw = localStorage.getItem(PREFIX + path);
    if (!raw) return null;
    return raw.startsWith('data:') ? raw.split(',')[1] || null : raw;
  }
  try {
    const res = await Filesystem.readFile({ path, directory: Directory.Data });
    return typeof res.data === 'string' ? res.data : null;
  } catch (_) {
    return null;
  }
}

export async function getImageSrc(path) {
  if (!isNative) {
    const raw = localStorage.getItem(PREFIX + path);
    if (!raw) return null;
    if (raw.startsWith('data:')) return raw;
    const ext = (path.split('.').pop() || 'jpeg').toLowerCase();
    const mime = ext === 'jpg' ? 'jpeg' : ext;
    return `data:image/${mime};base64,${raw}`;
  }
  try {
    const res = await Filesystem.getUri({ path, directory: Directory.Data });
    return Capacitor.convertFileSrc(res.uri);
  } catch (_) {
    return null;
  }
}
