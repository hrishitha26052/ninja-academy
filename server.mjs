import { createServer } from 'node:http';
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const characters = require('./characters.js');
const root = fileURLToPath(new URL('.', import.meta.url));

function loadEnvFile(){
  const file=join(root,'.env');
  if(!existsSync(file))return;
  for(const line of readFileSync(file,'utf8').split(/\r?\n/)){
    const match=line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if(match&&!process.env[match[1]])process.env[match[1]]=match[2].replace(/^['"]|['"]$/g,'');
  }
}
loadEnvFile();

const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.svg':'image/svg+xml'};
const rateWindows=new Map();
const portraitCache=new Map();
let jikanQueue=Promise.resolve();
let lastJikanRequest=0;
const port=Number(process.env.PORT||8000);
const host=process.env.HOST||'127.0.0.1';
const apiKey=()=>process.env.OPENAI_API_KEY?.trim();

function send(res,status,data,headers={}){
  const body=typeof data==='string'?data:JSON.stringify(data);
  res.writeHead(status,{'Content-Type':typeof data==='string'?'text/plain; charset=utf-8':'application/json; charset=utf-8','Cache-Control':'no-store',...headers});
  res.end(body);
}

async function readJson(req){
  const chunks=[];let size=0;
  for await(const chunk of req){size+=chunk.length;if(size>24_000)throw new Error('Request is too large.');chunks.push(chunk)}
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{throw new Error('Please send valid JSON.')}
}

function limited(ip){
  const now=Date.now(),entry=rateWindows.get(ip);
  if(!entry||now-entry.start>60_000){rateWindows.set(ip,{start:now,count:1});return false}
  entry.count+=1;return entry.count>20;
}

function extractText(payload){
  return (payload.output||[]).flatMap(item=>item.content||[]).filter(part=>part.type==='output_text').map(part=>part.text||'').join('\n').trim();
}

function normalizedName(value){return String(value||'').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,' ').trim().split(/\s+/).filter(Boolean).sort().join(' ')}
function matchPortrait(items,character){
  const target=normalizedName(character.name),targetTokens=new Set(target.split(' '));
  let best=null,bestScore=0;
  for(const item of items){
    const imageUrl=item.images?.webp?.image_url||item.images?.jpg?.image_url;
    if(!imageUrl)continue;
    const names=[item.name,...(item.nicknames||[])].map(normalizedName);
    let score=names.some(name=>name===target)?1:0;
    if(!score){for(const name of names){const tokens=new Set(name.split(' '));const overlap=[...targetTokens].filter(token=>tokens.has(token)).length/Math.max(targetTokens.size,1);score=Math.max(score,overlap)}}
    if(score>bestScore){best=item;bestScore=score}
  }
  if(!best||bestScore<0.5)return null;
  return {imageUrl:best.images?.webp?.image_url||best.images?.jpg?.image_url,sourceUrl:best.url||'https://myanimelist.net/'};
}
async function searchJikan(url){
  const next=jikanQueue.then(async()=>{
    const delay=Math.max(0,450-(Date.now()-lastJikanRequest));
    if(delay)await new Promise(resolve=>setTimeout(resolve,delay));
    lastJikanRequest=Date.now();
    const response=await fetch(url,{signal:AbortSignal.timeout(12_000),headers:{'User-Agent':'NinjaAcademyLocal/1.0'}});
    if(!response.ok)throw new Error(`Jikan returned ${response.status}`);
    return response.json();
  });
  jikanQueue=next.then(()=>undefined,()=>undefined);
  return next;
}
async function portrait(req,res,characterId){
  const character=characters.find(item=>item.id===characterId);
  if(!character)return send(res,404,{error:'Character not found.'});
  const cached=portraitCache.get(characterId);
  if(cached&&cached.expires>Date.now())return send(res,cached.data?200:404,cached.data||{error:'No matching portrait was found.'});
  try{
    const url=new URL('https://api.jikan.moe/v4/characters');
    url.searchParams.set('q',character.name);url.searchParams.set('limit','8');
    const payload=await searchJikan(url);
    const found=matchPortrait(payload.data||[],character);
    portraitCache.set(characterId,{data:found,expires:Date.now()+(found?12*60*60:15*60)*1000});
    return found?send(res,200,found):send(res,404,{error:'No matching portrait was found.'});
  }catch(error){
    console.error('Portrait lookup failed:',error.name||'Error');
    return send(res,503,{error:'Portrait search is temporarily unavailable.'});
  }
}

async function tutor(req,res){
  const ip=req.socket.remoteAddress||'local';
  if(limited(ip))return send(res,429,{error:'That’s a lot of questions at once. Take a short pause and try again.'});
  if(!apiKey())return send(res,503,{error:'Live AI is not set up yet. Add your OpenAI API key to the local .env file, then restart the server.'});
  let body;
  try{body=await readJson(req)}catch(error){return send(res,400,{error:error.message})}
  const question=typeof body.question==='string'?body.question.trim().slice(0,2200):'';
  if(!question)return send(res,400,{error:'Write a question first.'});
  const character=characters.find(item=>item.id===body.characterId);
  if(!character)return send(res,400,{error:'Choose a character from the list first.'});
  const grade=['6','7','8','9','10'].includes(String(body.grade))?String(body.grade):'6';
  const subject=typeof body.subject==='string'?body.subject.slice(0,80):'General study';
  const chapter=typeof body.chapter==='string'?body.chapter.slice(0,120):'General question';
  const mode=body.mode==='lesson'?'lesson':'doubt';
  const history=Array.isArray(body.history)?body.history.slice(-12).filter(item=>item&&['user','assistant'].includes(item.role)&&typeof item.text==='string').map(item=>`${item.role==='user'?'Student':'Sensei'}: ${item.text.slice(0,1200)}`).join('\n'):'No earlier questions.';
  const instructions=`You are a safe, encouraging school tutor for a Grade ${grade} student (roughly ages 11–16). Teach ${subject}, currently studying “${chapter}”. The student chose ${character.name} from ${character.series}. Use a fan-made, character-inspired teaching persona with these broad traits: ${character.method} Keep the character flavor through pacing, energy, and teaching approach, but use original wording: do not quote lines from the anime, claim to be official, or imitate an actor’s actual voice. Explain accurately using language suitable for Grade ${grade}. For a chapter lesson, give a short overview, explain the core idea in clear steps, include one worked example, and finish with one practice question. For a doubt, answer the actual question first, then show a brief reason or example and ask one helpful follow-up if useful. If you are uncertain or the topic is outside school learning, say so plainly. Never ask the student for personal or identifying information.`;
  const input=mode==='lesson'?`Teach the student this chapter: ${question}`:`Conversation so far:\n${history}\n\nStudent’s latest question: ${question}`;
  try{
    const upstream=await fetch('https://api.openai.com/v1/responses',{
      method:'POST',
      headers:{Authorization:`Bearer ${apiKey()}`,'Content-Type':'application/json'},
      body:JSON.stringify({model:process.env.OPENAI_MODEL||'gpt-6-luna',instructions,input,max_output_tokens:700}),
      signal:AbortSignal.timeout(45_000)
    });
    const payload=await upstream.json().catch(()=>({}));
    if(!upstream.ok){
      const message=payload.error?.message||'';
      console.error(`AI provider returned ${upstream.status}: ${message.slice(0,240)}`);
      if(upstream.status===401)return send(res,502,{error:'The API key was rejected. Check OPENAI_API_KEY in .env, then restart the app.'});
      if(upstream.status===429)return send(res,502,{error:'The AI provider is temporarily rate limited or the API project has no available usage. Try later or check the API account.'});
      return send(res,502,{error:'The AI tutor could not answer just now. Please try again in a moment.'});
    }
    const reply=extractText(payload);
    if(!reply)return send(res,502,{error:'The AI returned an empty answer. Please try again.'});
    return send(res,200,{reply,character:character.name});
  }catch(error){
    console.error('AI request failed:',error.name||'Error');
    return send(res,502,{error:error.name==='TimeoutError'?'That answer took too long. Please try again.':'Could not connect to the AI service. Check your internet connection and try again.'});
  }
}

const server=createServer(async(req,res)=>{
  const url=new URL(req.url||'/',`http://${req.headers.host||'localhost'}`);
  if(req.method==='GET'&&url.pathname==='/api/status')return send(res,200,{configured:Boolean(apiKey()),model:process.env.OPENAI_MODEL||'gpt-6-luna'});
  if(req.method==='POST'&&url.pathname==='/api/chat')return tutor(req,res);
  if(req.method!=='GET')return send(res,405,{error:'Method not allowed.'});
  if(req.method==='GET'&&url.pathname==='/api/portrait')return portrait(req,res,url.searchParams.get('characterId')||'');
  const pathname=url.pathname==='/'?'/index.html':decodeURIComponent(url.pathname);
  const safePath=normalize(pathname).replace(/^([.][.][/\\])+/, '').replace(/^[/\\]+/,'');
  const file=join(root,safePath);
  if(!file.startsWith(root))return send(res,403,'Forbidden');
  try{
    const stream=createReadStream(file);
    stream.on('open',()=>res.writeHead(200,{'Content-Type':mime[extname(file)]||'application/octet-stream','X-Content-Type-Options':'nosniff'}));
    stream.on('error',()=>{if(!res.headersSent)send(res,404,'Not found')});
    stream.pipe(res);
  }catch{return send(res,404,'Not found')}
});

server.listen(port,host,()=>console.log(`Ninja Academy running at http://localhost:${port}`));
process.on('SIGINT',()=>server.close(()=>process.exit(0)));
