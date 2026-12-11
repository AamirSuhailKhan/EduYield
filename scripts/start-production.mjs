import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const rootDir = path.resolve(import.meta.dirname, '..');
const distIndex = path.join(rootDir, 'dist', 'index.html');
const tsxCli = path.join(rootDir, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const serverEntry = path.join(rootDir, 'server.ts');

if (!fs.existsSync(distIndex)) {
  console.error('Production build missing (dist/index.html not found). Run `npm run build` first.');
  process.exit(1);
}

if (!fs.existsSync(tsxCli)) {
  console.error('Local `tsx` runtime not found at node_modules/tsx/dist/cli.mjs. Run `npm install` or `bun install --frozen-lockfile`.');
  process.exit(1);
}

const child = spawn(process.execPath, [tsxCli, serverEntry], {
  cwd: rootDir,
  env: { ...process.env, NODE_ENV: 'production' },
  stdio: 'inherit',
  shell: false,
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    if (!child.killed) {
      child.kill(signal);
    }
  });
}

child.on('error', (error) => {
  console.error('Failed to launch EduYield production server:', error.message);
  process.exit(1);
});

child.on('exit', (code, signal) => {
  if (code !== null) {
    process.exit(code);
  }
  process.exit(signal ? 1 : 0);
});
