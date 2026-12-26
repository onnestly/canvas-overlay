"use strict";
const obs=require("obsidian"),fs=require("fs"),path=require("path"),os=require("os"),{spawn}=require("child_process");
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const dir=path.join(process.env.LOCALAPPDATA||os.homedir(),"CanvasOverlayNative"),requestPath=path.join(dir,"request.json"),statusPath=path.join(dir,"status.json");
function atomic(file,value){fs.mkdirSync(path.dirname(file),{recursive:true});const tmp=file+"."+Date.now()+"."+Math.random().toString(16).slice(2)+".tmp";try{fs.writeFileSync(tmp,JSON.stringify(value),"utf8");fs.renameSync(tmp,file);}finally{try{if(fs.existsSync(tmp))fs.unlinkSync(tmp);}catch{}}}
function remote(win){try{if(win.electron&&win.electron.remote)return win.electron.remote;}catch{}try{return require("@electron/remote");}catch{}try{return require("electron").remote;}catch{}return null;}
function nativeWindow(win){try{if(win.electronWindow&&!win.electronWindow.isDestroyed())return win.electronWindow;}catch{}try{const r=remote(win),p=r&&r.getCurrentWindow();return p&&!p.isDestroyed()?p:null;}catch{}return null;}
class Picker extends obs.SuggestModal{
 constructor(app,choose){super(app);this.choose=choose;this.setPlaceholder("Choose Canvas");}
 getSuggestions(q){return this.app.vault.getFiles().filter(f=>f.extension==="canvas"&&f.path.toLowerCase().includes(q.toLowerCase()));}
 renderSuggestion(file,el){el.createEl("div",{text:file.basename});el.createEl("small",{text:file.path,cls:"setting-item-description"});}
 onChooseSuggestion(file){this.choose(file);}
}
module.exports=class CanvasOverlay extends obs.Plugin{
 async onload(){
  this.data=Object.assign({selected:"",opacity:.88,leafId:null},await this.loadData()||{});
  this.mainWin=window;this.mainNative=nativeWindow(window);this.leaf=null;this.native=null;this.ownerWin=null;this.visible=false;this.processing=false;this.error="";this.lastId="";this.lastBeat=0;this.closed=false;this.animations=[];this.openGeneration=0;this.lastDisplay=null;this.fadeTimer=null;this.opening=false;this.layoutReady=false;
  fs.mkdirSync(dir,{recursive:true});
  this.addRibbonIcon("layout-dashboard","Canvas Overlay",()=>this.pick());this.addCommand({id:"pick",name:"Choose Canvas for desktop overlay",callback:()=>this.pick()});
  this.addCommand({id:"open-current",name:"Open active Canvas in desktop overlay",checkCallback:checking=>{const f=this.app.workspace.getActiveFile();if(!f||f.extension!=="canvas")return false;if(!checking)this.choose(f,true);return true;}});
  this.addCommand({id:"hide",name:"Hide Canvas Overlay",callback:()=>this.hide()});
  this.registerEvent(this.app.workspace.on("file-menu",(menu,file)=>{if(file instanceof obs.TFile&&file.extension==="canvas")menu.addItem(item=>item.setTitle("Open in Canvas Overlay").setIcon("layout-dashboard").onClick(()=>this.choose(file,true)));}));
  this.app.workspace.onLayoutReady(async()=>{try{await this.recover();this.layoutReady=true;this.lastBeat=0;this.heartbeat();this.launchWidget(false);}catch(e){this.error=String(e);this.heartbeat();}});
  this.registerInterval(window.setInterval(()=>{this.tick().catch(e=>{this.error=String(e);this.heartbeat();});},200));
 }
 root(){const a=this.app.vault.adapter;return a&&typeof a.getBasePath==="function"?a.getBasePath():null;}
 toFile(abs){const base=this.root();if(!base||typeof abs!=="string"||!abs.toLowerCase().endsWith(".canvas"))return null;const p=path.resolve(abs),rel=path.relative(path.resolve(base),p);if(rel.startsWith(".."+path.sep)||path.isAbsolute(rel))return null;const file=this.app.vault.getAbstractFileByPath(rel.split(path.sep).join("/"));return file instanceof obs.TFile&&file.extension==="canvas"?file:null;}
 selectedFile(){const f=this.app.vault.getAbstractFileByPath(this.data.selected);if(f instanceof obs.TFile&&f.extension==="canvas")return f;const a=this.app.workspace.getActiveFile();return a&&a.extension==="canvas"?a:null;}
 executable(){return path.join(this.root(),this.manifest.dir||path.join(this.app.vault.configDir,"plugins",this.manifest.id),"CanvasOverlayNative.exe");}
 pick(){new Picker(this.app,file=>this.choose(file,true)).open();}
 async choose(file,show){this.data.selected=file.path;await this.saveData(this.data);this.launchWidget(show);}
 launchWidget(show){const exe=this.executable();if(!fs.existsSync(exe)){new obs.Notice("Canvas Overlay widget executable is missing.");return;}const f=this.selectedFile();const args=f?[path.join(this.root(),f.path)]:[];if(show)args.push("--show");try{const child=spawn(exe,args,{detached:true,windowsHide:true,stdio:"ignore",shell:false});child.on("error",e=>new obs.Notice(String(e)));child.unref();}catch(e){new obs.Notice(String(e));}}
 heartbeat(){if(this.closed)return;const now=Date.now();if(now-this.lastBeat<500)return;this.lastBeat=now;try{const f=this.selectedFile();atomic(statusPath,{ready:!!this.mainNative&&this.layoutReady,root:this.root(),open:!!this.visible,file:f&&this.root()?path.join(this.root(),f.path):null,version:"0.7.0",updated:now,error:this.error,opening:!!this.opening});}catch{}}
 async recover(){if(!this.data.leafId)return;let existing=null;this.app.workspace.iterateAllLeaves(l=>{if(l.id===this.data.leafId)existing=l;});if(existing){const w=existing.view.containerEl.ownerDocument.defaultView;if(w&&w!==this.mainWin&&existing.getViewState().type==="canvas"){try{existing.detach();}catch{}}}this.data.leafId=null;await this.saveData(this.data);}
 displayAt(req){const r=remote(this.mainWin);if(!r||!r.screen)throw new Error("Electron screen API unavailable");const s=r.screen;let point={x:Math.round(Number(req.x)),y:Math.round(Number(req.y))};if(!Number.isFinite(point.x)||!Number.isFinite(point.y))throw new Error("Invalid monitor coordinates");if(typeof s.screenToDipPoint==="function")point=s.screenToDipPoint(point);const display=s.getDisplayNearestPoint(point);if(!display||!display.bounds)throw new Error("Display not found");return display;}
 async bindWindow(leaf){for(let i=0;i<30;i++){const w=leaf.view&&leaf.view.containerEl&&leaf.view.containerEl.ownerDocument.defaultView;if(w&&w!==this.mainWin){const n=nativeWindow(w);if(n&&this.mainNative&&n.id!==this.mainNative.id)return{win:w,native:n};}await delay(60);}throw new Error("Could not obtain the native Obsidian pop-out window");}
 decorate(w){const d=w.document;d.body.classList.add("canvas-overlay-native");const style=d.createElement("style");style.id="canvas-overlay-native-style";style.textContent=[
 'body.canvas-overlay-native .titlebar,body.canvas-overlay-native .workspace-tab-header-container,body.canvas-overlay-native .view-header,body.canvas-overlay-native .status-bar,body.canvas-overlay-native .workspace-ribbon{display:none!important}',
 'body.canvas-overlay-native .workspace,body.canvas-overlay-native .workspace-window,body.canvas-overlay-native .workspace-tabs,body.canvas-overlay-native .workspace-tab-container,body.canvas-overlay-native .workspace-leaf,body.canvas-overlay-native .workspace-leaf-content{margin:0!important;border-radius:0!important;min-height:0!important}',
 'body.canvas-overlay-native .canvas-overlay-controls{position:fixed;left:14px;top:14px;display:flex;align-items:center;gap:4px;padding:4px;background:var(--background-secondary);border:1px solid var(--background-modifier-border);border-radius:8px;z-index:10000;box-shadow:0 2px 8px #0004}',
 'body.canvas-overlay-native .canvas-overlay-controls button{display:flex;align-items:center;justify-content:center;width:34px;height:34px;padding:6px;border:0;background:transparent;box-shadow:none;border-radius:5px;color:var(--text-muted)}',
 'body.canvas-overlay-native .canvas-overlay-controls button:hover{background:var(--background-modifier-hover);color:var(--text-normal)}',
 'body.canvas-overlay-native .canvas-overlay-controls .canvas-overlay-name{font-size:12px;padding:0 5px;color:var(--text-muted);max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap} body.canvas-overlay-native .canvas-overlay-opacity{display:flex;align-items:center;gap:8px;padding:0 9px;border-left:1px solid var(--background-modifier-border);height:32px} body.canvas-overlay-native .canvas-overlay-opacity[hidden]{display:none!important} body.canvas-overlay-native .canvas-overlay-opacity input[type=range]{width:145px;margin:0;cursor:ew-resize;accent-color:var(--interactive-accent)} body.canvas-overlay-native .canvas-overlay-opacity output{font-size:12px;min-width:36px;text-align:right;font-variant-numeric:tabular-nums;color:var(--text-muted)}'].join("\n");
  d.head.appendChild(style);const bar=d.createElement("div");bar.className="canvas-overlay-controls";const name=d.createElement("span");name.className="canvas-overlay-name";name.textContent=this.leaf?.view?.file?.basename||"Canvas";bar.appendChild(name);
  const btn=(icon,title,fn)=>{const b=d.createElement("button");b.type="button";b.title=title;obs.setIcon(b,icon);b.addEventListener("click",ev=>{ev.preventDefault();ev.stopPropagation();Promise.resolve(fn()).catch(e=>{this.error=String(e);new obs.Notice(String(e));});});bar.appendChild(b);};
  btn("refresh-cw","Reload current Canvas",()=>this.reload());btn("x","Close overlay (Esc)",()=>this.hide());
  const eye=d.createElement("button");eye.type="button";eye.title="Background opacity";eye.setAttribute("aria-label","Opacity");eye.setAttribute("aria-expanded","false");obs.setIcon(eye,"eye");bar.appendChild(eye);
  const sliderPanel=d.createElement("div");sliderPanel.className="canvas-overlay-opacity";sliderPanel.hidden=true;
  const slider=d.createElement("input");slider.type="range";slider.min="35";slider.max="100";slider.step="1";slider.value=String(Math.round(this.data.opacity*100));slider.setAttribute("aria-label","Window opacity");slider.title="Left: more transparent · right: more opaque";
  const val=d.createElement("output");val.value=slider.value+"%";sliderPanel.append(slider,val);bar.appendChild(sliderPanel);
  const hideSlider=()=>{sliderPanel.hidden=true;eye.setAttribute("aria-expanded","false");};
  eye.addEventListener("click",e=>{e.preventDefault();e.stopPropagation();if(sliderPanel.hidden){slider.value=String(Math.round(this.data.opacity*100));val.value=slider.value+"%";sliderPanel.hidden=false;eye.setAttribute("aria-expanded","true");}else hideSlider();});
  slider.addEventListener("pointerdown",e=>e.stopPropagation());slider.addEventListener("input",()=>{this.cancelFade();this.setOpacity(Number(slider.value)/100);val.value=slider.value+"%";});slider.addEventListener("change",()=>{this.saveData(this.data).catch(()=>{});});
  const outside=e=>{if(!bar.contains(e.target))hideSlider();};d.addEventListener("pointerdown",outside,true);
  d.body.appendChild(bar);
  const onKey=e=>{if(e.key==="Escape"){e.preventDefault();e.stopImmediatePropagation();this.hide();}};
  w.addEventListener("keydown",onKey,true);this.decoration={w,style,bar,onKey,name,eye,slider,sliderPanel,hideSlider,outside};
  w.addEventListener("pagehide",()=>{if(this.ownerWin===w){this.visible=false;this.leaf=null;this.native=null;this.ownerWin=null;this.data.leafId=null;this.saveData(this.data).catch(()=>{});this.heartbeat();}},{once:true});
 }
 removeDecoration(){const d=this.decoration;if(!d)return;try{d.w.removeEventListener("keydown",d.onKey,true);d.w.document.removeEventListener("pointerdown",d.outside,true);d.bar.remove();d.style.remove();d.w.document.body.classList.remove("canvas-overlay-native");}catch{}this.decoration=null;}
 async reload(){if(!this.leaf)return;await this.refreshCanvas(false);}
 setOpacity(v){this.data.opacity=Math.max(.35,Math.min(1,v));if(this.native&&!this.native.isDestroyed())this.native.setOpacity(this.data.opacity);}
 cancelFade(){if(this.fadeTimer!==null){window.clearInterval(this.fadeTimer);this.fadeTimer=null;}}
 cancelAnimations(){this.cancelFade();for(const a of this.animations.splice(0)){try{a.cancel();}catch{}}if(this.ownerWin&&!this.ownerWin.closed)try{this.ownerWin.document.body.classList.remove("canvas-overlay-revealing");}catch{}}
 anim(el,keyframes,opts){if(!el||!el.isConnected||typeof el.animate!=="function")return null;try{const a=el.animate(keyframes,Object.assign({fill:"both",easing:"cubic-bezier(.16,1,.3,1)"},opts));a.finished.catch(()=>{});a.pause();a.currentTime=0;this.animations.push(a);return a;}catch{return null;}}
 async refreshCanvas(allowFit){
  const view=this.leaf?.view,c=view?.canvas,w=this.ownerWin;if(!view||!c||!w)throw new Error("Native Canvas unavailable");
  for(let i=0;i<5;i++){
   try{w.dispatchEvent(new w.Event("resize"));view.onResize?.();c.onResize?.();c.requestFrame?.();}catch{}
   await delay(i===0?45:75);
   const vr=c.wrapperEl?.getBoundingClientRect();const count=Array.from(c.nodes?.values?.()||[]).filter(n=>{if(!n.nodeEl?.isConnected)return false;const r=n.nodeEl.getBoundingClientRect();return r.width>0&&r.height>0&&(!vr||(r.right>vr.left&&r.left<vr.right&&r.bottom>vr.top&&r.top<vr.bottom));}).length;
   if(count>0||c.nodes?.size===0)return count;
  }
  if(allowFit&&c.nodes?.size){try{c.zoomToFit?.();c.onResize?.();c.requestFrame?.();}catch{}await delay(160);const count=Array.from(c.nodes.values()).filter(n=>n.nodeEl?.isConnected&&n.nodeEl.getBoundingClientRect().width>0).length;if(count>0)return count;}
  if(c.nodes?.size)throw new Error("Canvas did not render after reopening");return 0;
 }
 buildWave(canvas){
  const nodes=Array.from(canvas.nodes?.values?.()||[]),edges=Array.from(canvas.edges?.values?.()||[]);
  const adj=new Map(nodes.map(n=>[n.id,[]])),incoming=new Map(nodes.map(n=>[n.id,0]));
  const linked=[];for(const e of edges){let d;try{d=e.getData();}catch{}const a=d?.fromNode||e.from?.node?.id,b=d?.toNode||e.to?.node?.id;if(!adj.has(a)||!adj.has(b))continue;adj.get(a).push(b);adj.get(b).push(a);incoming.set(b,incoming.get(b)+1);linked.push({e,a,b});}
  const dx=nodes.length?nodes.reduce((n,v)=>n+v.x+v.width/2,0)/nodes.length:0,dy=nodes.length?nodes.reduce((n,v)=>n+v.y+v.height/2,0)/nodes.length:0;const score=n=>Math.log(1+Math.max(1,n.width*n.height))*4+(adj.get(n.id)?.length||0)*2.5+(incoming.get(n.id)===0?4:0)-Math.log(1+Math.hypot(n.x+n.width/2-dx,n.y+n.height/2-dy))*.8;
  const order=nodes.slice().sort((a,b)=>score(b)-score(a)),depth=new Map();for(const root of order){if(depth.has(root.id))continue;depth.set(root.id,0);const queue=[root.id];for(let i=0;i<queue.length;i++)for(const id of adj.get(queue[i])||[]){if(!depth.has(id)){depth.set(id,depth.get(queue[i])+1);queue.push(id);}}}
  const maxDepth=Math.max(1,...depth.values());const step=Math.min(150,650/maxDepth);
  return{nodes,linked,depth,step,maxDepth};
 }
 reveal(){
  this.cancelAnimations();const c=this.leaf?.view?.canvas,w=this.ownerWin,n=this.native;if(!c||!w||!n||n.isDestroyed())return;const gen=++this.openGeneration;
  const wave=this.buildWave(c),doc=w.document;const base=100,duration=Math.min(155,Math.max(65,wave.step-20));
  this.anim(doc.querySelector(".canvas-background"),[{opacity:0},{opacity:1}],{delay:0,duration:260,easing:"ease-out"});
  for(const node of wave.nodes){const el=node.nodeEl;if(!el?.isConnected)continue;const dep=wave.depth.get(node.id)||0;const start=base+dep*wave.step;this.anim(el,[{opacity:0},{opacity:1}],{delay:start,duration:185});
   const card=node.containerEl||el.querySelector(".canvas-node-container");if(card&&card!==el)this.anim(card,[{scale:".93",filter:"brightness(1.13)"},{scale:"1",filter:"none"}],{delay:start,duration:220});}
  for(const {e,a,b} of wave.linked){const p=e.path?.display;if(!p?.isConnected)continue;let len=0;try{len=p.getTotalLength();}catch{}if(!(len>0))continue;const da=wave.depth.get(a)||0,db=wave.depth.get(b)||0,ds=Math.min(da,db),rev=db<da?-1:1,begin=base+ds*wave.step+50;
   this.anim(p,[{strokeDasharray:len+" "+len,strokeDashoffset:rev*len,opacity:1},{strokeDasharray:len+" "+len,strokeDashoffset:0,opacity:1}],{delay:begin,duration,easing:"cubic-bezier(.25,.55,.3,1)"});
   this.anim(e.lineEndGroupEl,[{opacity:0},{opacity:1}],{delay:begin+duration*.75,duration:100});
   const label=e.labelElement?.containerEl||e.labelElement?.el;this.anim(label,[{opacity:0},{opacity:1}],{delay:begin+duration*.70,duration:150});}
  this.anim(this.decoration?.bar,[{translate:"-75px 0",opacity:0},{translate:"0 0",opacity:1}],{delay:0,duration:300});
  for(const el of doc.querySelectorAll(".canvas-controls"))this.anim(el,[{translate:"65px 0",opacity:0},{translate:"0 0",opacity:1}],{delay:0,duration:320});
  for(const el of doc.querySelectorAll(".canvas-card-menu"))this.anim(el,[{translate:"0 55px",opacity:0},{translate:"0 0",opacity:1}],{delay:0,duration:320});
  let begun=false;const begin=()=>{if(begun||gen!==this.openGeneration||!this.visible||n.isDestroyed())return;begun=true;
   const ts=doc.timeline.currentTime;for(const anim of this.animations){try{anim.play();anim.startTime=ts;}catch{}}
   const target=this.data.opacity,started=Date.now();n.setOpacity(.025);
   this.fadeTimer=window.setInterval(()=>{try{if(gen!==this.openGeneration||!this.visible||n.isDestroyed()){this.cancelFade();return;}const k=Math.min(1,(Date.now()-started)/145);n.setOpacity(.025+(target-.025)*(1-Math.pow(1-k,3)));if(k>=1)this.cancelFade();}catch{this.cancelFade();}},16);
   window.setTimeout(()=>{if(gen===this.openGeneration){for(const anim of this.animations.splice(0)){try{anim.cancel();}catch{}}}},Math.ceil(base+wave.maxDepth*wave.step+280));
  };w.requestAnimationFrame(begin);window.setTimeout(begin,70);
 }
 async open(file,req){if(!file)throw new Error("Select an existing .canvas in the current vault");const display=this.displayAt(req),b=display.bounds;const same=this.leaf&&this.ownerWin&&!this.ownerWin.closed&&this.native&&!this.native.isDestroyed();
  if(!same){const leaf=this.app.workspace.openPopoutLeaf({x:b.x,y:b.y,width:b.width,height:b.height});this.leaf=leaf;
   try{const o=await this.bindWindow(leaf);this.ownerWin=o.win;this.native=o.native;this.native.hide();this.native.setSkipTaskbar(true);await leaf.openFile(file,{active:true});if(leaf.getViewState().type!=="canvas")throw new Error("Original Canvas view did not load");this.decorate(this.ownerWin);}
   catch(e){try{leaf.detach();}catch{}this.leaf=null;this.native=null;this.ownerWin=null;throw e;}}
  else if(this.leaf.view.file?.path!==file.path){await this.leaf.openFile(file,{active:true});if(this.decoration)this.decoration.name.textContent=file.basename;}
  const n=this.native;if(!n||n.isDestroyed())throw new Error("Native Canvas window was closed");
  this.cancelAnimations();this.opening=true;n.setOpacity(0);this.decoration?.hideSlider?.();
  try{
   const moved=this.lastDisplay!==display.id;
   if(moved&&n.isFullScreen()){n.setFullScreen(false);for(let i=0;i<12&&n.isFullScreen();i++)await delay(35);}
   if(moved||!n.isFullScreen())n.setBounds({x:b.x,y:b.y,width:b.width,height:b.height});
   n.setAlwaysOnTop(true);n.setSkipTaskbar(true);n.setMenuBarVisibility(false);if(req.background&&this.mainNative&&!this.mainNative.isDestroyed())this.mainNative.minimize();n.show();
   if(!n.isFullScreen()){n.setFullScreen(true);for(let i=0;i<14&&!n.isFullScreen();i++)await delay(35);}
   this.lastDisplay=display.id;n.focus();this.visible=true;this.lastBeat=0;this.heartbeat();
   this.app.workspace.setActiveLeaf(this.leaf,{focus:true});await this.refreshCanvas(true);
   this.opening=false;this.reveal();
  }catch(e){this.opening=false;this.hide();throw e;}
  this.data.selected=file.path;this.data.leafId=this.leaf.id;await this.saveData(this.data);this.error="";this.lastBeat=0;this.heartbeat();return;
 }
 hide(){this.openGeneration++;this.cancelAnimations();this.decoration?.hideSlider?.();this.opening=false;if(this.native&&!this.native.isDestroyed()){try{this.native.hide();this.native.setOpacity(this.data.opacity);}catch{}}this.visible=false;this.lastBeat=0;this.heartbeat();}
 disposeLeaf(){this.hide();const l=this.leaf;this.removeDecoration();this.leaf=null;this.native=null;this.ownerWin=null;this.data.leafId=null;this.lastDisplay=null;if(l){try{l.detach();}catch{}}}

 async tick(){if(this.processing||this.closed||!this.layoutReady)return;if(this.native&&this.native.isDestroyed()){this.visible=false;this.leaf=null;this.native=null;this.ownerWin=null;}try{this.heartbeat();if(!fs.existsSync(requestPath))return;let req;try{req=JSON.parse(fs.readFileSync(requestPath,"utf8"));}catch{return;}if(!req||typeof req.id!=="string"||req.id===this.lastId)return;if(Number.isFinite(req.expires)&&Date.now()>req.expires){try{fs.unlinkSync(requestPath);}catch{}return;}if(req.file&&!this.toFile(req.file))return;this.processing=true;this.lastId=req.id;try{fs.unlinkSync(requestPath);}catch{}
  if(req.action==="hide"){this.hide();return;}if(req.action!=="toggle"&&req.action!=="open")return;if(req.action==="toggle"&&this.visible){this.hide();return;}const file=req.file?this.toFile(req.file):this.selectedFile();await this.open(file,req);
 }catch(e){this.error=String(e);this.lastBeat=0;this.heartbeat();new obs.Notice("Canvas Overlay: "+this.error);}finally{this.processing=false;}}
 onunload(){this.closed=true;this.disposeLeaf();try{if(fs.existsSync(statusPath))fs.unlinkSync(statusPath);}catch{}}
};
