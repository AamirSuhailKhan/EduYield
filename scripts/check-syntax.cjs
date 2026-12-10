const fs=require('fs'),path=require('path');
const ts=require(process.env.TYPESCRIPT_MODULE || 'typescript');
let count=0,errors=[];
function check(n){count++;const r=ts.transpileModule(fs.readFileSync(n,'utf8'),{fileName:n,reportDiagnostics:true,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX,isolatedModules:true}});for(const d of r.diagnostics||[])if(d.category===ts.DiagnosticCategory.Error)errors.push(n+': '+ts.flattenDiagnosticMessageText(d.messageText,' '));}
function walk(d){for(const f of fs.readdirSync(d,{withFileTypes:true})){const n=path.join(d,f.name);if(f.isDirectory())walk(n);else if(/\.tsx?$/.test(n))check(n);}}
walk('src');check('server.ts');check('vite.config.ts');console.log('TypeScript '+ts.version+' transpile-only inspection');console.log('Files checked:',count);console.log('Syntax diagnostics:',errors.length);console.log(errors.join('\n'));if(errors.length)process.exitCode=1;
