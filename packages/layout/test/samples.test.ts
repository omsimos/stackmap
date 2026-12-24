import { expect, it } from 'vitest';
import { sampleDigests } from '../scripts/sample-digests';
import digests from './samples.digest.json';

it('lays the samples out as last recorded (bun run layout:samples records a change)', async () => {
  expect(await sampleDigests()).toEqual(digests);
});
