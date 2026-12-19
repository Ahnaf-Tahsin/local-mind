const{contextBridge,ipcRenderer:ipc}=require("electron");
const on=(ch,cb)=>{const h=(_e,p)=>cb(p);ipc.on(ch,h);return()=>ipc.removeListener(ch,h)};
contextBridge.exposeInMainWorld("lm",{
  hw:()=>ipc.invoke("hw"),
  gpu:()=>ipc.invoke("gpu"),
  catalog:()=>ipc.invoke("catalog"),
  state:id=>ipc.invoke("state",id),
  del:id=>ipc.invoke("del",id),
  wipe:()=>ipc.invoke("wipe"),
  addCustom:repo=>ipc.invoke("addCustom",repo),
  search:q=>ipc.invoke("search",q),
  ensure:(id,cpu)=>ipc.invoke("ensure",id,cpu),
  unloadModel:()=>ipc.invoke("unload"),
  onProgress:cb=>on("progress",cb),
  chat:(body,cb)=>{
    const id=Math.random().toString(36).slice(2);
    const off=on("chat",m=>{if(m.id!==id)return;cb(m);if(m.type!=="chunk")off()});
    ipc.send("chat",{id,body});return id;
  },
  stop:id=>ipc.send("stop",id)
});
