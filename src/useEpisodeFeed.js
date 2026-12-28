import {useCallback,useEffect,useMemo,useRef,useState,useSyncExternalStore} from 'react';
import {episodeStoreFor} from './episodeStore.js';
import {episodeItems,episodeItemKey,episodeRows,episodeNotifications} from './episodes.js';
import {episodeProviders} from './episodeProviders.js';
import {checkEpisodeUpdates} from './episodeTracker.js';

const empty={records:{},errors:{},muted:[],persistent:true};
const noop=()=>()=>{},emptySnapshot=()=>empty;
export function useEpisodeFeed({admin,items,ready,immediate=false}) {
  const store=useMemo(()=>episodeStoreFor(admin),[admin?.status,admin?.userId,admin?.config?.supabaseUrl]);
  const state=useSyncExternalStore(store?.subscribe||noop,store?.getSnapshot||emptySnapshot);
  const [progress,setProgress]=useState(null),[error,setError]=useState('');
  const candidates=useMemo(()=>episodeItems(items),[items]),itemsRef=useRef(candidates),runRef=useRef(null);
  itemsRef.current=candidates;
  const identity=candidates.map(episodeItemKey).sort().join('\n');
  useEffect(()=>{
    if(!store||!ready)return;
    let live=true,running=false,controller=null,again=false,forceAgain=false;
    const run=async(force=false)=>{
      if(!live||document.hidden)return;
      if(running){again=true;forceAgain=forceAgain||force;return;}
      if(globalThis.navigator?.onLine===false){setError('You’re offline. Previously checked schedules are shown.');return;}
      running=true;controller=new AbortController();setError('');
      try{await checkEpisodeUpdates({items:itemsRef.current,store,providers:episodeProviders,signal:controller.signal,force,onProgress:value=>{if(live)setProgress(value.total?value:null);}});}
      catch(error){if(live&&!controller.signal.aborted)setError(error.message||'Episode updates are temporarily unavailable.');}
      finally{running=false;if(live){setProgress(null);if(again){again=false;const nextForce=forceAgain;forceAgain=false;run(nextForce);}}}
    };
    runRef.current=run;
    store.reconcile(itemsRef.current);
    // Give the collection/visible posters first priority. No new provider work
    // for visitors, unverified accounts, cached-only or failed collection reads.
    const first=setTimeout(()=>run(),immediate?0:2000),interval=setInterval(()=>run(),60*1000);
    const focus=()=>run(),visible=()=>{if(document.hidden)controller?.abort();else run();};
    window.addEventListener('focus',focus);window.addEventListener('online',focus);document.addEventListener('visibilitychange',visible);
    return ()=>{live=false;runRef.current=null;clearTimeout(first);clearInterval(interval);controller?.abort();window.removeEventListener('focus',focus);window.removeEventListener('online',focus);document.removeEventListener('visibilitychange',visible);};
  },[store,ready,identity,immediate]);
  const rows=useMemo(()=>episodeRows(candidates,state),[candidates,state]);
  const notifications=useMemo(()=>episodeNotifications(rows),[rows]);
  const refresh=useCallback(()=>runRef.current?.(true),[]);
  const follow=useCallback((key,value)=>{store?.follow(key,value);if(value)runRef.current?.();},[store]);
  return {state,rows,notifications,unread:notifications.filter(episode=>!episode.read).length,progress,error,refresh,follow,markRead:store?.markRead||(()=>{})};
}
