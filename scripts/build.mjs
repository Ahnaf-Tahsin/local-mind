// Builds the Windows app: node scripts/build.mjs   (or "engine" to only fetch the AI engine for development)
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {execFileSync} from "node:child_process";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const SRC=path.join(root,"src"),OUT=path.join(root,"dist"),CACHE=path.join(root,".cache");
const TAG=process.env.LLAMA_TAG||"b13368"; // the llama.cpp build this app was tested with
const TAR=process.env.SystemRoot?path.join(process.env.SystemRoot,"System32","tar.exe"):"tar";

async function engine(name){
  const dir=path.join(CACHE,TAG,name);
  if(fs.existsSync(path.join(dir,"llama-server.exe")))return dir;
  const url=`https://github.com/ggml-org/llama.cpp/releases/download/${TAG}/llama-${TAG}-bin-win-${name}-x64.zip`;
  console.log("Downloading",url);
  const r=await fetch(url);
  if(!r.ok)throw new Error(`Download failed (${r.status}): ${url}`);
  fs.mkdirSync(dir,{recursive:true});
  const zip=path.join(CACHE,`${TAG}-${name}.zip`);
  fs.writeFileSync(zip,Buffer.from(await r.arrayBuffer()));
  execFileSync(TAR,["-xf",zip,"-C",dir]);
  return dir;
}

const vulkan=await engine("vulkan"),cpu=await engine("cpu");

if(process.argv[2]==="engine"){
  fs.cpSync(vulkan,path.join(SRC,"bin","vulkan"),{recursive:true});
  fs.cpSync(cpu,path.join(SRC,"bin","cpu"),{recursive:true});
  console.log("Engine ready in src/bin. Now run: npm start");
  process.exit(0);
}

const app=path.join(OUT,"Local Mind");
fs.rmSync(OUT,{recursive:true,force:true});
fs.cpSync(path.join(root,"node_modules","electron","dist"),app,{recursive:true});
fs.renameSync(path.join(app,"electron.exe"),path.join(app,"Local Mind.exe"));
fs.rmSync(path.join(app,"resources","default_app.asar"),{force:true});
fs.cpSync(SRC,path.join(app,"resources","app"),{recursive:true,filter:p=>!p.startsWith(path.join(SRC,"bin"))});
fs.cpSync(vulkan,path.join(app,"resources","bin","vulkan"),{recursive:true});
fs.cpSync(cpu,path.join(app,"resources","bin","cpu"),{recursive:true});
fs.copyFileSync(path.join(SRC,"icon.ico"),path.join(app,"resources","icon.ico"));
for(const f of fs.readdirSync(path.join(app,"locales")))if(f!=="en-US.pak")fs.rmSync(path.join(app,"locales",f));
for(const f of ["Create desktop shortcut.bat","README.txt"])fs.copyFileSync(path.join(root,"scripts",f),path.join(app,f));
fs.copyFileSync(path.join(root,"LICENSE"),path.join(app,"LICENSE-LocalMind.txt"));
execFileSync(TAR,["-a","-c","-f",path.join(OUT,"Local-Mind-Windows.zip"),"-C",OUT,"Local Mind"]);
console.log("Built",path.join(OUT,"Local-Mind-Windows.zip"));
