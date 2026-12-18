import fs from 'node:fs';
import path from 'node:path';
const root='assets-b64';
function walk(dir){for(const e of fs.readdirSync(dir,{withFileTypes:true})){const p=path.join(dir,e.name);if(e.isDirectory())walk(p);else restore(p);}}
const parts=new Map();
function restore(file){
  if(file.endsWith('.b64')){
    const rel=path.relative(root,file).slice(0,-4);const dest=path.join('assets',rel);
    fs.mkdirSync(path.dirname(dest),{recursive:true});
    fs.writeFileSync(dest,Buffer.from(fs.readFileSync(file,'utf8'),'base64'));
  }else if(/\.b64\.part\d+$/.test(file)){
    const base=file.replace(/\.part\d+$/,'');
    if(!parts.has(base))parts.set(base,[]);
    parts.get(base).push(file);
  }
}
if(fs.existsSync(root)){
  walk(root);
  for(const [base,files] of parts){
    files.sort();
    const rel=path.relative(root,base).slice(0,-4);const dest=path.join('assets',rel);
    fs.mkdirSync(path.dirname(dest),{recursive:true});
    fs.writeFileSync(dest,Buffer.from(files.map(f=>fs.readFileSync(f,'utf8')).join(''),'base64'));
  }
}
console.log('binary assets restored');
