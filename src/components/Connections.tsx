import { useState } from 'react';
import { listenWhatsApp } from '../services/whatsapp';
import { loadSettings } from '../services/storage';
import { FormAgentHarness } from '../agent/form-agent';
import { getBrowserWindowId } from '../agent/window-context';
import { describeWorkflow, workflow } from '../services/workflows';

let connection:AbortController|undefined, state='Disconnected', challenge='';
const changes = new EventTarget();
function update(text:string) { state=text; changes.dispatchEvent(new Event('change')); }
function disconnect() {
  connection?.abort(); connection=undefined;
  challenge=''; update('Disconnected');
}
async function connect(key:string) {
  const windowId=getBrowserWindowId();
  if(windowId===undefined) throw new Error('Open a browser window first');
  const controller=new AbortController();
  const signal=controller.signal;
  connection=controller;
  challenge=crypto.randomUUID().slice(0,8);
  update('Connecting');
  try {
    await navigator.locks.request('openbua-whatsapp',{ifAvailable:true},async lock=>{
      if(!lock) throw new Error('Already connected in another panel');
      await listenWhatsApp({key,code:challenge,signal,status:s=>{if(!signal.aborted) update(s)},answer:async question=>{
        const settings=await loadSettings();
        const saved=(await workflow(windowId,'read')).saved;
        let output='',failed=false;
        const harness=new FormAgentHarness({...settings,autoConfirmSubmit:false},[],{
          onTurnComplete:text=>{output=text},onError:()=>{failed=true},
        },[],crypto.randomUUID());
        const stop=()=>harness.abort();
        signal.throwIfAborted();
        signal.addEventListener('abort',stop,{once:true});
        try {
          await harness.prompt(question+(saved?'\nUse only if relevant. '+describeWorkflow(saved):''));
          await harness.waitForIdle();
          if(failed) throw new Error('Agent failed');
          return output;
        } finally {signal.removeEventListener('abort',stop);}
      }});
    });
  } catch(e) {
    if(!signal.aborted){disconnect();update(String(e));}
  }
}
import { useSyncExternalStore } from 'react';
export function Connections(){
  const status=useSyncExternalStore(cb=>{changes.addEventListener('change',cb);return ()=>changes.removeEventListener('change',cb)},()=>state);
  const [key,setKey]=useState(''),[pair,setPair]=useState(''),[error,setError]=useState('');
  async function pairBot(){
    const match=/^(\d{4,5}):([a-f0-9]{64}):([\w-]+)$/.exec(pair.trim());
    if(!match){setError('Paste the code from your bot.');return;}
    const win=await chrome.windows.create({url:'about:blank',type:'normal'});
    if(!win.id) throw new Error('Window unavailable');
    await chrome.storage.session.set({['bridge:'+win.id]:{port:Number(match[1]),token:match[2],scope:match[3]}});
    await chrome.tabs.create({windowId:win.id,active:false,pinned:true,url:chrome.runtime.getURL('bot.html')});
    setPair('');setError('');
  }
  return <div className="rounded-xl bg-zinc-900 p-3 text-xs space-y-3 text-zinc-300 [&_input]:bg-zinc-800 [&_input]:p-2 [&_input]:rounded-lg [&_input]:w-full [&_button]:rounded-lg [&_button]:bg-blue-600 [&_button]:px-3 [&_button]:py-2">
    <strong>BUABots · Personal browser</strong>
    <p>Allow a bot to use signed-in sites and preview a new window. Close the pinned OpenBUA tab to disconnect. Keep personal tabs outside this window.</p>
    <input type="password" autoComplete="off" placeholder="Bot pairing code" value={pair} onChange={e=>setPair(e.target.value)}/>
    <button onClick={()=>pairBot().catch(e=>setError(String(e)))}>Open bot window</button>
    {error&&<p>{error}</p>}
    <hr className="border-zinc-700"/>
    <strong>WhatsApp agent · {status}</strong>
    <p>One agent for OpenBUA. Keep this panel open. Paired messages can operate this window and use your saved demonstration. Replies go to WhatsApp.</p>
    {connection?<>{challenge&&status!=='Connected'&&status!=='Working'&&<p>Send <b>{challenge}</b> in your agent chat.</p>}<button onClick={disconnect}>Disconnect</button></>:<>
      <input type="password" autoComplete="off" placeholder="WhatsApp agent API key" value={key} onChange={e=>setKey(e.target.value)}/>
      <button disabled={!key.trim()} onClick={()=>{void connect(key.trim()).catch(e=>update(String(e)));setKey('')}}>Connect WhatsApp</button></>}
  </div>
}
