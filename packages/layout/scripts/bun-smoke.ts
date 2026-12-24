import { deepStrictEqual } from 'node:assert';
import digests from '../test/samples.digest.json';
import { sampleDigests } from './sample-digests';

// vitest makes the same check under Node, so together they hold both runtimes to one layout.
deepStrictEqual(await sampleDigests(), digests);
console.log('✓ bun runtime: sample layouts match their digests');
