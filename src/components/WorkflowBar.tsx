import { useEffect, useState } from 'react';
import { describeWorkflow, workflow, type Workflow } from '../services/workflows';
import { getBrowserWindowId } from '../agent/window-context';

export function WorkflowBar({insert}:{insert:(text:string)=>void}) {
  const [data,setData]=useState<{current?:Workflow;saved?:Workflow}>({});
  const [goal,setGoal]=useState(''), [reason,setReason]=useState(''), [excerpts,setExcerpts]=useState(false);
  const [error,setError]=useState('');
  async function run(action:string) {
    try {
      const id=getBrowserWindowId() ?? (await chrome.windows.getCurrent()).id!;
      setData(await workflow(id,action,{goal,reason,excerpts}));
      setError('');
    } catch(e) {setError(String(e));}
  }
  useEffect(()=>{ if(typeof chrome!=='undefined' && chrome.runtime?.id) void run('read'); },[]);
  const flow=data.current||data.saved;
  return <details className="pointer-events-auto text-xs text-zinc-300">
    <summary className="cursor-pointer px-2 py-1" onClick={()=>void run('read')}>{data.current?'● Recording this window':'Record a workflow'}</summary>
    <div className="my-2 max-h-64 overflow-auto rounded-xl border border-zinc-700 bg-zinc-900 p-3 space-y-2 [&_button]:rounded-lg [&_button]:bg-zinc-700 [&_button]:px-2 [&_button]:py-1.5 [&_input]:bg-zinc-800">
    {data.current ? <>
      <input className="w-full rounded p-2" placeholder="Why did you wait? e.g. verification" value={reason} onChange={e=>setReason(e.target.value)}/>
      <div className="flex gap-2 flex-wrap"><button onClick={()=>run('mark')}>Mark wait</button><button onClick={()=>run('frame')}>Save visible frame</button>
      <button onClick={()=>run('stop')}>Stop & save</button><button onClick={()=>run('cancel')}>Discard</button></div>
    </> : <>
      <p>Records actions and labels across this window. Saving replaces the previous example. Avoid private pages.</p>
      <input className="w-full rounded p-2" placeholder="Optional goal or repeat rule" value={goal} onChange={e=>setGoal(e.target.value)}/>
      <label className="block"><input type="checkbox" checked={excerpts} onChange={e=>setExcerpts(e.target.checked)}/> Include short copy and paste excerpts</label>
      <button onClick={()=>run('start')}>Start recording</button>
      {data.saved && <div className="flex gap-2"><button onClick={()=>insert(describeWorkflow(data.saved!))}>Add example to chat</button><button onClick={()=>run('delete')}>Delete</button></div>}
    </>}
    {error && <p role="alert">{error}</p>}
    {flow && <details><summary onClick={()=>run('read')}>Review actions and timing</summary><pre className="whitespace-pre-wrap break-words">{describeWorkflow(flow)}</pre>{flow.steps.map((s,i)=>s.image&&<img key={i} src={s.image} alt="Recorded frame"/>)}</details>}
    </div>
  </details>;
}
