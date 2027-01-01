import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { deliverCommand, failure, validateCommand, type CommandResult } from './commands';
import { openInBrowser } from './open';
import { printable } from './printable';
import { serve } from './serve';
import { styleFor } from './style';

const help = (version: string) => `stackmap ${version}: validate agent-authored diagrams and deliver an offline HTML viewer

Usage:
  stackmap validate <diagram.json> [--json]      check the diagram; exit 1 on errors
  stackmap deliver  <diagram.json> [-o out.html] [--open] [--compare earlier.json]
                                                 validate, lay out and write the viewer
  stackmap serve    <diagram.json> [--port 4400] [--compare earlier.json]
                                                 live viewer that reloads when the file changes

Options:
  --json         machine-readable diagnostics (validate)
  -o, --out      output path (deliver; default: next to the input, .html)
  --open         open the written viewer in the default browser (deliver)
  --compare      an earlier version of the diagram: show what was added, removed
                 and changed since (deliver, serve)
  --port         port for serve (default 4400; the next free one is used if taken)
  -h, --help     show this help
  -v, --version  show the version
`;

const style = styleFor(process.stdout);

// On a TTY a command's stdout goes under the banner, indented like the brand's CLI sample.
const sign = (command: string, text: string) => {
  const banner = style.banner(command);
  return banner && text ? banner + text.replace(/^(?=.)/gm, '  ') : text;
};
const signed = (command: string, r: CommandResult): CommandResult => ({ ...r, stdout: sign(command, r.stdout) });
const progress = (line: string) => process.stderr.write(`${printable(line)}\n`);

export async function run(argv: string[], version: string): Promise<CommandResult> {
  const HELP = help(version);
  const usage = (msg: string): CommandResult => ({ code: 2, stdout: '', stderr: `stackmap: ${msg}\n\n${HELP}` });
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        json: { type: 'boolean' },
        out: { type: 'string', short: 'o' },
        open: { type: 'boolean' },
        compare: { type: 'string' },
        port: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
    });
  } catch (e) {
    // The message quotes an argument as it is, and has line breaks of its own.
    const shown = argv.map(printable);
    return shown.every((arg, i) => arg === argv[i]) ? usage((e as Error).message) : run(shown, version);
  }
  const { values, positionals } = parsed;
  if (values.version) return { code: 0, stdout: `${version}\n`, stderr: '' };
  const [command, file, ...extra] = positionals;
  if (values.help || command === 'help') return { code: 0, stdout: HELP, stderr: '' };
  if (!command) return usage('missing command');
  if (command !== 'validate' && command !== 'deliver' && command !== 'serve') return usage(`unknown command "${printable(command)}"`);
  if (!file || extra.length) return usage(`${command} takes exactly one diagram file`);
  if (values.port !== undefined && command !== 'serve') return usage('--port applies to serve');
  if (values.open && command !== 'deliver') return usage('--open applies to deliver');
  if (values.compare !== undefined && command === 'validate') return usage('--compare applies to deliver and serve');
  if (values.out !== undefined && command !== 'deliver') return usage(`-o/--out applies to deliver, not ${command}`);
  if (command === 'validate')
    return values.json ? validateCommand(file, { json: true }) : signed(command, await validateCommand(file, { json: false }));
  if (values.json) return usage(`--json applies to validate, not ${command}`);
  let template: string;
  try {
    template = readFileSync(new URL('./viewer.html', import.meta.url), 'utf8');
  } catch (e) {
    return failure(new Error(`viewer template missing (${(e as Error).message})`));
  }
  if (command === 'deliver') {
    const open = values.open ? openInBrowser : undefined;
    return signed(command, await deliverCommand(file, { template, out: values.out, compare: values.compare, style, open, progress }));
  }

  // Digits only: Number('') and Number(' ') are 0, which would silently mean "any free port".
  const port = values.port === undefined ? 4400 : /^\d+$/.test(values.port) ? Number(values.port) : NaN;
  if (!(port >= 0 && port <= 65535)) return usage(`--port must be 0-65535, got "${printable(values.port!)}"`);
  const server = await serve(file, { template, port, compare: values.compare, log: progress });
  process.stdout.write(sign(command, `serving ${style.path(server.url)} · watching ${printable(file)} · Ctrl-C to stop\n`));
  await new Promise<void>((resolve) => process.once('SIGINT', resolve));
  await server.close();
  return { code: 0, stdout: '', stderr: '' };
}
