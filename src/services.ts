// Private address data stays on this browser unless cloud sync or sharing is enabled.
export type Point = {lat:number; lng:number; accuracy?:number}
export type Place = Point & {id:string; name:string; source:'OpenStreetMap'}
export type Mode = 'server'|'supabase'|'device'
export type Saved<T> = {id:string; createdAt:string; data:T; shareToken?:string}
export type ModelExtraction = {landmarks:string[]; steps:string[]; clarification:string|null}
const prefix = 'swarmap.v1.'
const config = (import.meta as ImportMeta & {env?:Record<string,string>}).env ?? {}
const db = (config.VITE_SUPABASE_URL || '').replace(/\/$/, '')
const key = config.VITE_SUPABASE_ANON_KEY
function bytes(n:number) {
  return Array.from(crypto.getRandomValues(new Uint8Array(n)), v=>v.toString(16).padStart(2,'0')).join('')
}
function read<T>(k:string):T|null {
  const value = localStorage.getItem(prefix+k)
  return value ? JSON.parse(value) : null
}
function write(k:string,data:unknown) {localStorage.setItem(prefix+k,JSON.stringify(data))}
function saved<T>(id:string) {
  const a=read<Saved<T>>('address.'+id)
  if(!a) throw new Error('This private address is unavailable on this device.')
  return a
}
export function listAddresses<T>():Saved<T>[] {
  return Object.keys(localStorage).filter(k=>k.startsWith(prefix+'address.')).flatMap(k=>{
    try {return [JSON.parse(localStorage.getItem(k)!) as Saved<T>]} catch {return []}
  }).sort((a,b)=>b.createdAt.localeCompare(a.createdAt))
}
type Auth = {access_token:string; refresh_token:string; expires_at:number}
let pendingAuth:Promise<Auth>|undefined
async function session():Promise<Auth> {
  const existing=read<Auth>('auth')
  if(existing && existing.expires_at>Date.now()/1000+60) return existing
  if(!pendingAuth) pendingAuth=(async()=>{
    const r=await fetch(db+'/auth/v1/'+(existing?'token?grant_type=refresh_token':'signup'),{
      method:'POST',headers:{apikey:key,'Content-Type':'application/json'},
      body:JSON.stringify(existing?{refresh_token:existing.refresh_token}:{data:{}})
    })
    if(!r.ok) throw new Error('Cloud sign-in failed. Check Supabase anonymous authentication.')
    const result=await r.json()
    if(!result.access_token) throw new Error('Cloud session unavailable.')
    const auth:Auth={...result,expires_at:result.expires_at??Date.now()/1000+result.expires_in}
    write('auth',auth)
    return auth
  })().finally(()=>{pendingAuth=undefined})
  return pendingAuth
}
async function rpc(name:string,body:unknown,owner=true) {
  const headers:Record<string,string>={apikey:key,'Content-Type':'application/json'}
  if(owner) headers.Authorization='Bearer '+(await session()).access_token
  const r=await fetch(db+'/rest/v1/rpc/'+name,{method:'POST',headers,body:JSON.stringify(body),cache:'no-store'})
  if(!r.ok) throw new Error(owner?'Cloud operation failed. Reconnect and retry.':'This link has expired or was revoked.')
  return r.status===204?null:r.json()
}
export async function saveAddress<T>(data:T):Promise<Saved<T>> {
  let id:string
  do {
    const n=(crypto.getRandomValues(new Uint32Array(1))[0]%100000000).toString().padStart(8,'0')
    id='SW-'+n.slice(0,4)+'-'+n.slice(4)
  } while(read('address.'+id))
  const record={id,createdAt:new Date().toISOString(),data}
  if(db && key) await rpc('sw_save',{p_id:id,p_route:data})
  write('address.'+id,record)
  return record
}
export async function sharingMode():Promise<Mode>{
  if(db && key) return 'supabase'
  try {
    const r=await fetch('/api/status',{signal:AbortSignal.timeout(2500),cache:'no-store'})
    if(r.ok && (await r.json()).service==='swarmap') return 'server'
  } catch { /* Static deployments support device-local previews. */ }
  return 'device'
}
function safeRoute(data:unknown) {
  if(!data || typeof data!=='object') throw new Error('Invalid address.')
  const route = data as Record<string,unknown>
  return {lang:route.lang,stage:'confirmed',demo:!!route.demo,prompt:'',transcript:[],
    nodes:route.nodes,edges:route.edges,steps:route.steps}
}
export async function shareAddress(id:string):Promise<string> {
  const record=saved<unknown>(id)
  const mode=record.shareToken ? tokenMode(record.shareToken) : await sharingMode()
  const token=record.shareToken || ({device:'d',supabase:'c',server:'s'}[mode]+'-'+bytes(24))
  // Reserve credentials before the request. A retry can recover a lost response.
  const candidate=read<{token:string;secret:string}>('grant.'+id) || {token,secret:bytes(32)}
  write('grant.'+id,candidate)
  const grant=candidate.token
  const activeMode=tokenMode(grant)
  if(activeMode==='server') {
    const r=await fetch('/api/share/'+grant,{method:'PUT',headers:{'Content-Type':'application/json',Authorization:'Bearer '+candidate.secret},body:JSON.stringify(safeRoute(record.data))})
    if(!r.ok) throw new Error('Unable to create a share link. Reconnect and retry.')
  } else if(activeMode==='supabase') await rpc('sw_share',{p_id:id,p_token:grant})
  write('address.'+id,{...record,shareToken:grant})
  const url=new URL(location.href)
  url.search='';url.hash='';url.searchParams.set('share',grant)
  return url.href
}
function tokenMode(token:string):Mode {
  if(!/^[dcs]-[a-f0-9]{48}$/.test(token)) throw new Error('This is not a valid SwarMap link.')
  return token[0]==='d'?'device':token[0]==='s'?'server':'supabase'
}
export async function openShared<T>(input:string):Promise<T> {
  const token=input.startsWith('http')?new URL(input).searchParams.get('share')||'':input
  const mode=tokenMode(token)
  let route
  if(mode==='supabase' && db && key) route=await rpc('sw_open',{p_token:token},false)
  if(mode==='server') {
    const r=await fetch('/api/share/'+token,{cache:'no-store'})
    if(r.ok && r.headers.get('content-type')?.includes('application/json')) route=await r.json()
  }
  if(mode==='device'){
    const a=listAddresses<T>().find(a=>a.shareToken===token)
    if(a) route=safeRoute(a.data)
    else throw new Error('This preview link works only in the browser where it was created, while sharing is enabled.')
  }
  if(!route) throw new Error('This shared address is unavailable or has been revoked.')
  return route as T
}
export async function revokeAddress(id:string):Promise<void> {
  const record=saved<unknown>(id)
  const grant=read<{token:string;secret:string}>('grant.'+id)
  const token=record.shareToken || grant?.token
  if(!token) return
  const mode=tokenMode(token)
  if(mode==='server') {
    const r=await fetch('/api/share/'+token,{method:'DELETE',headers:{Authorization:'Bearer '+(grant?.secret??'')}})
    if(!r.ok && r.status!==404) throw new Error('Revocation needs a connection to the sharing server.')
  } else if(mode==='supabase') await rpc('sw_revoke',{p_id:id})
  delete record.shareToken
  write('address.'+id,record)
  localStorage.removeItem(prefix+'grant.'+id)
}
export async function deleteAddress(id:string){
  await revokeAddress(id)
  if(db && key) await rpc('sw_delete',{p_id:id})
  localStorage.removeItem(prefix+'address.'+id)
}
export function findSavedAddress<T>(spoken:string):Saved<T>|undefined{
  const digits=['zero one two three four five six seven eight nine','शून्य एक दो तीन चार पांच छह सात आठ नौ','ಸೊನ್ನೆ ಒಂದು ಎರಡು ಮೂರು ನಾಲ್ಕು ಐದು ಆರು ಏಳು ಎಂಟು ಒಂಬತ್ತು']
  let normalized=spoken.toLowerCase()
  for(const alphabet of ['०१२३४५६७८९','೦೧೨೩೪೫೬೭೮೯']) Array.from(alphabet).forEach((v,i)=>{normalized=normalized.replaceAll(v,String(i))})
  normalized=normalized.split(/[\s,.\-]+/).map(word=>{
    for(const language of digits){const i=language.split(' ').indexOf(word);if(i>=0)return i}
    return word
  }).join('').replace(/\D/g,'')
  return normalized.length===8?listAddresses<T>().find(a=>a.id.replace(/\D/g,'')===normalized):undefined
}
export function getPosition():Promise<Point>{
  return new Promise((resolve,reject)=>{
    if(!navigator.geolocation) {reject(new Error('GPS unavailable. Describe a starting landmark.'));return}
    navigator.geolocation.getCurrentPosition(p=>resolve({lat:p.coords.latitude,lng:p.coords.longitude,accuracy:p.coords.accuracy}),
      ()=>reject(new Error('Location unavailable. Describe a known starting landmark.')),
      {enableHighAccuracy:true,maximumAge:0,timeout:15000})
  })
}
export async function findLandmarks(name:string,near?:Point):Promise<Place[]>{
  const q=new URLSearchParams({q:name})
  if(near){q.set('lat',String(near.lat));q.set('lng',String(near.lng))}
  const r=await fetch('/api/places?'+q,{signal:AbortSignal.timeout(12000)})
  if(!r.ok || !r.headers.get('content-type')?.includes('application/json')) throw new Error('Live landmark lookup is unavailable. Use a known landmark or check at the spot with GPS.')
  return r.json()
}
export async function contributeLandmark(name:string,position:Point,consent:boolean) {
  if(!consent)throw new Error('Consent is required before contributing a public landmark.')
  const {accuracy,lat,lng}=position
  if(!name.trim() || accuracy===undefined || !Number.isFinite(accuracy) || accuracy<0 || accuracy>100 ||
    !Number.isFinite(lat) || Math.abs(lat)>90 || !Number.isFinite(lng) || Math.abs(lng)>180) {
    throw new Error('A named public place and a GPS observation within 100 metres are required.')
  }
  const entry={name:name.trim().slice(0,160),...position,verification:'gps-observed',consent:true,observedAt:new Date().toISOString()}
  const mode=await sharingMode()
  if(mode==='supabase') await rpc('sw_contribute',{p_observation:entry})
  if(mode==='server') {
    const r=await fetch('/api/observations',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(entry)})
    if(!r.ok) throw new Error('The landmark observation could not be submitted for review.')
  }
  const observation={...entry,status:mode==='device'?'local-only':'pending-review'}
  write('observation.'+bytes(12),observation)
  return observation
}
export async function extractOnline(text:string,language:string):Promise<ModelExtraction|null>{
  try{
    const r=await fetch('/api/extract',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text,language}),signal:AbortSignal.timeout(9000)})
    if(!r.ok || !r.headers.get('content-type')?.includes('application/json')) return null
    const result=await r.json()
    return Array.isArray(result.landmarks)&&Array.isArray(result.steps)?result:null
  }catch{return null}
}
