import { createHash } from 'node:crypto';
import { GALLERY } from '@stackmap/core/gallery';
import { commerceApi, groupedPlatform } from '@stackmap/core/samples';
import { layoutDiagram } from '../src/index';

const sha256 = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export const sampleDigests = async (): Promise<Record<string, string>> =>
  Object.fromEntries(await Promise.all(Object.entries({ commerceApi, groupedPlatform, ...GALLERY }).map(async ([name, draft]) => [name, sha256(await layoutDiagram(draft))] as const)));
