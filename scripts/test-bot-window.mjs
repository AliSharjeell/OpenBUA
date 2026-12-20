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
 page.setDefaultTimeout(20000);
 await page.goto('chrome-extension://'+bg.url().split('/')[2]+'/sidepanel.html');
 await page.setViewportSize({width:420,height:840});
 await page.getByText('Record a workflow',{exact:true}).click();
 await page.getByText('Start recording',{exact:true}).click();
 await page.getByText('Discard',{exact:true}).click();
 await page.getByText('Start recording',{exact:true}).waitFor();
 await page.getByTitle('Open Menu').click();
 await page.getByText('Settings',{exact:true}).first().click();
 await page.getByRole('button',{name:'BYOK',exact:true}).click();
 await page.getByText('Bring your own subscription',{exact:true}).click();
 assert.equal(await page.locator('select[aria-label="Subscription provider"] option').count(),5);
 await page.getByRole('button',{name:'MCP',exact:true}).click();
 await page.getByPlaceholder('WhatsApp agent API key').waitFor();
 const pair=process.env.OPENBUA_TEST_CODE||port+':'+token+':bot-test';
 const [p,t,scope]=pair.split(':');
 const bridge=ctx.waitForEvent('page',{predicate:page=>page.url().includes('bot.html'),timeout:12000});
 await page.getByPlaceholder('Bot pairing code').fill(pair);
 await page.getByRole('button',{name:'Open bot window'}).click();
 const tab=await bridge;
 async function call(op,name,params={},observe=false){
  const res=await fetch('http://127.0.0.1:'+p+'/command',{method:'POST',headers:{Authorization:'Bearer '+t},body:JSON.stringify({op,args:{name,params,observe}})});
  return res.json();
 }
 await tab.getByText('Connected to '+scope,{exact:false}).waitFor({timeout:16000});
 const win=await tab.evaluate(async()=> (await chrome.windows.getCurrent()).id);
 await bg.evaluate(async ({win,url})=>{
   const [target]=await chrome.tabs.query({windowId:win,active:true});
   await chrome.tabs.update(target.id,{url});
 },{win,url});
 const fixturePage=await (async()=>{
   const blank=ctx.pages().find(p=>p.url()==='about:blank' && p!==ctx.pages()[0]);
   if(blank)await blank.waitForURL(url+'/');
   return ctx.pages().filter(p=>p.url().startsWith(url)).at(-1);
 })();
 await fixturePage.getByRole('button').waitFor();
 const run=JSON.stringify(await call('tool','list_browser_tabs'));
 assert.match(run,/Open tabs \(1 total\)/);
 assert.match((await call('tool','switch_browser_tab',{tabId:other})).error,/Outside/);
 assert.match((await call('preview')).value.frame,/^data:image\/jpeg/);
 assert.equal((await call('workflow','start')).value.recording,true);
 await fixturePage.getByRole('button').click();
 await call('workflow','mark',{reason:'Wait until the next draft'});
 assert.equal((await call('workflow','frame')).value.recording,true);
 const saved=(await call('workflow','stop')).value.example;
 assert.match(saved,/Wait until the next draft/);
 assert.doesNotMatch(saved,/base64/);
 assert.equal((await call('workflow','read')).value.frames,undefined);
 const review=await call('workflow','read',{includeFrames:true});
 assert.match(review.value.frames[0].image,/^data:image\/jpeg/);
 assert.match(saved,/Save draft/);
 assert.doesNotMatch(saved,/private-demo/);
 await fixturePage.evaluate(()=>{
   document.body.innerHTML='<nav><button>More</button></nav><main style="margin:80px"><button>More</button></main>'+'<button>Other</button>'.repeat(120)+'<div style="height:2000px"></div>';
   document.querySelector('main button').onclick=()=>{
     const pointer=document.querySelector('.openbua-pointer-wrap');
     const rect=document.querySelector('main button').getBoundingClientRect();
     const pos=new DOMMatrix(getComputedStyle(pointer).transform);
     window.hit=[Math.round(rect.x+rect.width/2)-pos.m41, Math.round(rect.y+rect.height/2)-pos.m42];
     document.body.insertAdjacentHTML('beforeend','<div role="menu" style="position:fixed;top:30px"><button role="menuitem" aria-label="Invite profile owner to connect">Connect</button></div>');
   };
 });
 const inspect=async()=>{
   const response=await call('tool','inspect_page_controls',{compact:true,limit:4});
   return JSON.parse(response.value.find(part=>part.text?.startsWith('{')).text);
 };
 const before=await inspect();
 assert.equal(before.controls[0].region,'main');
 const start=performance.now();
 const click=await call('tool','click_element',{refId:before.controls[0].refId},true);
 assert.ok(Array.isArray(click.value),click.error);
 const menu=JSON.parse(click.value.find(part=>part.text?.startsWith('{')).text);
 assert.equal(menu.controls[0].label,'Invite profile owner to connect');
 assert.deepEqual(await fixturePage.evaluate(()=>window.hit),[0,0]);
 assert.equal(await fixturePage.locator('[role=menu]').count(),1);
 console.log('PASS single targeted click and compact menu read in',Math.round(performance.now()-start),'ms');
 await call('tool','scroll_page',{direction:'down',amount:400});
 assert.ok(await fixturePage.evaluate(()=>scrollY>300));
 const small=await call('preview','',{height:480});
 const dimensions=await tab.evaluate(async src=>{
   const img=new Image();img.src=src;await img.decode();return [img.naturalWidth,img.naturalHeight];
 },small.value.frame);
 assert.ok(dimensions[0]>0 && dimensions[1]>0 && dimensions[1]<=480 && dimensions[0]<=1280);
 console.log('PASS compact preview',dimensions);
 await fixturePage.evaluate(()=>{
   document.body.innerHTML='<form role="dialog"><textarea aria-label="Note"></textarea><button>Send</button></form>';
   document.querySelector('form').onsubmit=event=>{event.preventDefault();window.sent=true;};
 });
 const note=(await inspect()).controls.find(row=>row.label==='Note');
 assert.ok(note?.refId);
 const value='Hello "Alex" — how are you?\nLine two & $5';
 const filled=await call('tool','fill_form_fields',{assignments:[{refId:note.refId,value,pressEnter:false}],pressEnter:false},true);
 assert.ok(Array.isArray(filled.value),filled.error);
 assert.match(filled.value[0].text,/Filled 1 of 1/);
 assert.equal(await fixturePage.locator('textarea').inputValue(),value);
 assert.equal(await fixturePage.evaluate(()=>!!window.sent),false);
 assert.ok(JSON.parse(filled.value.find(part=>part.text?.startsWith('{')).text).controls.some(row=>row.label==='Send'));
 console.log('PASS multiline exact-ref fill and post-fill controls without submission');
 if(process.env.OPENBUA_TEST_CLI){
   const output=execFileSync(process.execPath,[process.env.OPENBUA_TEST_CLI,'list_browser_tabs'],{encoding:'utf8'});
   assert.match(output,/Open tabs \(1 total\)/);
 }
 console.log('PASS: paired browser, isolated tabs, live frame, trusted click, workflow save',win);
}finally{await ctx.close();fixture.close();await relay.close();}
