import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { parseOsc11, resolveTheme, themeForBackground, themeFromColorFgBg } from '../../src/view/theme';

const LIGHT_REPLY = '\x1b]11;rgb:ffff/ffff/ffff\x07';

function makeIo(env: NodeJS.ProcessEnv = {}, timeoutMs = 20) {
  const input = new PassThrough();
  const output = new PassThrough();
  const written: string[] = [];
  output.on('data', (d) => written.push(String(d)));
  return { input, output, written, io: { input, output, env, timeoutMs } };
}

describe('parseOsc11', () => {
  it('parses 4-, 2- and 1-digit replies with BEL or ST', () => {
    expect(parseOsc11('\x1b]11;rgb:ffff/ffff/ffff\x07')).toEqual({ r: 1, g: 1, b: 1 });
    expect(parseOsc11('\x1b]11;rgb:12/12/12\x1b\\')!.r).toBeCloseTo(0x12 / 0xff);
    expect(parseOsc11('\x1b]11;rgb:f/0/0\x07')).toEqual({ r: 1, g: 0, b: 0 });
    expect(parseOsc11('garbage')).toBeNull();
  });
});

describe('themeForBackground', () => {
  it('splits light from dark at luminance 0.5', () => {
    const grey = (n: number) => ({ r: n / 255, g: n / 255, b: n / 255 });
    expect(themeForBackground(grey(0xff))).toBe('light');
    expect(themeForBackground(grey(0x12))).toBe('dark');
    expect(themeForBackground({ r: 0xf4 / 255, g: 0xf4 / 255, b: 0xf3 / 255 })).toBe('light');
    expect(themeForBackground(grey(0x80))).toBe('dark');
  });
});

describe('themeFromColorFgBg', () => {
  it('reads COLORFGBG', () => {
    expect(themeFromColorFgBg('0;15')).toBe('light');
    expect(themeFromColorFgBg('15;0')).toBe('dark');
    expect(themeFromColorFgBg('7')).toBe('light');
    expect(themeFromColorFgBg('x')).toBeNull();
    expect(themeFromColorFgBg(undefined)).toBeNull();
  });
});

describe('resolveTheme', () => {
  it('uses the terminal reply', async () => {
    const { input, io, written } = makeIo({}, 1000);
    const pending = resolveTheme('auto', io);
    input.emit('data', Buffer.from(LIGHT_REPLY));
    expect(await pending).toBe('light');
    expect(written.join('')).toBe('\x1b]11;?\x07');
  });

  it('accumulates a reply that arrives in chunks', async () => {
    const { input, io } = makeIo({}, 1000);
    const pending = resolveTheme('auto', io);
    input.emit('data', Buffer.from('\x1b]11;rgb:ff'));
    input.emit('data', Buffer.from('ff/ffff/ffff\x07'));
    expect(await pending).toBe('light');
  });

  it('falls back to COLORFGBG, then dark, when the terminal is silent', async () => {
    expect(await resolveTheme('auto', makeIo({ COLORFGBG: '0;15' }).io)).toBe('light');
    expect(await resolveTheme('auto', makeIo({}).io)).toBe('dark');
  });

  it('honours an explicit choice without writing to the terminal', async () => {
    const { io, written } = makeIo({ COLORFGBG: '0;15' });
    expect(await resolveTheme('dark', io)).toBe('dark');
    expect(await resolveTheme('light', io)).toBe('light');
    expect(written).toEqual([]);
  });

  it('restores raw mode to its previous state', async () => {
    for (const wasRaw of [false, true]) {
      const { input, io } = makeIo();
      const raw: boolean[] = [];
      Object.assign(input, { isTTY: true, isRaw: wasRaw, setRawMode: (r: boolean) => raw.push(r) });
      await resolveTheme('auto', io);
      expect(raw).toEqual([true, wasRaw]);
    }
  });

  it('leaves a flowing input flowing and a paused input paused', async () => {
    const flowing = makeIo();
    flowing.input.resume();
    const flowingBefore = flowing.input.listenerCount('data');
    await resolveTheme('auto', flowing.io);
    expect(flowing.input.readableFlowing).toBe(true);
    expect(flowing.input.listenerCount('data')).toBe(flowingBefore);

    const paused = makeIo();
    paused.input.pause();
    await resolveTheme('auto', paused.io);
    expect(paused.input.readableFlowing).toBe(false);
    expect(paused.input.listenerCount('data')).toBe(0);
  });

  it('falls back when the terminal cannot be written to, leaving no listener', async () => {
    const { input, io } = makeIo({ COLORFGBG: '0;15' }, 1000);
    const output = { write: () => { throw new Error('EPIPE'); } } as unknown as NodeJS.WritableStream;
    expect(await resolveTheme('auto', { ...io, output })).toBe('light');
    expect(input.listenerCount('data')).toBe(0);
  });
});
