import { readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Where CoreML compiles models: the system's temporary directory, whatever TMPDIR says. */
export const compiledModelDirectory = process.platform === 'darwin' ? tmpdir() : null;

/**
 * Removes the models that finished processes compiled. A process that exits or is stopped without
 * releasing its ONNX sessions leaves them there; the file names carry its process ID.
 */
export async function removeCompiledModels(pids, directory = compiledModelDirectory) {
  const owners = new Set([...pids].filter(Boolean).map(String));
  if (!directory || !owners.size) return;
  for (const name of await readdir(directory)) {
    const pid = name.match(/^onnxruntime-[0-9A-F-]{36}-(\d+)-[0-9A-F]+\./i)?.[1];
    if (owners.has(pid)) await rm(join(directory, name), { recursive: true, force: true });
  }
}
