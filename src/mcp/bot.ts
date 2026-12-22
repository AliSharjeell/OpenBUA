import { bindBrowserWindow } from '../agent/window-context';
import { McpRuntime } from './runtime';
import { toolCatalog } from './catalog';
import { redact } from './trace';
import { describeWorkflow, workflow } from '../services/workflows';
const tab=await chrome.tabs.getCurrent();
if(!tab?.id) throw new Error('Open inside Chrome');
const id=tab.windowId, key='bridge:'+id;
bindBrowserWindow(id);
// A managed headless profile owns this extension page. Its host drives it over
// the browser's private automation pipe, without a personal-browser pairing.
const embedded = location.hash === '#embedded';
const config=embedded ? {port:0,token:'',scope:'embedded'} :
  (await chrome.storage.session.get(key))[key] as {port:number;token:string;scope:string}|undefined;
if(config && !embedded) await chrome.storage.session.set({[key]:{...config,tabId:tab.id}});
const state=document.getElementById('state')!, output=document.getElementById('output')!;
const runtime=new McpRuntime(), client=crypto.randomUUID();
const allowed=new Set(['inspect_page_controls','get_active_tab_form','fill_form_fields','click_element','run_steps','scroll_page','scroll_down','scroll_up','list_browser_tabs','switch_browser_tab','navigate_browser_tab','get_page_content','read_youtube_videos','press_key_combination','open_new_tab','close_tab','click_at_position','type_text']);
let connected=true;
async function request(path:string,body?:unknown){
  if(!config || !Number.isInteger(config.port)) throw new Error('Pair this window from Settings');
  const res=await fetch('http://127.0.0.1:'+config.port+path,{method:body?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(15000),
    headers:{Authorization:'Bearer '+config.token,'Content-Type':'application/json','X-OpenBUA-Client':client},
    body:body?JSON.stringify(body):undefined});
  if(!res.ok) throw new Error('Connection rejected ('+res.status+')');
  return res.json();
}
async function execute(op:string,args:{name?:string;params?:Record<string,unknown>;observe?:boolean}){
  if(!config || (await chrome.tabs.get(tab!.id!)).windowId!==id) throw new Error('Window changed');
  const params=args.params??{};
  if(op==='catalog') return toolCatalog().filter(t=>allowed.has(t.name)).map(t=>({name:t.name,inputSchema:t.inputSchema}));
  if(op==='workflow'){
    const action=String(args.name||'read');
    const {current,saved}=await workflow(id,action,{...params,scope:config.scope});
    const frames = params.includeFrames === true && !current
      ? saved?.steps.flatMap(step => step.image ? [{ at: step.at, image: step.image }] : [])
      : undefined;
    return {recording:!!current,count:current?.steps.length,example:saved?describeWorkflow(saved):undefined,frames};
  }
  const [active]=await chrome.tabs.query({windowId:id,active:true});
  if(op==='preview'){
    if(!active?.id || !/^https?:/.test(active.url||'')) return {frame:null};
    const height=params.height;
    const compact=height===480 || height===720;
    let frame=await chrome.tabs.captureVisibleTab(id,{format:'jpeg',quality:compact?82:38});
    if(compact){
      const image=new Image();
      image.src=frame;
      await image.decode();
      const canvas=document.createElement('canvas');
      const scale=Math.min(1,height/image.naturalHeight,1280/image.naturalWidth);
      canvas.width=Math.max(1,Math.floor(image.naturalWidth*scale));
      canvas.height=Math.max(1,Math.floor(image.naturalHeight*scale));
      canvas.getContext('2d')!.drawImage(image,0,0,canvas.width,canvas.height);
      frame=canvas.toDataURL('image/jpeg',0.72);
    }
    const [after]=await chrome.tabs.query({windowId:id,active:true});
    return {frame:after?.id===active.id && after.url===active.url?frame:null};
  }
  if(op!=='tool'||!args.name||!allowed.has(args.name)) throw new Error('Unsupported bot operation');
  if(args.name==='navigate_browser_tab' && !/^https?:\/\//i.test(String(params.url))) throw new Error('Use an HTTP or HTTPS URL');
  if(args.name==='open_new_tab' && !/^https?:\/\//i.test(String(params.url||'')) && !/^af_[a-zA-Z0-9_-]+$/.test(String(params.refId||''))) throw new Error('Use an HTTP/HTTPS URL or a link refId');
  if(params.tabId!==undefined){
    const target=await chrome.tabs.get(Number(params.tabId));
    if(target.windowId!==id || target.id===tab?.id || target.url?.startsWith('chrome-extension:')) throw new Error('Outside this bot window');
  }
  if(active?.url?.startsWith('chrome-extension:') && !['open_new_tab','list_browser_tabs','switch_browser_tab'].includes(args.name)) throw new Error('Activate a web tab first');
  const result=await runtime.command('tool',args);
  const content=redact(result.content??result);
  // Keep the action result even when the next document is still loading.
  if(args.observe===true && Array.isArray(content) &&
    ['click_element','fill_form_fields','run_steps','scroll_page','navigate_browser_tab','open_new_tab','switch_browser_tab','close_tab'].includes(args.name)){
    try {
      const state=await runtime.command('tool',{name:'inspect_page_controls',params:{compact:true,limit:20}});
      if(Array.isArray(state.content))return [...content,...redact(state.content)];
    } catch { /* Older clients can request a separate read. */ }
  }
  return content;
}
async function stop(){
  connected=false;
  await chrome.storage.session.remove(key);
  await workflow(id,'cancel',{scope:config?.scope}).catch(()=>{});
  state.textContent='Disconnected';
}
document.getElementById('stop')!.onclick=()=>void stop();
if(!config) {state.textContent='Pair a new window in OpenBUA Settings > MCP.';connected=false;}
if(embedded){
  Object.defineProperty(globalThis,'openBuaCommand',{value:execute});
  state.textContent='Connected to BUABot';
}
let failures=0;
while(connected && !embedded){
  try{
    const {commands}=await request('/extension/poll');
    if(!connected) break;
    failures=0;
    state.textContent='Connected to '+config!.scope+' · using the bot’s selected model';
    for(const command of commands){
      if(!connected) break;
      let response;
      try {response={id:command.id,value:await execute(command.op,command.args||{})};}
      catch(e){response={id:command.id,error:String(e)}}
      if(command.op!=='preview') output.textContent=(command.args?.name||command.op)+'\n'+JSON.stringify(response,(field,value)=>field==='frames'?undefined:value,2).slice(0,5000);
      await request('/extension/result',response);
    }
  } catch(e){
    state.textContent=String(e);
    if(++failures>=4){await stop();break;}
    await new Promise(r=>setTimeout(r,300));
  }
}
