'use strict';
// Bounded ZIP reader/writer for standard non-ZIP64 .mrpack archives.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
// Keep existing memory-based download/export limits. Local imports read from disk.
const MAX = 512 * 1024 * 1024, SINGLE = 128 * 1024 * 1024;
const ARCHIVE_MAX = 2 * 1024 * 1024 * 1024;
const EXPANDED_MAX = 4 * 1024 * 1024 * 1024;
const ENTRY_MAX = 512 * 1024 * 1024;
const table = Array.from({length:256},(_,n)=>{for(let i=0;i<8;i++) n=(n&1)?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
function crc(b){let c=0xffffffff;for(const x of b)c=table[(c^x)&255]^(c>>>8);return (c^0xffffffff)>>>0;}
function safeName(n){if(typeof n!=='string'||!n||n.length>500||n.includes('\\')||n.split('/').some(s=>!s||s==='.'||s==='..'||/[<>:"|?*\x00-\x1f]/.test(s)||/[. ]$/.test(s)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s)))throw Error('Unsafe archive path: '+n);return n;}
function readZip(source){
 const memory=Buffer.isBuffer(source);
 const length=memory?source.length:source?.length;
 if(!Number.isSafeInteger(length)||length<22||length>(memory?MAX:ARCHIVE_MAX)||(!memory&&!Number.isInteger(source?.fd)))throw Error('Invalid or oversized archive');
 function read(at,n){
  if(!Number.isSafeInteger(at)||!Number.isSafeInteger(n)||at<0||n<0||at+n>length)throw Error('Invalid ZIP data range');
  if(memory)return source.subarray(at,at+n);
  const b=Buffer.allocUnsafe(n);let done=0;
  while(done<n){const got=fs.readSync(source.fd,b,done,n-done,at+done);if(!got)throw Error('Unexpected end of archive');done+=got;}
  return b;
 }
 const tailStart=Math.max(0,length-65557),tail=read(tailStart,length-tailStart);
 let e=-1;for(let i=tail.length-22;i>=0;i--){if(tail.readUInt32LE(i)===0x06054b50&&i+22+tail.readUInt16LE(i+20)===tail.length){e=i;break;}}
 if(e<0||tail.readUInt16LE(e+4)||tail.readUInt16LE(e+6))throw Error('Invalid ZIP directory');
 const count=tail.readUInt16LE(e+10),cdLength=tail.readUInt32LE(e+12),start=tail.readUInt32LE(e+16);
 if(count>20000||count!==tail.readUInt16LE(e+8)||start+cdLength!==tailStart+e||cdLength>64*1024*1024)throw Error('Unsupported ZIP archive');
 const cd=read(start,cdLength);let p=0,total=0;const entries=new Map(),seen=new Set();
 for(let i=0;i<count;i++){
  if(p+46>cd.length||cd.readUInt32LE(p)!==0x02014b50)throw Error('Invalid ZIP entry');
  const flags=cd.readUInt16LE(p+8),method=cd.readUInt16LE(p+10),check=cd.readUInt32LE(p+16),compressed=cd.readUInt32LE(p+20),size=cd.readUInt32LE(p+24),nl=cd.readUInt16LE(p+28),xl=cd.readUInt16LE(p+30),cl=cd.readUInt16LE(p+32),attr=cd.readUInt32LE(p+38),off=cd.readUInt32LE(p+42);
  if(p+46+nl+xl+cl>cd.length||flags&1||![0,8].includes(method)||size>ENTRY_MAX||compressed>ENTRY_MAX+1024*1024||(total+=size)>EXPANDED_MAX||(attr>>>16&0xf000)===0xa000||(method===0&&compressed!==size))throw Error('Unsupported or oversized ZIP entry');
  const raw=cd.subarray(p+46,p+46+nl),name=raw.toString('utf8');p+=46+nl+xl+cl;
  const directory=name.endsWith('/'),clean=safeName(directory?name.slice(0,-1):name),key=clean.toLowerCase();if(seen.has(key))throw Error('Duplicate archive entry');seen.add(key);
  if(off+30>start)throw Error('Invalid ZIP local header');
  const h=read(off,30);
  if(h.readUInt32LE(0)!==0x04034b50||h.readUInt16LE(6)!==flags||h.readUInt16LE(8)!==method)throw Error('Invalid ZIP local header');
  const ln=h.readUInt16LE(26),le=h.readUInt16LE(28),at=off+30+ln+le;
  if(at+compressed>start||!raw.equals(read(off+30,ln)))throw Error('Invalid ZIP data');
  if(directory)continue;
  if(clean==='modrinth.index.json'&&size>8*1024*1024)throw Error('Manifest too large');
  entries.set(clean,()=>{const src=read(at,compressed);const data=method===0?src:zlib.inflateRawSync(src,{maxOutputLength:Math.max(1,size)});if(data.length!==size||crc(data)!==check)throw Error('Corrupt ZIP entry');return data;});
 }
 if(p!==cd.length)throw Error('Invalid ZIP directory length');return entries;
}
function writeZip(entries){let offset=0,total=0;const local=[],central=[];if(entries.length>20000)throw Error('Too many files');for(const [name,data] of entries){safeName(name);if(data.length>SINGLE||(total+=data.length)>MAX)throw Error('Export too large');const n=Buffer.from(name),d=zlib.deflateRawSync(data),c=crc(data),h=Buffer.alloc(30),z=Buffer.alloc(46);h.writeUInt32LE(0x04034b50);h.writeUInt16LE(20,4);h.writeUInt16LE(0x800,6);h.writeUInt16LE(8,8);h.writeUInt16LE(33,12);h.writeUInt32LE(c,14);h.writeUInt32LE(d.length,18);h.writeUInt32LE(data.length,22);h.writeUInt16LE(n.length,26);z.writeUInt32LE(0x02014b50);z.writeUInt16LE(20,4);h.copy(z,6,4,30);z.writeUInt32LE(offset,42);local.push(h,n,d);central.push(z,n);offset+=h.length+n.length+d.length;}const cd=Buffer.concat(central),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);end.writeUInt32LE(cd.length,12);end.writeUInt32LE(offset,16);return Buffer.concat([...local,cd,end]);}
const depKeys={fabric:'fabric-loader',quilt:'quilt-loader',forge:'forge',neoforge:'neoforge'};
const allowedHosts=new Set(['cdn.modrinth.com','cdn-raw.modrinth.com','github.com','raw.githubusercontent.com','objects.githubusercontent.com','release-assets.githubusercontent.com','gitlab.com']);
function allowedURL(value){const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password||u.port||!allowedHosts.has(u.hostname))throw Error('Unsupported download host: '+u.hostname);return u;}
async function fetchFile(url,max,ua){let u=allowedURL(url);for(let i=0;i<6;i++){const r=await fetch(u,{redirect:'manual',headers:{'User-Agent':ua},signal:AbortSignal.timeout(120000)});if([301,302,303,307,308].includes(r.status)){await r.body?.cancel();u=allowedURL(new URL(r.headers.get('location'),u));continue;}if(!r.ok||!r.body)throw Error('Download HTTP '+r.status);const reader=r.body.getReader(),parts=[];let size=0;try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>max)throw Error('Download exceeds size limit');parts.push(Buffer.from(value));}}finally{await reader.cancel().catch(()=>{});}return Buffer.concat(parts,size);}throw Error('Too many redirects');}
function digest(b,algorithm){return crypto.createHash(algorithm).update(b).digest('hex');}
function parseManifest(entries){const get=entries.get('modrinth.index.json');if(!get)throw Error('Missing modrinth.index.json');const b=get();if(b.length>8*1024*1024)throw Error('Manifest too large');const m=JSON.parse(b.toString('utf8'));if(m.formatVersion!==1||m.game!=='minecraft'||!Array.isArray(m.files)||m.files.length>10000||!m.dependencies||typeof m.name!=='string')throw Error('Unsupported modpack manifest');const d=m.dependencies;const supported=Object.entries(depKeys).filter(([,k])=>Object.hasOwn(d,k));if(supported.length>1||Object.keys(d).some(k=>k!=='minecraft'&&!Object.values(depKeys).includes(k)))throw Error('Unsupported modpack dependencies');const loader=supported[0]?.[0]||'vanilla';const version=d.minecraft,loaderVersion=supported.length?d[supported[0][1]]:null;const valid=v=>typeof v==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9.+_-]{0,79}$/.test(v)&&!v.includes('..');if(!valid(version)||(loader!=='vanilla'&&!valid(loaderVersion)))throw Error('Invalid version');return {manifest:m,loader,version,loaderVersion};}
// Skip generated game files rather than failing an otherwise valid modpack.
// Validate the full path first, even for skipped entries. Never extract these roots.
const generatedRoots = new Set(['logs','crash-reports','versions','libraries','assets','runtime','java','natives','.fabric','.quilt','.cache','.mixin.out']);
function isGeneratedPath(n) {
 safeName(n);
 return generatedRoots.has(n.split('/')[0].toLowerCase());
}
// Do not permit archives to overwrite launcher settings, runtime files, or account data.
function gamePath(n){safeName(n);const root=n.split('/')[0].toLowerCase();if(['launcher-settings.json','accounts.enc','session.json','instances.json','versions','libraries','assets','runtime','java','natives','logs','crash-reports'].includes(root)||root.startsWith('.'))throw Error('Reserved modpack path: '+n);return n;}
async function unpack(buffer,dest,ua,progress){const entries=readZip(buffer),meta=parseManifest(entries);const seen=new Set(),refs=[];let total=0,done=0;const files=meta.manifest.files.filter(f=>f?.env?.client!=='unsupported' && !isGeneratedPath(f?.path));for(const f of files){const n=gamePath(f.path),key=n.toLowerCase();if(seen.has(key))throw Error('Duplicate modpack file: '+n);seen.add(key);if(!Number.isSafeInteger(f.fileSize)||f.fileSize<0||f.fileSize>MAX||(total+=f.fileSize)>4*1024*1024*1024||!/^([a-f0-9]{128})$/i.test(f.hashes?.sha512||'')||!/^([a-f0-9]{40})$/i.test(f.hashes?.sha1||'')||!Array.isArray(f.downloads))throw Error('Invalid file metadata: '+n);}
 for(const f of files){let data,last;for(const u of f.downloads.slice(0,8)){try{data=await fetchFile(u,f.fileSize,ua);if(data.length!==f.fileSize||digest(data,'sha512')!==f.hashes.sha512.toLowerCase()||digest(data,'sha1')!==f.hashes.sha1.toLowerCase())throw Error('Hash mismatch');last=null;break;}catch(e){last=e;data=null;}}if(!data)throw Error(f.path+': '+(last?.message||'No valid download'));const target=path.join(dest,gamePath(f.path));await fs.promises.mkdir(path.dirname(target),{recursive:true});await fs.promises.writeFile(target,data);refs.push(f);progress(++done,files.length,f.path);}
 for(const prefix of ['overrides/','client-overrides/'])for(const [name,get] of entries){if(!name.startsWith(prefix))continue;const relative=name.slice(prefix.length);if(isGeneratedPath(relative))continue;const n=gamePath(relative);const target=path.join(dest,n);await fs.promises.mkdir(path.dirname(target),{recursive:true});await fs.promises.writeFile(target,get());}
 return {...meta,refs};}
module.exports={readZip,writeZip,parseManifest,unpack,fetchFile,digest,depKeys,safeName,gamePath,allowedURL,MAX,SINGLE,ARCHIVE_MAX};