import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { translationAdvancedArgs } from '../../../server/kernels/kernel-options.mjs';

const schema = async () => ({
  options: [{ id: 'prompt', type: 'string', default: '', flag: '--prompt' }],
});

test('a missing prompt file is named before the Fast kernel starts', async () => {
  const path = join(await mkdtemp(join(tmpdir(), 'pmr-prompt-')), 'prompt file.txt');
  const args = () => translationAdvancedArgs('pdf_math_fast', { prompt: path }, schema);
  await assert.rejects(args, { message: `Prompt file not found: ${path}` });
  await writeFile(path, '${text}');
  assert.deepEqual((await args()).args, [`--prompt=${path}`]);
});
