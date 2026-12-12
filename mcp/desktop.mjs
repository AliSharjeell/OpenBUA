import { createRelay } from './relay.mjs';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { readFile,writeFile,cp,mkdir } from 'node:fs/promises';
import { dirname,join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root=dirname(fileURLToPath(import.meta.url));
const [scope,...args]=process.argv.slice(2);
if(!/^buabot-[a-z0-9-]+$/.test(scope)) throw Error('Invalid desktop name');
const dir=join(root,'sessions',scope);
const file=join(dir,'desktop.json');
if(args[0]==='call'){
  const {port,token}=JSON.parse(await readFile(file,'utf8'));
  const response=await fetch('http://127.0.0.1:'+port+'/command',{method:'POST',
    headers:{Authorization:'Bearer '+token},body:Buffer.from(args[1],'base64url'),redirect:'error'});
  if(!response.ok) throw Error('Desktop connection failed');
  console.log(await response.text());
} else {
  const token=randomBytes(32).toString('hex');
  const relay=createRelay({token});
  const port=await relay.listen();
  await mkdir(dir,{recursive:true,mode:0o700});
  await cp(join(root,'dist'),dir,{recursive:true});
  const manifest=JSON.parse(await readFile(join(dir,'manifest.json'),'utf8'));
  manifest.name+=' (BUABots)';
  await writeFile(join(dir,'manifest.json'),JSON.stringify(manifest));
  await writeFile(file,JSON.stringify({port,token,scope}),{mode:0o600});
  const child=spawn(join(root,'chrome-linux64/chrome'),['--load-extension='+dir,...args],{stdio:'inherit'});
  for(const signal of ['SIGTERM','SIGINT']) process.on(signal,()=>child.kill(signal));
  child.on('exit',async code=>{await relay.close();process.exitCode=code??1;});
}
