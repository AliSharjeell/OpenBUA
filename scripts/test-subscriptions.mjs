import assert from 'node:assert/strict';
import {subscriptionServer,completion} from '../mcp/subscriptions/server.mjs';
const server=subscriptionServer('example',async (provider,model)=>{
  assert.equal(provider,'codex'); assert.equal(model,'gpt-6-luna');
  return JSON.stringify({tool:'inspect_page_controls',args:{limit:4}});
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
try{
 const url='http://127.0.0.1:'+server.address().port+'/v1/';
 const headers={authorization:'Bearer example'};
 const body=JSON.stringify({model:'gpt-6-luna',messages:[],tools:[{function:{name:'inspect_page_controls'}}]});
 const send=(endpoint,headers)=>fetch(url+endpoint,{method:'POST',headers,body});
 assert.equal((await send('codex/chat/completions',{})).status,401);
 assert.equal((await send('codex/chat/completions',{...headers,origin:'https://example.com'})).status,403);
 assert.equal((await send('gemini/models',headers)).status,404);
 const response=await send('codex/chat/completions',headers);
 assert.match(await response.text(),/inspect_page_controls/);
 assert.throws(()=>completion('{"tool":"other","args":{}}',[]));
 assert.equal(completion('{"text":"ready"}',[]).content,'ready');
 console.log('Subscription routing, origin checks, model selection and tool dispatch passed');
}finally{server.close()}
