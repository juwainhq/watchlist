import {requestTmdb} from './tmdb.js';
import {animeEpisodeResolve,animeEpisodeSeries,animeEpisodeAiring} from './anilist.js';
import {validMalId} from './anime.js';
import {episodeItemKey,episodeTitle,episodeYear,validAirDate,utcDay,EPISODE_HISTORY_MS,validEpisode} from './episodes.js';

const positive=value=>Number.isSafeInteger(Number(value))&&Number(value)>0;
const text=(value,max=300)=>typeof value==='string'?value.trim().slice(0,max):'';
const tvStates={ 'Returning Series':'ongoing','In Production':'ongoing',Planned:'ongoing',Pilot:'ongoing',Ended:'ended',Canceled:'ended' };
const animeStates={RELEASING:'ongoing',NOT_YET_RELEASED:'ongoing',HIATUS:'ongoing',FINISHED:'ended',CANCELLED:'ended'};
function tvEpisode(node,id) {
  if(!positive(node?.episode_number)||!positive(node?.season_number)||!validAirDate(node.air_date))return null;
  return {id:`tmdb:${id}:s${node.season_number}:e${node.episode_number}`,season:Number(node.season_number),number:Number(node.episode_number),name:text(node.name),airDate:node.air_date,airingAt:null};
}
function animeEpisode(node,id) {
  if(!positive(node?.episode)||!Number.isSafeInteger(node.airingAt)||node.airingAt<=0)return null;
  return {id:`anilist:${id}:e${node.episode}`,season:null,number:Number(node.episode),name:'',airDate:null,airingAt:node.airingAt*1000};
}
export function tmdbSeasonsInWindow(seasons,at) {
  const ordered=(seasons||[]).filter(season=>positive(season.season_number)).sort((a,b)=>a.season_number-b.season_number);
  const cutoff=utcDay(at-EPISODE_HISTORY_MS),today=utcDay(at);
  return ordered.filter((season,index)=>{
    if(validAirDate(season.air_date)&&season.air_date>today)return false;
    const next=ordered[index+1];
    return !next||!validAirDate(next.air_date)||next.air_date>=cutoff;
  }).map(season=>Number(season.season_number));
}

export function createEpisodeProviders({tmdb=requestTmdb,resolveAnime=animeEpisodeResolve,animeSeries=animeEpisodeSeries,animeAiring=animeEpisodeAiring,now=Date.now,timeout=15000}={}) {
  async function tvRequest(path,params,signal) {
    signal?.throwIfAborted();
    const controller=new AbortController(),abort=()=>controller.abort(signal?.reason),timer=setTimeout(()=>controller.abort(),timeout);
    signal?.addEventListener('abort',abort,{once:true});
    try{return await tmdb(path,params,controller.signal);}
    catch(error){if(signal?.aborted)throw signal.reason;if(controller.signal.aborted)throw new Error('TMDB took too long. Saved episode updates are unchanged.');throw error;}
    finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
  }
  async function tvUpdates(item,previous,signal) {
    let id=previous?.source?.provider==='tmdb'?previous.source.id:null;
    if(!id){
      const alias={'The Office (US)':'The Office','Secret Life of My Secretary':'The Secret Life of My Secretary'};
      const name=alias[item.title]||item.title,year=episodeYear(item.year);
      const page=await tvRequest('search/tv',{query:name,include_adult:'false',language:'en-US',page:'1',...(year?{first_air_date_year:year}:{})},signal);
      if(!Array.isArray(page?.results))throw new Error('TMDB returned an unreadable series search.');
      const matches=page.results.filter(value=>positive(value.id)&&[value.name,value.original_name].some(title=>episodeTitle(title)===episodeTitle(name))&&(!year||String(value.first_air_date||'').slice(0,4)===year));
      if(matches.length!==1 || page.total_pages>1)throw new Error('No unique TV match. Check the saved title and first release year, then retry.');
      id=Number(matches[0].id);
    }
    const details=await tvRequest(`tv/${id}`,{language:'en-US'},signal);
    if(Number(details?.id)!==id||typeof details.status!=='string')throw new Error('TMDB returned incomplete series status.');
    const at=now(),status=tvStates[details.status]||'unknown',episodes=[];
    const last=tvEpisode(details.last_episode_to_air,id),next=tvEpisode(details.next_episode_to_air,id);
    if(last)episodes.push(last);
    // Finished back-catalog needs no season reads. A previously ongoing series
    // still gets its final recent episodes when the provider marks it Ended.
    if(status==='ongoing'||previous?.status==='ongoing'){
      const seasons=tmdbSeasonsInWindow(details.seasons,at);
      if(last&&!seasons.includes(last.season)&&last.airDate>=utcDay(at-EPISODE_HISTORY_MS))seasons.push(last.season);
      for(const season of seasons){
        const data=await tvRequest(`tv/${id}/season/${season}`,{language:'en-US'},signal);
        if(!Array.isArray(data?.episodes))throw new Error('TMDB returned an incomplete season schedule.');
        episodes.push(...data.episodes.map(value=>tvEpisode({...value,season_number:value.season_number??season},id)).filter(Boolean));
      }
    }
    let upcoming=next;
    if(!upcoming&&status==='ongoing'){
      const season=(details.seasons||[]).filter(value=>positive(value.season_number)&&validAirDate(value.air_date)&&value.air_date>=utcDay(at)).sort((a,b)=>a.air_date.localeCompare(b.air_date))[0];
      if(season)upcoming={id:`tmdb:${id}:season:${season.season_number}`,season:Number(season.season_number),number:1,name:'Season premiere',airDate:season.air_date,airingAt:null,seasonPremiere:true};
    }
    return {source:{provider:'tmdb',id},status,providerStatus:text(details.status,100),episodes,next:upcoming};
  }
  async function animeUpdates(items,records,signal,deliver) {
    const pending=[];
    for(const item of items){
      signal?.throwIfAborted();
      const key=episodeItemKey(item),previous=records[key];
      try{
        if(validMalId(item.malId))pending.push({item,key,malId:Number(item.malId),previous});
        else pending.push({item,key,id:previous?.source?.provider==='anilist'?previous.source.id:await resolveAnime({title:item.title,year:episodeYear(item.year)},signal),previous});
      }catch(error){if(signal?.aborted)throw signal.reason;deliver(item,null,error);}
    }
    for(const mode of ['malId','id']){
      const values=pending.filter(value=>value[mode]);
      for(let offset=0;offset<values.length;offset+=50){
        signal?.throwIfAborted();const batch=values.slice(offset,offset+50);
        try{
          const media=await animeSeries({[mode==='malId'?'malIds':'ids']:batch.map(value=>value[mode])},signal);
          const matched=batch.map(entry=>{
            const matches=media.filter(value=>value?.type==='ANIME'&&Number(value[mode==='malId'?'idMal':'id'])===entry[mode]&&validMalId(value.id));
            if(matches.length!==1){deliver(entry.item,null,new Error('AniList could not find this saved anime identity.'));return null;}
            const node=matches[0],status=node.format==='MOVIE'?'ended':animeStates[node.status]||'unknown';
            if(typeof node.status!=='string'){deliver(entry.item,null,new Error('AniList returned incomplete series status.'));return null;}
            return {...entry,node,status};
          }).filter(Boolean);
          const airing=matched.filter(entry=>entry.status==='ongoing'||entry.previous?.status==='ongoing');
          const at=now(),schedules=airing.length?await animeAiring([...new Set(airing.map(entry=>Number(entry.node.id)))],Math.floor((at-EPISODE_HISTORY_MS)/1000),Math.floor(at/1000)+1,signal):[];
          for(const entry of matched){
            const id=Number(entry.node.id);
            const episodes=schedules.filter(value=>Number(value.mediaId)===id).map(value=>animeEpisode(value,id)).filter(validEpisode);
            deliver(entry.item,{source:{provider:'anilist',id},status:entry.status,providerStatus:text(entry.node.format==='MOVIE'?'Movie · no episode schedule':entry.node.status,100),episodes,next:animeEpisode(entry.node.nextAiringEpisode,id)},null);
          }
        }catch(error){if(signal?.aborted)throw signal.reason;for(const entry of batch)deliver(entry.item,null,error);}
      }
    }
  }
  async function check(items,records,signal,deliver) {
    const reported=new Set();
    const report=(item,result,error)=>{const key=episodeItemKey(item);if(reported.has(key))return;reported.add(key);deliver(item,result,error);};
    // No unbounded burst or timer for every title. TV reads are serial; MAL
    // status checks are batched and use AniList's existing paced request queue.
    let throttled=null;
    for(const item of items.filter(item=>item.type!=='Anime')){
      signal?.throwIfAborted();
      if(throttled){report(item,null,throttled);continue;}
      try{report(item,await tvUpdates(item,records[episodeItemKey(item)],signal),null);}
      catch(error){if(signal?.aborted)throw signal.reason;if(/limit|429/i.test(error.message||''))throttled=Object.assign(error,{retryAt:Math.max(error.retryAt||0,now()+30*60*1000)});report(item,null,error);}
    }
    await animeUpdates(items.filter(item=>item.type==='Anime'),records,signal,report);
  }
  return {tvUpdates,check};
}
export const episodeProviders=createEpisodeProviders();
