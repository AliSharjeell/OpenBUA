import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {createRelay} from '../mcp/relay.mjs';
const {chromium}=await import(process.env.OPENBUA_PLAYWRIGHT_MODULE||'playwright');
const token=randomBytes(32).toString('hex');
const relay=createRelay({token});
const port=await relay.listen();
const fixture=http.createServer((_,res)=>{
 res.setHeader('content-type','text/html');
 res.end('<h1>Demo</h1><button>Save draft</button><input type="password" value="private-demo">');
});
await new Promise(r=>fixture.listen(0,'127.0.0.1',r));
const url='http://127.0.0.1:'+fixture.address().port;
const ext=path.resolve('dist');
const ctx=await chromium.launchPersistentContext('',{headless:true,
 executablePath:process.env.OPENBUA_EXTENSION_CHROME_PATH,
 ignoreDefaultArgs:['--disable-extensions'],args:['--load-extension='+ext,'--disable-extensions-except='+ext]});
try {
 const bg=ctx.serviceWorkers()[0]||await ctx.waitForEvent('serviceworker');
 const other=await bg.evaluate(async url=>(await chrome.windows.create({url})).tabs[0].id,url);
 const page=await ctx.newPage();
 await page.goto('chrome-extension://'+bg.url().split('/')[2]+'/sidepanel.html');
 const pair=process.env.OPENBUA_TEST_CODE||port+':'+token+':bot-test';
 const [p,t,scope]=pair.split(':');
 const bridge=ctx.waitForEvent('page',{predicate:page=>page.url().includes('bot.html'),timeout:12000});
 const win=await bg.evaluate(async ({url,config})=>{
   const win=await chrome.windows.create({url});
   await chrome.storage.session.set({['bridge:'+win.id]:config});
   await chrome.tabs.create({windowId:win.id,url:chrome.runtime.getURL('bot.html'),active:false,pinned:true});
   return win.id;
 },{url,config:{port:Number(p),token:t,scope}});
 const tab=await bridge;
 async function call(op,name,params={}){
  const res=await fetch('http://127.0.0.1:'+p+'/command',{method:'POST',headers:{Authorization:'Bearer '+t},body:JSON.stringify({op,args:{name,params}})});
  return res.json();
 }
 await tab.getByText('Connected to '+scope,{exact:false}).waitFor({timeout:16000});
 const run=JSON.stringify(await call('tool','list_browser_tabs'));
 assert.match(run,/Open tabs \(1 total\)/);
 assert.match((await call('tool','switch_browser_tab',{tabId:other})).error,/Outside/);
 assert.match((await call('preview')).value.frame,/^data:image\/jpeg/);
 assert.equal((await call('workflow','start')).value.recording,true);
 const target=(await Promise.all(ctx.pages().filter(q=>q.url().startsWith(url)).map(async q=>[q,await q.evaluate(()=>document.title)]))).at(-1)[0];
 await target.getByRole('button').click();
 const saved=(await call('workflow','stop')).value.example;
 assert.match(saved,/Save draft/);
 assert.doesNotMatch(saved,/private-demo/);
 if(process.env.OPENBUA_TEST_CLI){
   const output=execFileSync(process.execPath,[process.env.OPENBUA_TEST_CLI,'list_browser_tabs'],{encoding:'utf8'});
   assert.match(output,/Open tabs \(1 total\)/);
 }
 console.log('PASS: paired browser, isolated tabs, live frame, trusted click, workflow save',win);
}finally{await ctx.close();fixture.close();await relay.close();}
