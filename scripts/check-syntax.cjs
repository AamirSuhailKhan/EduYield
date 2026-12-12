const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const files = [];
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (/\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts')) files.push(full);
  }
}

walk('src');
files.push('server.ts', 'vite.config.ts');

const ts = require(process.env.TYPESCRIPT_MODULE || 'typescript');
if (typeof ts.transpileModule === 'function' && ts.ScriptTarget && ts.ModuleKind && ts.JsxEmit) {
  const errors = [];
  for (const file of files) {
    const result = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      fileName: file,
      reportDiagnostics: true,
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        jsx: ts.JsxEmit.ReactJSX,
        isolatedModules: true,
      },
    });
    for (const d of result.diagnostics || []) {
      if (d.category === ts.DiagnosticCategory.Error) {
        errors.push(`${file}: ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`);
      }
    }
  }
  console.log(`TypeScript ${ts.version} transpile-only inspection`);
  console.log('Files checked:', files.length);
  console.log('Syntax diagnostics:', errors.length);
  if (errors.length) {
    console.log(errors.join('\n'));
    process.exitCode = 1;
  }
} else {
  // TypeScript 7 (tsgo) uses native compiler CLI rather than legacy JS transpileModule enums.
  const tscJs = path.join(path.dirname(require.resolve('typescript/package.json')), 'bin', 'tsc');
  execFileSync(process.execPath, [tscJs, '--noEmit'], { stdio: 'inherit' });
  console.log(`TypeScript ${ts.version || '7.x'} full typecheck passed across ${files.length} TS/TSX files.`);
}
