import { recordingKey, savedKey, type Workflow, type Step } from '../services/workflows';
import { captureScheduled } from '../agent/screenshot-capture';

export function installRecording() {
  let queue: Promise<unknown> = Promise.resolve();
  function serialize<T>(task:()=>Promise<T>) {
    const result = queue.then(task);
    queue = result.catch(()=>{});
    return result;
  }
  const current = async (id:number) => (await chrome.storage.session.get(recordingKey(id)))[recordingKey(id)] as (Workflow & {scope:string})|undefined;
  const signal = (flow?:Workflow) => ({type:'OPENBUA_RECORDING',active:!!flow,excerpts:!!flow?.excerpts});
  async function broadcast(id:number, flow?:Workflow) {

    for (const tab of await chrome.tabs.query({windowId:id})) {
      if (tab.id) await chrome.action.setBadgeText({tabId:tab.id,text:flow?'REC':''}).catch(()=>{});
      if (tab.id) void chrome.tabs.sendMessage(tab.id,signal(flow)).catch(()=>{});
    }
  }
  async function append(id:number, step:Step) {
    const flow=await current(id);
    if (!flow) return;
    if(flow.steps.length>=120) throw new Error('Recording full. Save or discard the 120 steps.');
    flow.steps.push(step);
    await chrome.storage.session.set({[recordingKey(id)]:flow});
  }
  chrome.tabs.onRemoved.addListener((tabId,{windowId,isWindowClosing})=>{
    if(isWindowClosing) return;
    void serialize(async()=>{
      const key='bridge:'+windowId;
      const config=(await chrome.storage.session.get(key))[key];
      if(config?.tabId!==tabId) return;
      await chrome.storage.session.remove(key);
      const flow=await current(windowId);
      if(flow?.scope===config.scope){
        await chrome.storage.session.remove(recordingKey(windowId));
        await broadcast(windowId);
      }
    }).catch(()=>{});
  });
  chrome.windows.onRemoved.addListener(id=>{ void serialize(()=>chrome.storage.session.remove(recordingKey(id))); });
  chrome.tabs.onActivated.addListener(({tabId,windowId})=>{
    void serialize(async()=>{
      if(!await current(windowId)) return;
      const tab=await chrome.tabs.get(tabId);
      if(tab.url?.startsWith('http')) await append(windowId,{action:'switch tab',tab:tabId,at:Date.now(),site:new URL(tab.url).origin});
    }).catch(()=>{});
  });
  chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
    if(!['OPENBUA_RECORD','OPENBUA_STEP','OPENBUA_RECORDING_STATE'].includes(msg?.type)) return;
    void serialize(async()=>{
      const tab=sender.tab;
      if(msg.type!=='OPENBUA_RECORD'){
        if(!tab?.id || !tab.url?.startsWith('http')) return {};
        if(msg.type==='OPENBUA_RECORDING_STATE'){
          const flow=await current(tab.windowId);
          if(flow) await chrome.action.setBadgeText({tabId:tab.id,text:'REC'});
          return signal(flow);
        }
        if(tab.active) await append(tab.windowId,{...msg.step,site:new URL(tab.url).origin,tab:tab.id});
        return {};
      }
      if(!sender.url?.startsWith(chrome.runtime.getURL(''))) throw new Error('Open the extension first');
      const id=msg.windowId, key=recordingKey(id), scope=msg.params.scope||'local', saved=savedKey(scope);
      let flow=await current(id);
      if(flow && flow.scope!==scope) throw new Error('Another recorder owns this window');
      if(msg.action==='start'){
        if(flow) throw new Error('Already recording');
        flow={scope,id:crypto.randomUUID(),started:Date.now(),steps:[],goal:String(msg.params.goal||'').slice(0,600),excerpts:!!msg.params.excerpts};
        await chrome.storage.session.set({[key]:flow});
        await broadcast(id,flow);
      }
      if(msg.action==='mark' && flow){
        const tab=(await chrome.tabs.query({windowId:id,active:true}))[0];
        await append(id,{action:'wait',at:Date.now(),waitFor:String(msg.params.reason||'').slice(0,200),tab:tab?.id});
      }
      if(msg.action==='frame' && flow){
        const tab=(await chrome.tabs.query({windowId:id,active:true}))[0];
        if(!tab?.id || !tab.url?.startsWith('http') || flow.steps.filter(s=>s.image).length>=5) throw new Error('Use a web page. Limit five frames.');
        const image=await captureScheduled(id,{format:'jpeg',quality:35},tab.id);
        await append(id,{action:'frame',at:Date.now(),image,tab:tab.id,site:new URL(tab.url).origin});
      }
      if((msg.action==='stop'||msg.action==='cancel')&&flow){
        if(msg.action==='stop') await chrome.storage.local.set({[saved]:flow});
        await chrome.storage.session.remove(key);
        await broadcast(id);
      }
      if(msg.action==='delete') await chrome.storage.local.remove(saved);
      return {current:await current(id),saved:(await chrome.storage.local.get(saved))[saved]};
    }).then(reply,error=>reply({error:String(error.message)}));
    return true;
  });
}
