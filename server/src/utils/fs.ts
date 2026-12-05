import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value: string): boolean {
  return UUID_REGEX.test(value);
}

/**
 * Resolves `targetPath` relative to `baseDir` and verifies the resolved path
 * stays strictly inside `baseDir`, preventing path traversal attacks.
 */
export function resolveContainedPath(baseDir: string, ...segments: string[]): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, ...segments);
  const rel = path.relative(resolvedBase, resolvedTarget);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error('Path traversal attempt detected');
  }
  return resolvedTarget;
}

/**
 * Verifies an already-absolute path resides strictly inside `baseDir`.
 */
export function assertPathInside(baseDir: string, absoluteTarget: string): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(absoluteTarget);
  const rel = path.relative(resolvedBase, resolvedTarget);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error('Access outside allowed directory denied');
  }
  return resolvedTarget;
}

/**
 * Atomic file write: writes to a sibling `.tmp` file, flushes with fsync,
 * and renames over the target path so interrupted uploads never corrupt saves.
 */
export async function atomicWriteFile(targetPath: string, data: Buffer | Uint8Array): Promise<void> {
  const dir = path.dirname(targetPath);
  await fsp.mkdir(dir, { recursive: true });
  const tmpPath = `${targetPath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  let handle: fsp.FileHandle | null = null;
  try {
    handle = await fsp.open(tmpPath, 'w', 0o644);
    await handle.writeFile(data);
    await handle.sync();
    await handle.close();
    handle = null;
    await fsp.rename(tmpPath, targetPath);
  } catch (err) {
    if (handle) {
      try {
        await handle.close();
      } catch {
        // ignore close errors
      }
    }
    try {
      await fsp.unlink(tmpPath);
    } catch {
      // ignore cleanup errors
    }
    throw err;
  }
}

export async function safeUnlink(targetPath: string | null | undefined): Promise<void> {
  if (!targetPath) return;
  try {
    await fsp.unlink(targetPath);
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      throw err;
    }
  }
}

export function ensureWritableDirs(dirs: string[]): void {
  for (const d of dirs) {
    if (!fs.existsSync(d)) {
      fs.mkdirSync(d, { recursive: true });
    }
  }
}
