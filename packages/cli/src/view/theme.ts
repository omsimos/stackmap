import { relativeLuminance, type ThemeName } from '@stackmap/core';

export type ThemeChoice = 'auto' | 'dark' | 'light';
export const THEME_CHOICES: readonly ThemeChoice[] = ['auto', 'dark', 'light'];

interface Rgb { r: number; g: number; b: number }

const OSC11_REPLY = /\x1b\]11;rgb:([0-9a-f]{1,4})\/([0-9a-f]{1,4})\/([0-9a-f]{1,4})(?:\x07|\x1b\\)/i;

const channel = (hex: string) => parseInt(hex, 16) / (16 ** hex.length - 1);

export function parseOsc11(reply: string): Rgb | null {
  const m = OSC11_REPLY.exec(reply);
  return m ? { r: channel(m[1]!), g: channel(m[2]!), b: channel(m[3]!) } : null;
}

const toHex = (c: number) => Math.round(c * 255).toString(16).padStart(2, '0');

export function themeForBackground({ r, g, b }: Rgb): ThemeName {
  return relativeLuminance(`#${toHex(r)}${toHex(g)}${toHex(b)}`) > 0.5 ? 'light' : 'dark';
}

export function themeFromColorFgBg(value: string | undefined): ThemeName | null {
  const last = value?.split(';').pop();
  if (last === undefined || !/^\d+$/.test(last)) return null;
  return last === '7' || last === '15' ? 'light' : 'dark';
}

export interface ThemeIo {
  input: NodeJS.ReadableStream & { isTTY?: boolean; setRawMode?(raw: boolean): unknown };
  output: NodeJS.WritableStream;
  env: NodeJS.ProcessEnv;
  timeoutMs?: number;
}

function queryBackground({ input, output, timeoutMs = 200 }: ThemeIo): Promise<Rgb | null> {
  return new Promise((resolve) => {
    let received = '';
    let timer: ReturnType<typeof setTimeout> | undefined;
    const settle = (rgb: Rgb | null) => {
      clearTimeout(timer);
      input.removeListener('data', onData);
      resolve(rgb);
    };
    const onData = (chunk: Buffer | string) => {
      received += String(chunk);
      const rgb = parseOsc11(received);
      if (rgb) settle(rgb);
    };
    timer = setTimeout(() => settle(null), timeoutMs);
    input.on('data', onData);
    input.resume();
    output.write('\x1b]11;?\x07');
  });
}

export async function resolveTheme(choice: ThemeChoice, io: ThemeIo): Promise<ThemeName> {
  if (choice !== 'auto') return choice;
  const { input } = io;
  const raw = Boolean(input.isTTY && input.setRawMode);
  if (raw) input.setRawMode!(true);
  let background: Rgb | null;
  try {
    background = await queryBackground(io);
  } finally {
    if (raw) input.setRawMode!(false);
    input.pause();
  }
  return (background && themeForBackground(background)) ?? themeFromColorFgBg(io.env.COLORFGBG) ?? 'dark';
}
