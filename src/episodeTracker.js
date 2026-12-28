import {episodeItemKey,episodeItems,episodeCheckDue,mergeEpisodeRecord} from './episodes.js';

// This coordinator never has a database write path. Results are committed one
// series at a time so a failed provider/title cannot discard successful checks.
export async function checkEpisodeUpdates({items,store,providers,signal,now=Date.now,force=false,onProgress=()=>{}}) {
  signal?.throwIfAborted();
  const current=episodeItems(items);store.reconcile(current);
  const state=store.getSnapshot(),muted=new Set(state.muted);
  const due=current.filter(item=>{const key=episodeItemKey(item);return !muted.has(key)&&episodeCheckDue(state.records[key],state.errors[key],now(),force);});
  let done=0;onProgress({done,total:due.length,title:''});
  await providers.check(due,state.records,signal,(item,result,error)=>{
    if(signal?.aborted)return;
    const key=episodeItemKey(item);
    if(error)store.fail(key,error);
    else {
      try{store.save(key,previous=>mergeEpisodeRecord(previous,result,now()));}
      catch(error){store.fail(key,error);}
    }
    onProgress({done:++done,total:due.length,title:item.title});
  });
  return {checked:done,total:due.length};
}
