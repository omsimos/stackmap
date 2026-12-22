import { writeFileSync } from 'node:fs';
import { sampleDigests } from './sample-digests';

writeFileSync(new URL('../test/samples.digest.json', import.meta.url), `${JSON.stringify(await sampleDigests(), null, 2)}\n`);
