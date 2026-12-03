'use strict';
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const {spawn, execFile} = require('child_process');
const {promisify} = require('util');
const exec = promisify(execFile);
const {readZip} = require('./mrpack.js');
const BASE = 'https://maven.neoforged.net/releases/net/neoforged/';
const UA = 'custom-minecraft-launcher/1.4.1';
const exists = p => fs.existsSync(p);
const json = p => JSON.parse(fs.readFileSync(p,'utf8'));
function write(p, data) { fs.mkdirSync(path.dirname(p),{recursive:true}); fs.writeFileSync(p,JSON.stringify(data,null,2)); }
function filePath(root, rel) {
  if(typeof rel!=='string'||!rel||rel.split('/').some(s=>!s||s==='.'||s==='..'||/[\\:\x00-\x1f]/.test(s))) throw Error('Invalid runtime file path');
  return path.join(root,...rel.split('/'));
}
function info(mc) {
  if(mc==='1.20.1') return {artifact:'forge',prefix:'1.20.1-',pattern:/^1\.20\.1-47\.1\.\d+(?:-beta)?$/};
  let m=/^1\.(20|21)(?:\.(\d+))?$/.exec(mc);
  if(m && (m[1]==='21'||Number(m[2])>=2)) return {artifact:'neoforge',prefix:`${m[1]}.${Number(m[2]||0)}.`,pattern:new RegExp(`^${m[1]}\\.${Number(m[2]||0)}\\.\\d+(?:-beta)?$`)};
  m=/^(\d{2})\.(\d+)(?:\.(\d+))?$/.exec(mc);
  if(m&&Number(m[1])>=26) return {artifact:'neoforge',prefix:`${m[1]}.${m[2]}.${Number(m[3]||0)}.`,pattern:new RegExp(`^${m[1]}\\.${m[2]}\\.${Number(m[3]||0)}\\.\\d+(?:-beta)?$`)};
  throw Error('NeoForge is unavailable for Minecraft '+mc);
}
async function request(url) {const u=new URL(url);if(u.protocol!=='https:'||u.username||u.password)throw Error('Invalid runtime download URL');const r=await fetch(u,{headers:{'User-Agent':UA},signal:AbortSignal.timeout(180000)});if(!r.ok||!r.body)throw Error('HTTP '+r.status+' — '+u.hostname);return r;}
async function text(url){return (await request(url)).text();}
async function metadata(mc,pinned) {
  const spec=info(mc);
  if(pinned){let v=String(pinned);if(mc==='1.20.1'&&!v.startsWith(spec.prefix))v=spec.prefix+v;if(!spec.pattern.test(v))throw Error('NeoForge '+pinned+' is incompatible with Minecraft '+mc);return {...spec,version:v};}
  const xml=await text(BASE+spec.artifact+'/maven-metadata.xml');
  const versions=[...xml.matchAll(/<version>([^<]+)<\/version>/g)].map(x=>x[1]).filter(x=>spec.pattern.test(x)).sort((a,b)=>a.localeCompare(b,'en',{numeric:true}));
  const version=versions.filter(v=>!v.endsWith('-beta')).at(-1)||versions.at(-1);
  if(!version)throw Error('No NeoForge release found for '+mc);return {...spec,version};
}
const pin = (mc,version) => mc==='1.20.1'?version.replace(/^1\.20\.1-/,''):version;
async function getLoaderVersion(mc,pinned){return pin(mc,(await metadata(mc,pinned)).version);}
async function hashFile(file,algorithm='sha1'){const hash=crypto.createHash(algorithm);for await(const chunk of fs.createReadStream(file))hash.update(chunk);return hash.digest('hex');}
async function download(url,file,sha1,size,algorithm='sha1'){
  const valid=async()=>{try{const st=await fsp.stat(file);return st.isFile()&&st.size>0&&(size==null||st.size===size)&&(!sha1||await hashFile(file,algorithm)===sha1.toLowerCase());}catch{return false;}};
  if(await valid())return;
  if(!url)throw Error('Missing generated NeoForge library: '+path.basename(file));
  const temp=file+'.part-'+crypto.randomUUID();await fsp.mkdir(path.dirname(file),{recursive:true});
  try{const r=await request(url),h=crypto.createHash(algorithm),handle=await fsp.open(temp,'wx');let bytes=0;try{for await(const chunk of r.body){bytes+=chunk.length;if(bytes>(size??512*1024*1024))throw Error('Runtime download too large');h.update(chunk);await handle.writeFile(chunk);}}finally{await handle.close();}if(!bytes||(size!=null&&bytes!==size)||(sha1&&h.digest('hex')!==sha1.toLowerCase()))throw Error('Runtime checksum mismatch: '+path.basename(file));await fsp.rename(temp,file);}finally{await fsp.rm(temp,{force:true}).catch(()=>{});}
}
function libraryKey(name){const [g,a,,c='']=name.split('@')[0].split(':');return `${g}:${a}:${c}:${name.split('@')[1]||'jar'}`;}
function merge(parent,child){const seen=new Set();const libraries=[...(child.libraries||[]),...(parent.libraries||[])].filter(l=>{const key=libraryKey(l.name);if(seen.has(key))return false;seen.add(key);return true;});return {...parent,...child,libraries,arguments:{game:[...(parent.arguments?.game||[]),...(child.arguments?.game||[])],jvm:[...(parent.arguments?.jvm||[]),...(child.arguments?.jvm||[])]}};}
function allowed(rules,platform=process.platform,arch=process.arch){if(!rules)return true;let result=false;const os={win32:'windows',linux:'linux',darwin:'osx'}[platform];for(const rule of rules){if(rule.os?.name&&rule.os.name!==os)continue;if(rule.os?.arch&&!([arch,arch==='x64'?'amd64':arch==='ia32'?'x86':arch==='arm64'?'aarch64':arch].includes(rule.os.arch)))continue;if(rule.os?.version&&!new RegExp(rule.os.version).test(require('os').release()))continue;if(rule.features&&Object.values(rule.features).some(v=>v!==false))continue;result=rule.action==='allow';}return result;}
function flatten(args){return args.flatMap(a=>typeof a==='string'?[a]:allowed(a.rules)?(Array.isArray(a.value)?a.value:[a.value]):[]);}
function artifact(l){const d=l.downloads?.artifact;if(d)return d;const [coordinate,ext='jar']=l.name.split('@');const [g,a,v,c]=coordinate.split(':');const rel=`${g.replace(/\./g,'/')}/${a}/${v}/${a}-${v}${c?'-'+c:''}.${ext}`;return {path:rel,url:(l.url||'https://libraries.minecraft.net/').replace(/\/?$/,'/')+rel};}
async function pool(items,n,fn){let cursor=0;let failure;await Promise.all(Array.from({length:Math.min(n,items.length)},async()=>{while(!failure){const i=cursor++;if(i>=items.length)return;try{await fn(items[i]);}catch(e){failure=e;}}}));if(failure)throw failure;}
async function prepare({root,mc,pinned,java,vanilla,progress}){
 const spec=await metadata(mc,pinned);const version=pin(mc,spec.version),filename=`${spec.artifact}-${spec.version}-installer.jar`,url=BASE+`${spec.artifact}/${spec.version}/${filename}`;
 const jar=path.join(root,'installers','neoforge',filename),dir=path.join(root,'versions',mc),client=path.join(dir,mc+'.jar');
 await download(vanilla.downloads.client.url,client,vanilla.downloads.client.sha1,vanilla.downloads.client.size);write(path.join(dir,mc+'.json'),vanilla);
 const key=spec.artifact+'-'+spec.version,marker=path.join(root,'installers','neoforge',key+'.installed.json');
 let profile;try{const record=json(marker);const p=filePath(path.join(root,'versions'),record.id+'/'+record.id+'.json');const candidate=json(p);if(candidate.inheritsFrom===mc&&candidate.id===record.id&&candidate.mainClass&&candidate.libraries.every(l=>!allowed(l.rules)||exists(filePath(path.join(root,'libraries'),artifact(l).path))))profile=candidate;}catch{}
 if(!profile){progress(5,'NeoForge');const sha=(await text(url+'.sha1')).trim().split(/\s+/)[0];if(!/^[a-f0-9]{40}$/i.test(sha))throw Error('Invalid NeoForge installer checksum');await download(url,jar,sha);
  const entry=readZip(await fsp.readFile(jar)).get('version.json');if(!entry)throw Error('NeoForge version profile missing');const expected=JSON.parse(entry().toString('utf8'));if(expected.inheritsFrom!==mc||!expected.id||!/^[a-zA-Z0-9._+-]+$/.test(expected.id)||!expected.mainClass)throw Error('NeoForge installer version mismatch');
  const launcherProfiles=path.join(root,'launcher_profiles.json');if(!exists(launcherProfiles))write(launcherProfiles,{profiles:{},settings:{},version:3});
  progress(15,'NeoForge installer');const log=path.join(root,'installers','neoforge',key+'.log');try{const result=await exec(java,['-Djava.awt.headless=true','-jar',jar,'--installClient',root],{cwd:path.dirname(jar),timeout:900000,maxBuffer:32*1024*1024,windowsHide:true});await fsp.writeFile(log,result.stdout+'\n'+result.stderr);}catch(e){await fsp.writeFile(log,String(e.stdout||'')+'\n'+String(e.stderr||'')+'\n'+e.message).catch(()=>{});throw Error('NeoForge installer failed. Log: '+log);}
  profile=json(filePath(path.join(root,'versions'),expected.id+'/'+expected.id+'.json'));if(profile.id!==expected.id||profile.inheritsFrom!==mc||profile.mainClass!==expected.mainClass)throw Error('NeoForge installation incomplete');
  // Mark only after all runtime libraries have been verified below.
 }
 return {version,profile,marker,client};
}
async function launch({root,gameDir,mc,pinned,java,vanilla,authorization,ram,progress,onData,onClose,onVersion}){
 const prepared=await prepare({root,mc,pinned,java,vanilla,progress});const p=merge(vanilla,prepared.profile);const libRoot=path.join(root,'libraries'),nativeRoot=path.join(root,'natives','instances',path.basename(gameDir),prepared.profile.id);await fsp.mkdir(nativeRoot,{recursive:true});
 const libs=p.libraries.filter(l=>allowed(l.rules)),classes=[],jobs=[];for(const lib of libs){const d=artifact(lib);const target=filePath(libRoot,d.path);classes.push(target);jobs.push(()=>download(d.url,target,d.sha1,d.size));const os={win32:'windows',darwin:'osx',linux:'linux'}[process.platform];const classifier=lib.natives?.[os]?.replace('${arch}',process.arch==='ia32'?'32':'64');const n=classifier&&lib.downloads?.classifiers?.[classifier];if(n){const f=filePath(libRoot,n.path);jobs.push(async()=>{await download(n.url,f,n.sha1,n.size);for(const [name,get] of readZip(await fsp.readFile(f))){if((lib.extract?.exclude||['META-INF/']).some(s=>name.startsWith(s)))continue;if(!/\.(dll|so|dylib|jnilib)$/i.test(name))continue;await fsp.writeFile(path.join(nativeRoot,path.basename(name)),get());}});}}
 let done=0;await pool(jobs,6,async job=>{await job();progress(25+Math.floor(++done/jobs.length*35),'NeoForge libraries');});write(prepared.marker,{id:prepared.profile.id});onVersion(prepared.version);
 const assets=path.join(root,'assets'),indexPath=filePath(path.join(assets,'indexes'),vanilla.assetIndex.id+'.json');await download(vanilla.assetIndex.url,indexPath,vanilla.assetIndex.sha1,vanilla.assetIndex.size);const objects=Object.values(json(indexPath).objects);done=0;await pool(objects,12,async a=>{if(!/^[a-f0-9]{40}$/.test(a.hash))throw Error('Invalid asset hash');const rel=a.hash.slice(0,2)+'/'+a.hash;await download('https://resources.download.minecraft.net/'+rel,filePath(path.join(assets,'objects'),rel),a.hash,a.size);if(++done%20===0||done===objects.length)progress(60+Math.floor(done/objects.length*39),'assets');});
 const auth=await authorization;const vars={auth_player_name:auth.name,auth_uuid:auth.uuid,auth_access_token:auth.access_token,auth_session:auth.access_token,auth_xuid:auth.meta?.xuid||'',clientid:auth.meta?.clientId||auth.client_token||'',user_type:auth.meta?.type||'msa',user_properties:typeof auth.user_properties==='string'?auth.user_properties:JSON.stringify(auth.user_properties||{}),version_name:mc,version_type:'release',game_directory:gameDir,assets_root:assets,assets_index_name:vanilla.assetIndex.id,game_assets:assets,natives_directory:nativeRoot,launcher_name:'custom-launcher',launcher_version:'1.4.1',library_directory:libRoot,classpath_separator:path.delimiter,classpath:[...new Set([...classes,prepared.client])].join(path.delimiter),resolution_width:'854',resolution_height:'480'};
 const sub=s=>String(s).replace(/\$\{([^}]+)\}/g,(_,k)=>{if(vars[k]===undefined)throw Error('Unsupported NeoForge launch variable: '+k);return vars[k];});
 const jvm=flatten(p.arguments.jvm).map(sub),game=flatten(p.arguments.game).map(sub);if(!jvm.includes('-cp')&&!jvm.includes('-classpath')&&!jvm.includes('--class-path'))jvm.push('-cp',vars.classpath);
 const logging=vanilla.logging?.client;if(logging?.file&&logging.argument){const f=filePath(path.join(assets,'log_configs'),logging.file.id);await download(logging.file.url,f,logging.file.sha1,logging.file.size);jvm.push(logging.argument.replace('${path}',f));}
 const args=[`-Xmx${ram}G`,`-Xms${Math.min(2,ram)}G`,...jvm,p.mainClass,...game];await fsp.mkdir(gameDir,{recursive:true});let argFile=null;let spawnArgs=args;if(process.platform==='win32'&&args.join(' ').length>22000){const dir=await fsp.mkdtemp(path.join(root,'neo-args-'));argFile=path.join(dir,'args.txt');await fsp.writeFile(argFile,args.map(a=>'"'+a.replace(/\\/g,'\\\\').replace(/"/g,'\\"').replace(/\r/g,'\\r').replace(/\n/g,'\\n')+'"').join('\n'),{mode:0o600});spawnArgs=['@'+argFile];}
 const cleanup=()=>{if(argFile)fsp.rm(path.dirname(argFile),{recursive:true,force:true}).catch(()=>{});};
 const proc=spawn(java,spawnArgs,{cwd:gameDir,windowsHide:true});proc.stdout.on('data',d=>onData(d.toString()));proc.stderr.on('data',d=>onData(d.toString()));proc.once('close',code=>{cleanup();onClose(code);});try{await new Promise((resolve,reject)=>{proc.once('spawn',resolve);proc.once('error',reject);});}catch(e){cleanup();throw e;}progress(100,'NeoForge');return proc;
}
module.exports={launch,getLoaderVersion,info,merge,allowed,flatten,artifact,metadata};