const{app,BrowserWindow,ipcMain,shell,Menu,net:enet}=require("electron");
const path=require("path"),fs=require("fs"),os=require("os"),net=require("net"),https=require("https");
const{spawn,execFile}=require("child_process");
const UA="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let win=null,proc=null,port=0,cur=null;
const MODELS=()=>path.join(app.getPath("userData"),"models");
const BIN=()=>app.isPackaged?path.join(process.resourcesPath,"bin"):path.join(__dirname,"bin");
const dirOf=id=>path.join(MODELS(),id);

// id, Hugging Face repo, download size in GB, sees images, preferred file type
const CAT=[
 ["SmolLM2-360M","bartowski/SmolLM2-360M-Instruct-GGUF",.4,0,"Q8_0"],
 ["Qwen3-0.6B","Qwen/Qwen3-0.6B-GGUF",.7,0,"Q8_0"],
 ["Llama-3.2-1B","bartowski/Llama-3.2-1B-Instruct-GGUF",.8],
 ["Gemma-3-1B","unsloth/gemma-3-1b-it-GGUF",.8],
 ["Qwen3-1.7B","Qwen/Qwen3-1.7B-GGUF",1.8,0,"Q8_0"],
 ["Llama-3.2-3B","bartowski/Llama-3.2-3B-Instruct-GGUF",2],
 ["Qwen3-4B","Qwen/Qwen3-4B-GGUF",2.5],
 ["Phi-4-mini","bartowski/microsoft_Phi-4-mini-instruct-GGUF",2.5],
 ["Gemma-3-4B-Vision","ggml-org/gemma-3-4b-it-GGUF",3.3,1],
 ["Qwen3-8B","Qwen/Qwen3-8B-GGUF",5],
 ["Llama-3.1-8B","bartowski/Meta-Llama-3.1-8B-Instruct-GGUF",4.9],
 ["Qwen2.5-Coder-7B","bartowski/Qwen2.5-Coder-7B-Instruct-GGUF",4.7],
 ["DeepSeek-R1-Distill-Qwen-7B","bartowski/DeepSeek-R1-Distill-Qwen-7B-GGUF",4.7],
 ["Gemma-3-12B-Vision","ggml-org/gemma-3-12b-it-GGUF",8.1,1],
 ["Qwen3-14B","Qwen/Qwen3-14B-GGUF",9]
];
const cf=()=>path.join(app.getPath("userData"),"custom.json");
const custom=()=>{try{return JSON.parse(fs.readFileSync(cf(),"utf8"))}catch{return[]}};
const catalog=()=>[...CAT.map(([id,repo,dlGB,vision,pref])=>({id,repo,dlGB,vision:!!vision,pref:pref||"Q4_K_M"})),...custom()].map(c=>({...c,memMB:Math.round(c.dlGB*1100+700)}));
function dirSize(d){let n=0;try{for(const f of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,f.name);n+=f.isDirectory()?dirSize(p):fs.statSync(p).size}}catch{}return n}

// ---- Hugging Face lookup and downloads (resumable) ----
const QUANTS=["Q4_K_M","Q4_K_S","Q4_0","Q5_K_M","Q8_0","Q6_K"];
async function hf(repo){
  const r=await fetch("https://huggingface.co/api/models/"+repo+"?blobs=true",{headers:{"user-agent":UA},signal:AbortSignal.timeout(15000)});
  if(!r.ok)throw new Error("Could not find "+repo+" on Hugging Face (error "+r.status+"). Check your internet connection.");
  const fl=((await r.json()).siblings||[]).filter(f=>/\.gguf$/i.test(f.rfilename)&&!/-\d{5}-of-\d{5}\.gguf$/i.test(f.rfilename));
  return{body:fl.filter(f=>!/mmproj/i.test(f.rfilename)),mm:fl.filter(f=>/mmproj/i.test(f.rfilename))};
}
function pickFiles(c,x){
  let m=null;for(const q of [c.pref,...QUANTS]){m=x.body.find(f=>f.rfilename.toUpperCase().includes(q));if(m)break}
  m=m||x.body[0];if(!m)throw new Error("No usable model file found in "+c.repo+".");
  const p=x.mm.find(f=>/f16|bf16|f32/i.test(f.rfilename))||x.mm[0];
  return{files:[{name:m.rfilename,size:m.size||0,role:"model"},...(c.vision&&p?[{name:p.rfilename,size:p.size||0,role:"mmproj"}]:[])]};
}
// Downloads url to dest. A half-finished download is kept as dest+".part" and resumed next time;
// it is only renamed to dest after its size has been checked against what the server reports.
function fetchTo(url,dest,onP){return new Promise((res,rej)=>{
  fs.mkdirSync(path.dirname(dest),{recursive:true});
  const part=dest+".part",partSize=()=>{try{return fs.statSync(part).size}catch{return 0}},drop=()=>{try{fs.rmSync(part,{force:true})}catch{}};
  const go=(u,n,fresh)=>{
    const have=fresh?0:partSize(),h={"User-Agent":UA};if(have)h.Range="bytes="+have+"-";
    const rq=https.get(u,{headers:h},r=>{
      const s=r.statusCode;
      if([301,302,303,307,308].includes(s)){r.resume();return n>8?rej(new Error("Too many redirects.")):go(new URL(r.headers.location,u).href,n+1,fresh)}
      if(s===416){
        // "Range not satisfiable": our partial file is at or past the end of the real file.
        // Accept it only if it is exactly the size the server reports. Otherwise start over, once.
        r.resume();const m=/\/(\d+)\s*$/.exec(r.headers["content-range"]||"");
        if(have&&m&&+m[1]===have){try{fs.renameSync(part,dest);return res()}catch(e){return rej(e)}}
        if(fresh)return rej(new Error("The download server refused the request (error 416). Try again later."));
        drop();return go(u,n,true);
      }
      if(s!==200&&s!==206){r.resume();return rej(new Error("Download failed (error "+s+")."))}
      const resume=s===206,cr=/^bytes (\d+)-\d+\/(\d+|\*)$/.exec(r.headers["content-range"]||"");
      // A resumed answer must continue exactly where our partial file ends, or appending would corrupt it.
      if(resume&&(!cr||+cr[1]!==have)){r.resume();if(fresh)return rej(new Error("The download server sent the wrong part of the file. Try again later."));drop();return go(u,n,true)}
      const len=+r.headers["content-length"]||0,total=resume?(cr[2]!=="*"?+cr[2]:(len?have+len:0)):len;let got=resume?have:0;
      const ws=fs.createWriteStream(part,{flags:resume?"a":"w"});
      r.on("data",c=>{got+=c.length;onP(got,total)});r.on("error",e=>{ws.destroy();rej(e)});ws.on("error",rej);
      r.on("close",()=>{if(!r.complete){ws.destroy();rej(new Error("Network problem while downloading: the connection closed early. Start the download again to continue."))}});
      ws.on("finish",()=>{
        const sz=partSize();
        if(total&&sz!==total){if(sz>total)drop();return rej(new Error(sz<total?"The download was cut short. Start it again to continue where it stopped.":"The downloaded file has the wrong size. Start the download again."))}
        try{fs.renameSync(part,dest);res()}catch(e){rej(e)}
      });
      r.pipe(ws);
    });rq.on("error",e=>rej(new Error("Network problem while downloading: "+e.message)))};
  go(url,0,false)})}

// ---- the AI engine (llama.cpp) ----
function stopServer(){if(proc){try{proc.kill()}catch{}proc=null}cur=null}
const freePort=()=>new Promise((res,rej)=>{const s=net.createServer();s.listen(0,"127.0.0.1",()=>{const p=s.address().port;s.close(()=>res(p))});s.on("error",rej)});
async function launch(files,cpuOnly){
  const ctx=os.totalmem()/1073741824>=12?"8192":"4096";
  const run=async mode=>{
    const dir=path.join(BIN(),mode),exe=path.join(dir,"llama-server.exe");
    if(!fs.existsSync(exe))throw new Error("The AI engine files are missing ("+mode+"). Reinstall Local Mind.");
    port=await freePort();
    const args=["-m",files.model,"--host","127.0.0.1","--port",String(port),"-c",ctx,"--jinja","-ngl",mode==="cpu"?"0":"99"];
    if(files.mmproj)args.push("--mmproj",files.mmproj);
    let log="",dead=false;const p=spawn(exe,args,{cwd:dir,windowsHide:true});proc=p;
    p.stdout.on("data",d=>log=(log+d).slice(-4000));p.stderr.on("data",d=>log=(log+d).slice(-4000));
    p.on("exit",()=>{dead=true;if(proc===p)proc=null});p.on("error",e=>{log+=String(e);dead=true});
    for(let i=0;i<360;i++){
      if(dead)throw new Error("The AI engine stopped while starting. "+log.trim().split("\n").slice(-3).join(" ").slice(0,300));
      try{const r=await fetch("http://127.0.0.1:"+port+"/health");if(r.ok)return mode}catch{}
      await sleep(500);
    }
    stopServer();throw new Error("The AI engine took too long to start.");
  };
  if(!cpuOnly){try{return await run("vulkan")}catch(e){stopServer()}}
  return run("cpu");
}

ipcMain.handle("catalog",()=>catalog());
ipcMain.handle("state",(e,id)=>{const d=dirOf(id);try{const m=JSON.parse(fs.readFileSync(path.join(d,"meta.json"),"utf8"));if(m.files.every(f=>fs.existsSync(path.join(d,path.basename(f.name)))))return"done"}catch{}try{return fs.readdirSync(d).length?"part":"none"}catch{return"none"}});
// Windows can keep a model file locked for a moment after the engine is stopped, so deleting retries briefly and reports real failures.
const rmDir=p=>fs.promises.rm(p,{recursive:true,force:true,maxRetries:8,retryDelay:250});
ipcMain.handle("del",async(e,id)=>{const d=dirOf(id);if(path.dirname(d)!==MODELS())throw new Error("Unknown model.");if(cur===id)stopServer();await rmDir(d)});
ipcMain.handle("wipe",async()=>{stopServer();await rmDir(MODELS())});
ipcMain.handle("unload",()=>{stopServer()});
ipcMain.handle("addCustom",async(e,repo)=>{
  const id=repo.split("/")[1].replace(/-GGUF$/i,"");
  if(catalog().some(c=>c.id===id))throw new Error("That model is already in the list.");
  const x=await hf(repo),m=pickFiles({repo,pref:"Q4_K_M",vision:false},x).files[0],vision=x.mm.length>0,list=custom();
  list.push({id,repo,dlGB:+(((m.size||0)+(vision?x.mm[0].size||0:0))/1e9).toFixed(1)||1,vision,pref:"Q4_K_M",custom:true});
  fs.mkdirSync(path.dirname(cf()),{recursive:true});fs.writeFileSync(cf(),JSON.stringify(list));return true;
});
ipcMain.handle("gpu",()=>new Promise(r=>execFile("powershell",["-NoProfile","-Command","(Get-CimInstance Win32_VideoController).Name -join ', '"],{timeout:8000,windowsHide:true},(e,o)=>r(e?"":String(o).trim()))));
ipcMain.handle("hw",async()=>{
  const gpu="";
  let freeDisk=0;try{const s=fs.statfsSync(app.getPath("userData"));freeDisk=s.bavail*s.bsize}catch{}
  return{ramGB:os.totalmem()/1073741824,cpus:os.cpus().length,gpu,freeDisk,modelsGB:dirSize(MODELS())/1e9,dir:MODELS()};
});
ipcMain.handle("ensure",async(e,id,cpuOnly)=>{
  const c=catalog().find(x=>x.id===id);if(!c)throw new Error("Unknown model.");
  const dir=dirOf(id),send=p=>{try{e.sender.send("progress",p)}catch{}};
  let meta;try{meta=JSON.parse(fs.readFileSync(path.join(dir,"meta.json"),"utf8"))}catch{}
  if(!meta||!meta.files.every(f=>fs.existsSync(path.join(dir,path.basename(f.name))))){
    send({progress:0,text:"Looking up "+c.repo+"…"});
    meta=pickFiles(c,await hf(c.repo));
    const total=meta.files.reduce((a,f)=>a+f.size,0);let done=0;
    for(const f of meta.files){
      const b=done,all=total;
      await fetchTo("https://huggingface.co/"+c.repo+"/resolve/main/"+f.name.split("/").map(encodeURIComponent).join("/"),path.join(dir,path.basename(f.name)),(g,t)=>{const a=all||b+t,p=Math.min(1,(b+g)/a);send({progress:p,text:"Downloading "+id+": "+Math.round(p*100)+"% ("+((b+g)/1e9).toFixed(1)+" of "+(a/1e9).toFixed(1)+" GB)"})});
      done+=f.size;
    }
    fs.writeFileSync(path.join(dir,"meta.json"),JSON.stringify(meta));
  }
  send({progress:1,text:"Starting the AI engine…"});
  stopServer();
  const files={model:path.join(dir,path.basename(meta.files.find(f=>f.role==="model").name))},mp=meta.files.find(f=>f.role==="mmproj");
  if(mp)files.mmproj=path.join(dir,path.basename(mp.name));
  const mode=await launch(files,!!cpuOnly);cur=id;return{mode};
});

// ---- chat streaming ----
const ctrls=new Map();
ipcMain.on("chat",async(e,{id,body})=>{
  const ac=new AbortController(),send=m=>{try{e.sender.send("chat",{id,...m})}catch{}};ctrls.set(id,ac);
  try{
    if(!proc){send({type:"error",message:"Model not loaded: the AI engine is not running."});return}
    const r=await fetch("http://127.0.0.1:"+port+"/v1/chat/completions",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body),signal:ac.signal});
    if(!r.ok){send({type:"error",message:"The AI engine said: "+(await r.text()).slice(0,300)});return}
    const rd=r.body.getReader(),dec=new TextDecoder();let buf="";
    for(;;){
      const{done,value}=await rd.read();if(done)break;buf+=dec.decode(value,{stream:true});let i;
      while((i=buf.indexOf("\n\n"))>=0){
        const ev=buf.slice(0,i);buf=buf.slice(i+2);
        for(const ln of ev.split("\n")){if(!ln.startsWith("data:"))continue;const d=ln.slice(5).trim();if(!d||d==="[DONE]")continue;try{send({type:"chunk",data:JSON.parse(d)})}catch{}}
      }
    }
    send({type:"end"});
  }catch(err){send(ac.signal.aborted?{type:"end"}:{type:"error",message:"Model not loaded: the AI engine stopped. "+String(err.message||err)})}
  finally{ctrls.delete(id)}
});
ipcMain.on("stop",(e,id)=>{const c=ctrls.get(id);if(c)c.abort()});

// ---- web search: search, then open the top pages and read them ----
const strip=h=>h.replace(/<(script|style|nav|header|footer|aside|form|svg|noscript)[\s\S]*?<\/\1>/gi," ").replace(/<[^>]+>/g," ").replace(/&nbsp;/g," ").replace(/&amp;/g,"&").replace(/&quot;/g,'"').replace(/&#x27;|&#39;/g,"'").replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/\s+/g," ").trim();
async function wiki(q){
  const l=/[\u0980-\u09FF]/.test(q)?"bn":"en";
  try{
    const j=await(await fetch("https://"+l+".wikipedia.org/w/api.php?action=query&format=json&generator=search&gsrlimit=3&prop=extracts%7Cinfo&exintro=1&explaintext=1&exlimit=max&exchars=900&inprop=url&gsrsearch="+encodeURIComponent(q),{signal:AbortSignal.timeout(8000)})).json();
    return Object.values(j.query&&j.query.pages||{}).filter(x=>x.extract).sort((a,b)=>a.index-b.index).map(x=>({t:x.title,u:x.fullurl,x:x.extract.trim()}));
  }catch{return[]}
}
// Uses Electron's own network stack (same as Chrome), which search sites block far less than plain Node requests.
const get=(u,o={})=>enet.fetch(u,{...o,headers:{"user-agent":UA,"accept":"text/html,application/xhtml+xml,*/*;q=0.8","accept-language":"en-US,en;q=0.9",...(o.headers||{})}});
const blocked=(s,h)=>s===202||s===403||s===429||/anomaly[-_.]|challenge-form|bots use duckduckgo|unusual traffic/i.test(h);
const unwrap=u=>{
  u=u.replace(/&amp;/g,"&");
  let g=u.match(/[?&]uddg=([^&]+)/);if(g)u=decodeURIComponent(g[1]);
  g=u.match(/bing\.com\/ck\/a\?.*[?&]u=a1([^&]+)/);   // Bing wraps links as base64
  if(g){try{u=Buffer.from(g[1].replace(/-/g,"+").replace(/_/g,"/"),"base64").toString("utf8")}catch{}}
  if(u.startsWith("//"))u="https:"+u;
  return u;
};
const okUrl=u=>/^https?:\/\//.test(u)&&!/duckduckgo\.com\/(y\.js|l\/|\?)|bing\.com\/(ck|search)/.test(u);
const attr=(tag,n)=>{const m=tag.match(new RegExp(n+"=[\"']([^\"']+)[\"']","i"));return m?m[1]:""};
function parseDdgHtml(h){
  const out=[];
  for(const m of h.matchAll(/<a[^>]*class="[^"]*result__a[^"]*"[^>]*>[\s\S]*?<\/a>[\s\S]*?class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/g)){
    const tag=m[0].match(/<a[^>]*>/)[0],u=unwrap(attr(tag,"href"));
    if(okUrl(u))out.push({t:strip(m[0].replace(/<a[^>]*result__snippet[\s\S]*$/,"")),u,x:strip(m[1])});
    if(out.length>=5)break;
  }
  return out;
}
function parseDdgLite(h){
  const out=[];
  for(const m of h.matchAll(/<a[^>]*result-link[^>]*>([\s\S]*?)<\/a>[\s\S]*?<td[^>]*result-snippet[^>]*>([\s\S]*?)<\/td>/g)){
    const tag=m[0].match(/<a[^>]*>/)[0],u=unwrap(attr(tag,"href"));
    if(okUrl(u))out.push({t:strip(m[1]),u,x:strip(m[2])});
    if(out.length>=5)break;
  }
  return out;
}
function parseBing(h){
  const out=[];
  for(const m of h.matchAll(/<li class="b_algo"[\s\S]*?<\/li>/g)){
    const a=m[0].match(/<h2[^>]*>\s*<a[^>]*>[\s\S]*?<\/a>/);if(!a)continue;
    const u=unwrap(attr(a[0].match(/<a[^>]*>/)[0],"href")),p=m[0].match(/<p[^>]*>([\s\S]*?)<\/p>/);
    if(okUrl(u))out.push({t:strip(a[0]),u,x:p?strip(p[1]):""});
    if(out.length>=5)break;
  }
  return out;
}
const host=u=>{try{return new URL(u).hostname.replace(/^www\./,"")}catch{return u}};
// Reads a page like a person skimming: drops menus and ads, then keeps the paragraphs that best match the search words.
function pick(html,q){
  html=html.slice(0,600000);
  const date=((html.match(/<meta[^>]+(?:article:published_time|datePublished)[^>]+content=["']([^"']+)["']/i)||html.match(/"datePublished"\s*:\s*"([^"]+)"/)||[])[1]||"").slice(0,10);
  const body=html.replace(/<(script|style|nav|header|footer|aside|form|svg|noscript)[\s\S]*?<\/\1>/gi," ");
  let main=(body.match(/<(article|main)[\s\S]*?<\/\1>/i)||[body])[0];if(strip(main).length<400)main=body;
  const words=[...new Set(q.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w=>w.length>2))];
  const paras=[...main.matchAll(/<(p|li|h[1-3])[^>]*>([\s\S]*?)<\/\1>/gi)].map(m=>strip(m[2])).filter(t=>t.length>50);
  if(paras.length<2)return{x:strip(main).slice(0,1600),date};
  const sc=paras.map((t,i)=>{const l=t.toLowerCase();return{i,t,s:words.reduce((a,w)=>a+(l.includes(w)?1:0),0)+(i<3?.5:0)}});
  let n=0;const keep=[];for(const p of [...sc].sort((a,b)=>b.s-a.s)){if(n>1600)break;keep.push(p);n+=p.t.length}
  return{x:keep.sort((a,b)=>a.i-b.i).map(p=>p.t).join(" ").slice(0,1800),date};
}
const ENGINES=[
  ["DuckDuckGo",q=>get("https://html.duckduckgo.com/html/",{method:"POST",headers:{"content-type":"application/x-www-form-urlencoded","origin":"https://html.duckduckgo.com","referer":"https://html.duckduckgo.com/"},body:"q="+encodeURIComponent(q)+"&b=&kl="}),parseDdgHtml],
  ["DuckDuckGo Lite",q=>get("https://lite.duckduckgo.com/lite/",{method:"POST",headers:{"content-type":"application/x-www-form-urlencoded","origin":"https://lite.duckduckgo.com","referer":"https://lite.duckduckgo.com/"},body:"q="+encodeURIComponent(q)}),parseDdgLite],
  ["Bing",q=>get("https://www.bing.com/search?form=QBRE&setlang=en&q="+encodeURIComponent(q)),parseBing]
];
let ddgSkipUntil=0;
ipcMain.handle("search",async(e,q)=>{
  q=String(q).slice(0,300);
  let hits=[],engine="",why=[];
  for(const[name,run,parse]of ENGINES){
    if(name.startsWith("DuckDuckGo")&&Date.now()<ddgSkipUntil){why.push(name+": paused after a block");continue}
    try{
      const r=await run(q),h=await r.text();
      if(blocked(r.status,h)){why.push(name+": blocked (HTTP "+r.status+")");if(name.startsWith("DuckDuckGo"))ddgSkipUntil=Date.now()+90000;continue}
      hits=parse(h);
      if(hits.length){engine=name;break}
      why.push(name+": no results found (HTTP "+r.status+")");
    }catch(err){why.push(name+": "+String(err.message||err).slice(0,60))}
  }
  if(!hits.length){
    hits=await wiki(q);engine="Wikipedia";
    if(!hits.length)return[];
  }
  if(engine!=="Wikipedia"){
    const seen=new Set();hits=hits.filter(h=>{const k=host(h.u);if(seen.has(k))return false;seen.add(k);return true});
    await Promise.all(hits.slice(0,4).map(async h=>{try{
      const r=await get(h.u,{signal:AbortSignal.timeout(8000)});
      if(!/text\/html/.test(r.headers.get("content-type")||""))return;
      const p=pick(await r.text(),q);if(p.x.length>300)h.x=p.x;if(/^\d{4}-\d\d-\d\d$/.test(p.date))h.d=p.date;
    }catch{}}));
  }
  hits=hits.slice(0,4).map(h=>({...h,e:engine}));
  if(hits[0])hits[0].why=why.join("; ");
  return hits;
});

// ---- window ----
function createWindow(){
  win=new BrowserWindow({width:1120,height:800,minWidth:420,minHeight:520,title:"Local Mind",backgroundColor:"#1c2622",icon:path.join(__dirname,"icon.png"),autoHideMenuBar:true,webPreferences:{preload:path.join(__dirname,"preload.js"),contextIsolation:true,nodeIntegration:false,sandbox:true}});
  win.loadFile(path.join(__dirname,"ui","index.html"));
  win.webContents.setWindowOpenHandler(({url})=>{if(/^https?:\/\//.test(url))shell.openExternal(url);return{action:"deny"}});
  win.webContents.on("will-navigate",(ev,u)=>{if(!u.startsWith("file:"))ev.preventDefault()});
}
if(!app.requestSingleInstanceLock())app.quit();
else{
  app.on("second-instance",()=>{if(win){if(win.isMinimized())win.restore();win.focus()}});
  app.whenReady().then(()=>{Menu.setApplicationMenu(null);createWindow()});
  app.on("window-all-closed",()=>app.quit());
  app.on("before-quit",stopServer);
}