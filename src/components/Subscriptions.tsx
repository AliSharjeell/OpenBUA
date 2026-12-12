import {useState} from 'react';
const providers = {
  codex: ['ChatGPT','codex login --device-auth'], claude: ['Claude','claude auth login'],
  opencode:['OpenCode','opencode auth login'],cursor:['Cursor','cursor-agent login'],grok:['Grok','grok login'],
};
export function Subscriptions({apply}:{apply:(endpoint:string,key:string,model:string)=>void}){
 const [provider,setProvider]=useState<keyof typeof providers>('codex');
 const [key,setKey]=useState(''),[models,setModels]=useState<string[]>([]),[model,setModel]=useState('');
 const [status,setStatus]=useState(''),[busy,setBusy]=useState(false);
 const base='http://127.0.0.1:32157/v1/'+provider;
 async function refresh(){
   setBusy(true);
   try{
    const res=await fetch(base+'/models',{headers:{Authorization:'Bearer '+key.trim()},redirect:'error',signal:AbortSignal.timeout(25000)});
    if(!res.ok)throw Error('Check the local key.');
    const {ids,source}=await res.json();
    setModels(ids);setModel(ids[0]);
    setStatus(source==='CLI'?'Available from your CLI':'Suggested models. Access depends on your plan.');
   }catch{setStatus('Start the local helper and check its key.');setModels([]);setModel('');}
   finally{setBusy(false)}
 }
 return <details className="rounded-xl border border-zinc-800 p-3 text-xs text-zinc-300">
 <summary className="cursor-pointer font-semibold text-white">Bring your own subscription</summary>
 <fieldset disabled={busy} className="mt-3 space-y-2 [&_input]:w-full [&_input]:rounded-lg [&_input]:bg-zinc-800 [&_input]:p-2 [&_button]:rounded-lg [&_button]:bg-blue-600 [&_button]:px-3 [&_button]:py-2">
 <select className="w-full rounded-lg bg-zinc-800 p-2" aria-label="Subscription provider" value={provider} onChange={e=>{setProvider(e.target.value as keyof typeof providers);setModels([]);setModel('');setStatus('')}}>
 {Object.entries(providers).map(([id,[label]])=><option key={id} value={id}>{label}</option>)}</select>
 <p>Sign in with <code>{providers[provider][1]}</code>. Run <code>npm run subscriptions</code> in OpenBUA. Keep the helper open.</p>
 <input type="password" autoComplete="off" placeholder="Local helper key" value={key} onChange={e=>{setKey(e.target.value);setModels([]);setModel('')}}/>
 <button disabled={!key.trim()} onClick={refresh}>{busy?'Checking…':'Refresh models'}</button>
 <p role="status">{status}</p>
 {models.length>0&&<>
 <input list="subscription-models" aria-label="Subscription model" value={model} onChange={e=>setModel(e.target.value)}/>
 <datalist id="subscription-models">{models.map(id=><option key={id} value={id}/>)}</datalist>
 <p>Text and DOM tools only. This fills the OpenAI-compatible fields below. Save settings and select BYOK to activate.</p>
 <button disabled={!model.trim()} onClick={()=>{apply(base+'/chat/completions',key.trim(),model.trim());setStatus('Ready to save.')}}>Use this subscription</button>
 </>}
 </fieldset></details>;
}
