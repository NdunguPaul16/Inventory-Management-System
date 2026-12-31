import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, readdir, readFile, writeFile, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { registerStop, requestStop } from './dev-control.mjs';

test('only a disconnected prior owner can be replaced, even with two launchers', async () => {
  const previous = process.env.LOCALAPPDATA;
  const scratch = await mkdtemp(join(tmpdir(), 'ims-control-'));
  const dir = join(scratch, 'InventoryInc');
  await mkdir(dir);
  let close;
  let calls = 0;
  try {
    process.env.LOCALAPPDATA = scratch;
    // Real interrupted launcher. Exit without invoking the unregister callback.
    await promisify(execFile)(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        "import { registerStop } from './backend/scripts/dev-control.mjs'; await registerStop(()=>{});process.exit(0)",
      ],
      { windowsHide: true, timeout: 10000 },
    );
    const files = await readdir(dir);
    assert.equal(files.length, 1);
    const marker = join(dir, files[0]);
    const lost = await readFile(marker, 'utf8');
    const claims = await Promise.allSettled([
      registerStop(() => calls++),
      registerStop(() => calls++),
    ]);
    const winners = claims.filter((x) => x.status === 'fulfilled');
    close = winners[0]?.value;
    assert.equal(winners.length, 1);
    assert.notEqual(await readFile(marker, 'utf8'), lost);
    await assert.rejects(registerStop(() => calls++));
    assert.equal(calls, 0);
    await requestStop();
    assert.equal(calls, 1);
    await close();
    close = undefined;
    assert.deepEqual(await readdir(dir), []);
    await writeFile(marker, 'invalid', { flag: 'wx' });
    await assert.rejects(registerStop(() => calls++));
    await assert.rejects(requestStop());
    assert.equal(await readFile(marker, 'utf8'), 'invalid');
  } finally {
    await close?.();
    if (previous === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = previous;
    for (const name of await readdir(dir)) await unlink(join(dir, name));
    await rmdir(dir);
    await rmdir(scratch);
  }
});
