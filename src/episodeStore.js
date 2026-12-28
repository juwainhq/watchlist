import {validEpisodeRecord,episodeItemKey} from './episodes.js';

const VERSION=1,MAX_BYTES=5_000_000;
const empty=()=>({records:{},errors:{},muted:[]});
function decoded(raw,at) {
  if(!raw||raw.length>MAX_BYTES)return null;
  try{
    const value=JSON.parse(raw);
    if(value?.v!==VERSION||!value.records||!value.errors||!Array.isArray(value.muted)||value.muted.length>10000)return null;
    const keyValid=key=>typeof key==='string'&&key.length<=500;
    const records=Object.fromEntries(Object.entries(value.records).filter(([key,record])=>keyValid(key)&&validEpisodeRecord(record)&&record.checkedAt<=at+60000&&record.baselineAt<=record.checkedAt));
    const errors=Object.fromEntries(Object.entries(value.errors).filter(([key,error])=>keyValid(key)&&typeof error?.message==='string'&&error.message.length<=500&&Number.isFinite(error.at)&&error.at<=at+60000&&(!error.retryAt||Number.isFinite(error.retryAt))));
    if(Object.keys(records).length>10000||Object.keys(errors).length>10000)return null;
    return {records,errors,muted:[...new Set(value.muted.filter(keyValid))]};
  }catch{return null;}
}

// Separate from public-data/Auth caches. Only episode schedules and this
// browser's read/unfollow choices, scoped to project + verified admin UUID.
export function createEpisodeStore(scope,{storage=()=>globalThis.window?.localStorage,eventTarget=globalThis.window,now=Date.now}={}) {
  const key=`watchlist:episodes:v1:${encodeURIComponent(scope)}`,listeners=new Set();
  let persistent=true,unsaved=false,state;
  function read(){try{const target=storage();if(!target){persistent=false;return null;}return decoded(target.getItem(key),now());}catch{persistent=false;return null;}}
  state={...(read()||empty()),persistent};
  const emit=()=>{for(const listener of listeners)listener();};
  function update(change){
    // After a quota/write failure, the saved copy is older than this visit's
    // choices. Keep memory authoritative until a complete write succeeds.
    const latest=unsaved?state:read()||state,next=change(latest);
    if(!next)return;
    try{const target=storage();if(!target)throw new Error('Storage unavailable');target.setItem(key,JSON.stringify({v:VERSION,records:next.records,errors:next.errors,muted:next.muted}));persistent=true;unsaved=false;}catch{persistent=false;unsaved=true;}
    state={...next,persistent};emit();
  }
  function storageChanged(event){
    if(event.key!==key && event.key!==null)return;
    if(unsaved&&event.newValue!==null)return;
    unsaved=false;state={...(read()||empty()),persistent};emit();
  }
  return {
    key,
    getSnapshot:()=>state,
    subscribe(listener){if(!listeners.size)eventTarget?.addEventListener('storage',storageChanged);listeners.add(listener);return ()=>{listeners.delete(listener);if(!listeners.size)eventTarget?.removeEventListener('storage',storageChanged);};},
    reconcile(items){
      const keys=new Set(items.map(episodeItemKey).filter(Boolean));
      const stale=Object.keys(state.records).some(key=>!keys.has(key))||Object.keys(state.errors).some(key=>!keys.has(key))||state.muted.some(key=>!keys.has(key));
      if(stale)update(value=>({records:Object.fromEntries(Object.entries(value.records).filter(([key])=>keys.has(key))),errors:Object.fromEntries(Object.entries(value.errors).filter(([key])=>keys.has(key))),muted:value.muted.filter(key=>keys.has(key))}));
    },
    save(key,makeRecord){update(value=>{if(value.muted.includes(key))return null;const record=makeRecord(value.records[key]);if(!validEpisodeRecord(record))throw new Error('Episode provider returned incomplete schedule data.');const errors={...value.errors};delete errors[key];return {...value,records:{...value.records,[key]:record},errors};});},
    fail(key,error){update(value=>value.muted.includes(key)?null:{...value,errors:{...value.errors,[key]:{message:String(error.message||'Could not check this series.').slice(0,500),at:now(),...(Number.isFinite(error.retryAt)?{retryAt:error.retryAt}:{})}}});},
    follow(key,following){update(value=>{
      const muted=new Set(value.muted),records={...value.records},errors={...value.errors};
      if(following){muted.delete(key);delete records[key];delete errors[key];}else muted.add(key);
      return {...value,records,errors,muted:[...muted]};
    });},
    markRead(ids){const selected=ids?new Set(ids):null;update(value=>({...value,records:Object.fromEntries(Object.entries(value.records).map(([key,record])=>[key,{...record,episodes:record.episodes.map(episode=>!selected||selected.has(episode.id)?{...episode,read:true}:episode)}]))}));},
  };
}
const stores=new Map();
export function episodeStoreFor(admin) {
  if(admin?.status!=='signed-in'||!admin.userId||!admin.config?.supabaseUrl)return null;
  const scope=`${admin.config.supabaseUrl}:${admin.userId}`;
  if(!stores.has(scope))stores.set(scope,createEpisodeStore(scope));
  return stores.get(scope);
}
