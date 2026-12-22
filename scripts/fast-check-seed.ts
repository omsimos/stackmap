import * as fc from 'fast-check';

/** Runs are repeatable by default. `FC_SEED=random` explores; `FC_SEED=<number>` replays the seed a failure reports. */
const wanted = process.env.FC_SEED || '1';
const seed = wanted === 'random' ? Math.floor(Math.random() * 2 ** 31) : Number(wanted);
if (!Number.isInteger(seed)) throw new Error(`FC_SEED is a whole number or 'random', not '${wanted}'`);
fc.configureGlobal({ seed });
