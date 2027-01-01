import fs from 'node:fs/promises';
import {createServer} from 'node:http';
import path from 'node:path';
const samples=JSON.parse(await fs.readFile(new URL('./guard-samples.json',import.meta.url))).outputs;
export async function fixture(home,slug='nyoya-gpt-6.3-astra') {
  await fs.mkdir(home,{recursive:true});
  const requests=[];
  const server=createServer(async(req,res)=>{
    let text='';for await(const c of req)text+=c;
    if(!req.url.endsWith('/responses')){res.writeHead(404);res.end();return;}
    const b=JSON.parse(text);
    const input=b.input.filter(x=>x.role==='user').at(-1)?.content?.at(-1)?.text??'';
    requests.push({model:b.model,prompt:input,tools:b.tools?.length??0});
    const n=+input.match(/\b(29[2-9]|3[0-2]\d|33[0-2])\b/)?.[1]||310;
    const numbers=samples[(requests.length-1)%6].text.match(/\d+/g);
    const output=numbers.concat(numbers).slice(0,n).join(', ');
    const id='r_'+requests.length;
    const item={type:'message',role:'assistant',id:'msg_'+id,content:[{type:'output_text',text:output}],status:'completed'};
    const response={id,object:'response',status:'completed',model:b.model,output:[item],
      usage:{input_tokens:60,output_tokens:950,total_tokens:1010}};
    res.writeHead(200,{'content-type':'text/event-stream'});
    for(const event of [
      {type:'response.created',response:{id,status:'in_progress',output:[]}},
      {type:'response.output_item.added',output_index:0,item:{...item,status:'in_progress',content:[]}},
      {type:'response.output_text.delta',output_index:0,content_index:0,item_id:item.id,delta:output},
      {type:'response.output_item.done',output_index:0,item},
      {type:'response.completed',response}
    ])res.write('event: '+event.type+'\ndata: '+JSON.stringify(event)+'\n\n');
    res.end();
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const url='http://127.0.0.1:'+server.address().port+'/v1';
  const config=['model_provider = "lab"','model = "'+slug+'"','model_catalog_json = '+JSON.stringify(path.resolve(home,'models.json')),
    '[model_providers.lab]','name = "Local Test"','base_url = "'+url+'"','wire_api = "responses"','requires_openai_auth = false',
    'request_max_retries = 0','stream_max_retries = 0','supports_websockets = false'].join('\n');
  const models=['gpt-6.3-astra','nyoya-gpt-6.3-astra','claude-sonnet-5','nyoya-gpt-5.5','nyoya-gpt-5.4-mini','relay-v1','hidden'].map((id,i)=>({
    slug:id,display_name:['GPT-6.3 Astra','诺亚 · GPT-6.3 Astra','Claude Sonnet 5','诺亚 · GPT-5.5','诺亚 · GPT-5.4 Mini','自定义线路','隐藏模型'][i],
    description:'OpenAI-compatible model',default_reasoning_level:null,supported_reasoning_levels:[],shell_type:'shell_command',
    visibility:id==='hidden'?'hide':'list',supported_in_api:true,priority:i+1,base_instructions:'Answer directly.',
    supports_reasoning_summaries:false,support_verbosity:false,truncation_policy:{mode:'tokens',limit:10000},supports_parallel_tool_calls:false,
    context_window:128000,max_context_window:128000,experimental_supported_tools:[],input_modalities:['text']}));
  await fs.writeFile(path.join(home,'config.toml'),config);
  await fs.writeFile(path.join(home,'models.json'),JSON.stringify({models}));
  return {requests,close:()=>{server.closeAllConnections();server.close();}};
}
