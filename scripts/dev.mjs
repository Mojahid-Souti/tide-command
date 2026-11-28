// Runs the API server (port 8080) and the Vite dev server (port 5173) together.
import { spawn } from 'node:child_process';

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const run = (name, args, color) => {
  const p = spawn(npm, args, { stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32' });
  const tag = `\x1b[${color}m[${name}]\x1b[0m `;
  const pipe = (s, out) => s.on('data', (d) => d.toString().split('\n').filter(Boolean).forEach((l) => out.write(tag + l + '\n')));
  pipe(p.stdout, process.stdout);
  pipe(p.stderr, process.stderr);
  p.on('exit', (code) => { console.log(`${tag}exited (${code})`); process.exit(code ?? 0); });
  return p;
};
const procs = [run('api', ['run', 'dev', '--prefix', 'server'], 32), run('web', ['run', 'dev', '--prefix', 'web'], 36)];
process.on('SIGINT', () => { procs.forEach((p) => p.kill()); process.exit(0); });
