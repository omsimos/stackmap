import { mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { watchFile, type FileWatch } from '../src/watch';

let dir: string;
let file: string;
let watch: FileWatch | undefined;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

let saves = 0;
/**
 * Saves new content until `calls` reaches `count`: macOS can drop an event for a write right after the watch started,
 * so one write is not enough to prove the watcher saw it.
 */
async function saveUntil(calls: () => number, count: number) {
  const deadline = Date.now() + 8000;
  while (calls() < count) {
    if (Date.now() > deadline) throw new Error(`still ${calls()} of ${count} calls after 8 s`);
    writeFileSync(file, `save ${saves++}`);
    await pause(250);
  }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stackmap-watch-'));
  file = join(dir, 'd.json');
  writeFileSync(file, 'one');
});
afterEach(async () => {
  await watch?.close();
  watch = undefined;
  rmSync(dir, { recursive: true, force: true });
});

it('rebuilds once at start and once per changed save', async () => {
  const rebuild = vi.fn(async () => {});
  watch = watchFile(file, rebuild, () => {});
  await watch.ready;
  expect(rebuild).toHaveBeenCalledTimes(1);
  await saveUntil(() => rebuild.mock.calls.length, 2);
});

it('skips a save that leaves the bytes unchanged', async () => {
  const rebuild = vi.fn(async () => {});
  watch = watchFile(file, rebuild, () => {});
  await watch.ready;
  await saveUntil(() => rebuild.mock.calls.length, 2);
  writeFileSync(file, readFileSync(file));
  await pause(300);
  expect(rebuild).toHaveBeenCalledTimes(2);
});

it('reports a rebuild that throws through onError without stopping', async () => {
  const rebuild = vi.fn(async () => {});
  const onError = vi.fn();
  watch = watchFile(file, rebuild, onError);
  await watch.ready;
  rebuild.mockRejectedValueOnce(new Error('boom'));
  await saveUntil(() => onError.mock.calls.length, 1);
  expect((onError.mock.calls[0]?.[0] as Error).message).toContain('boom');
  const before = rebuild.mock.calls.length;
  await saveUntil(() => rebuild.mock.calls.length, before + 1);
});

it('keeps watching after the file is deleted and recreated', async () => {
  const rebuild = vi.fn(async () => {});
  watch = watchFile(file, rebuild, () => {});
  await watch.ready;
  await saveUntil(() => rebuild.mock.calls.length, 2);
  unlinkSync(file);
  await expect.poll(() => rebuild.mock.calls.length, { timeout: 4000 }).toBe(3);
  await saveUntil(() => rebuild.mock.calls.length, 4);
});
