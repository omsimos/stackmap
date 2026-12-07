import { describe, expect, it } from 'vitest';
import { viewGate } from '../src/view-gate';

const terminal = { print: false, stdinTTY: true, stdoutTTY: true };

describe('viewGate', () => {
  it('refuses Node 22 with the exact copy', () => {
    const r = viewGate({ nodeVersion: '22.12.0', kind: 'architecture', print: true, stdinTTY: true, stdoutTTY: true });
    expect(r).toEqual({
      code: 2,
      stdout: '',
      stderr: 'stackmap view needs Node 24 or later (this is 22.12.0). stackmap serve shows the diagram in a browser.\n',
    });
  });

  it('checks the Node version before anything else', () => {
    const r = viewGate({ nodeVersion: '23.11.1', kind: 'workflow', print: false, stdinTTY: false, stdoutTTY: false });
    expect(r?.stderr).toMatch(/^stackmap view needs Node 24 or later \(this is 23\.11\.1\)/);
  });

  it('refuses lane kinds', () => {
    for (const kind of ['workflow', 'lifecycle'] as const)
      expect(viewGate({ nodeVersion: '24.0.0', kind, ...terminal })).toEqual({
        code: 2,
        stdout: '',
        stderr: `stackmap view doesn't draw ${kind} diagrams yet. stackmap serve shows it in a browser.\n`,
      });
  });

  it('needs a terminal unless printing', () => {
    const tty = 'stackmap view needs a terminal; use --print for text output\n';
    expect(viewGate({ nodeVersion: '24.0.0', kind: 'dataflow', ...terminal, stdoutTTY: false })).toEqual({ code: 2, stdout: '', stderr: tty });
    expect(viewGate({ nodeVersion: '24.0.0', kind: 'dataflow', ...terminal, stdinTTY: false })?.stderr).toBe(tty);
    expect(viewGate({ nodeVersion: '24.0.0', kind: 'dataflow', print: true, stdinTTY: false, stdoutTTY: false })).toBeNull();
  });

  it('refuses a dumb terminal unless printing', () => {
    const tty = 'stackmap view needs a terminal; use --print for text output\n';
    expect(viewGate({ nodeVersion: '24.0.0', kind: 'dataflow', ...terminal, term: 'dumb' })).toEqual({ code: 2, stdout: '', stderr: tty });
    expect(viewGate({ nodeVersion: '24.0.0', kind: 'dataflow', ...terminal, print: true, term: 'dumb' })).toBeNull();
    expect(viewGate({ nodeVersion: '24.0.0', kind: 'dataflow', ...terminal, term: 'xterm-256color' })).toBeNull();
  });

  it('lets a valid case through', () => {
    expect(viewGate({ nodeVersion: '24.1.0', kind: 'sequence', ...terminal })).toBeNull();
    expect(viewGate({ nodeVersion: '26.0.0', ...terminal })).toBeNull();
  });
});
