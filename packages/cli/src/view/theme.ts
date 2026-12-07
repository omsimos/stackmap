import { relativeLuminance, type ThemeName } from '@stackmap/core';

export type ThemeChoice = 'auto' | 'dark' | 'light';
export const THEME_CHOICES: readonly ThemeChoice[] = ['auto', 'dark', 'light'];
export const isThemeChoice = (value: string): value is ThemeChoice => (THEME_CHOICES as readonly string[]).includes(value);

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
  input: NodeJS.ReadableStream & {
    isTTY?: boolean;
    isRaw?: boolean;
    readableFlowing?: boolean | null;
    setRawMode?(raw: boolean): unknown;
  };
  output: NodeJS.WritableStream;
  env: NodeJS.ProcessEnv;
  timeoutMs?: number;
}

function readReply({ input, output, timeoutMs = 200 }: ThemeIo): Promise<Rgb | null> {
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
    try {
      output.write('\x1b]11;?\x07');
    } catch {
      resolve(null);
      return;
    }
    timer = setTimeout(() => settle(null), timeoutMs);
    input.on('data', onData);
    input.resume();
  });
}

async function queryBackground(io: ThemeIo): Promise<Rgb | null> {
  const { input } = io;
  const setRawMode = input.isTTY ? input.setRawMode?.bind(input) : undefined;
  const wasRaw = input.isRaw ?? false;
  const wasFlowing = input.readableFlowing === true;
  setRawMode?.(true);
  try {
    return await readReply(io);
  } finally {
    setRawMode?.(wasRaw);
    // Removing the listener never stops a flowing stream; an untouched one can't return to null, so pause.
    if (!wasFlowing) input.pause();
  }
}

export async function resolveTheme(choice: ThemeChoice, io: ThemeIo): Promise<ThemeName> {
  if (choice !== 'auto') return choice;
  const background = await queryBackground(io);
  return (background && themeForBackground(background)) ?? themeFromColorFgBg(io.env.COLORFGBG) ?? 'dark';
}
