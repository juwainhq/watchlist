import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createEpisodeProviders,tmdbSeasonsInWindow} from '../src/episodeProviders.js';
import {createAniListClient} from '../src/anilist.js';
import {episodeItemKey} from '../src/episodes.js';

const at=Date.parse('2026-12-04T12:00:00Z'),show={title:'Wild Cards',type:'TV Shows',year:'2024'};
const rawEpisode=(season,episode,air_date)=>({season_number:season,episode_number:episode,name:'A fixture episode',air_date});
const details={id:7,status:'Returning Series',last_episode_to_air:rawEpisode(3,5,'2026-12-03'),next_episode_to_air:rawEpisode(3,6,'2026-12-05'),seasons:[{season_number:0,air_date:'2024-01-01'},{season_number:1,air_date:'2024-01-01'},{season_number:2,air_date:'2025-01-01'},{season_number:3,air_date:'2026-09-01'}]};

test('TV matching is exact by original/title name and first release year, never a movie/remake guess',async()=>{
  const calls=[];const api=createEpisodeProviders({now:()=>at,tmdb:async(path,params,signal)=>{
    assert.ok(signal);calls.push(path);
    if(path==='search/tv'){assert.equal(params.first_air_date_year,'2024');return {total_pages:1,results:[{id:8,name:'Wild Cards',first_air_date:'2025-01-01'},{id:7,name:'Wild Cards',first_air_date:'2024-01-01'}]};}
    if(path==='tv/7')return details;
    if(path==='tv/7/season/3')return {episodes:[rawEpisode(3,4,'2026-12-01'),rawEpisode(3,5,'2026-12-03'),rawEpisode(3,6,'2026-12-05')]};
    assert.fail(path);
  }});
  const result=await api.tvUpdates(show,null);assert.deepEqual(result.source,{provider:'tmdb',id:7});assert.equal(result.status,'ongoing');assert.equal(result.next.number,6);assert.equal(result.episodes.some(value=>value.number===4),true);
  assert.deepEqual(calls,['search/tv','tv/7','tv/7/season/3']);
  calls.length=0;await api.tvUpdates(show,result);assert.deepEqual(calls,['tv/7','tv/7/season/3'],'cache stable provider mapping, never search again for every visit');
});

test('ambiguous/truncated/no-match searches fail instead of linking the wrong series',async()=>{
  for(const search of [{results:[]},{results:[{id:1,name:'Wild Cards',first_air_date:'2024-01-01'},{id:2,name:'Wild Cards',first_air_date:'2024-02-01'}]},{results:[{id:1,name:'Some other title',first_air_date:'2024-01-01'}]},{results:[{id:1,name:'Wild Cards',first_air_date:'2024-01-01'}],total_pages:2}]){
    const api=createEpisodeProviders({tmdb:async()=>search});for(const year of [show.year,''])await assert.rejects(()=>api.tvUpdates({...show,year},null),/unique TV match/);
  }
});

test('season windows include cross-year/multi-season releases, exclude specials/future/old seasons',()=>{
  assert.deepEqual(tmdbSeasonsInWindow([...details.seasons,{season_number:4,air_date:'2027-01-01'}],at),[3]);
  assert.deepEqual(tmdbSeasonsInWindow([{season_number:1,air_date:'2026-10-01'},{season_number:2,air_date:'2026-11-01'},{season_number:3,air_date:'2027-01-01'}],at),[1,2]);
  assert.deepEqual(tmdbSeasonsInWindow([{season_number:1,air_date:null},{season_number:2,air_date:null}],at),[1,2],'unknown season starts must not silently skip a potentially current season');
});

test('a returning show with no date stays ongoing; a confirmed season date is not a made-up broadcast time',async()=>{
  const api=createEpisodeProviders({now:()=>at,tmdb:async()=>({...details,last_episode_to_air:null,next_episode_to_air:null,seasons:[]})});
  const result=await api.tvUpdates(show,{source:{provider:'tmdb',id:7}});assert.equal(result.status,'ongoing');assert.equal(result.next,null);
  const announced=createEpisodeProviders({now:()=>at,tmdb:async()=>({...details,last_episode_to_air:null,next_episode_to_air:null,seasons:[{season_number:4,air_date:'2027-01-01'}]})});
  const next=(await announced.tvUpdates(show,{source:{provider:'tmdb',id:7}})).next;assert.equal(next.seasonPremiere,true);assert.equal(next.airDate,'2027-01-01');assert.equal(next.airingAt,null);
});

test('finished series avoid back-catalog season work but a just-ended followed show still catches its finale',async()=>{
  let seasons=0;const api=createEpisodeProviders({now:()=>at,tmdb:async path=>path.includes('/season/')?(seasons++,{episodes:[rawEpisode(3,5,'2026-12-03')]}):{...details,status:'Ended',next_episode_to_air:null}});
  const ended=await api.tvUpdates(show,{source:{provider:'tmdb',id:7},status:'ended'});assert.equal(ended.status,'ended');assert.equal(seasons,0);
  await api.tvUpdates(show,{source:{provider:'tmdb',id:7},status:'ongoing'});assert.equal(seasons,1);
});

test('provider errors are isolated; rate limiting stops the remaining TV queue and keeps a cooldown',async()=>{
  const items=[show,{...show,title:'Other show'}];
  for(const retryAt of [undefined,at+2*60*60*1000]){
    const outcomes=[];let calls=0;
    const api=createEpisodeProviders({now:()=>at,tmdb:async()=>{calls++;throw Object.assign(new Error('TMDB’s request limit was reached.'),{retryAt});}});
    await api.check(items,{},undefined,(item,result,error)=>outcomes.push({item,result,error}));assert.equal(calls,1);assert.equal(outcomes.length,2);assert.equal(outcomes[0].error.retryAt,retryAt||at+30*60*1000);assert.equal(outcomes[1].result,null);
  }
  const bad=createEpisodeProviders({tmdb:async()=>({id:99,status:'Returning Series'})});await assert.rejects(()=>bad.tvUpdates(show,{source:{provider:'tmdb',id:7}}),/incomplete/);
});

test('large MAL libraries use batches of at most 50 and no episode requests for finished imports',async()=>{
  const items=Array.from({length:105},(_,i)=>({title:`MAL ${i+1}`,type:'Anime',malId:i+1})),batches=[],results=[];
  const api=createEpisodeProviders({animeSeries:async({malIds})=>{batches.push(malIds);return [...malIds].reverse().map(idMal=>({id:idMal+1000,idMal,type:'ANIME',status:'FINISHED',format:'TV'}));},resolveAnime:()=>assert.fail('MAL imports do not search by title'),animeAiring:()=>assert.fail('finished imports do not need schedules')});
  await api.check(items,{},undefined,(item,result,error)=>{assert.equal(error,null);assert.equal(result.source.id,item.malId+1000);results.push(result);});assert.deepEqual(batches.map(batch=>batch.length),[50,50,5]);assert.equal(results.length,105);
});

test('anime checks distinguish native/MAL IDs, resolve title-only entries, and fetch real aired timestamps',async()=>{
  const anime={title:'Alias',type:'Anime',malId:2},manual={title:'Romaji',type:'Anime',year:'1998'},results=[];
  const api=createEpisodeProviders({now:()=>at,resolveAnime:async value=>{assert.deepEqual(value,{title:'Romaji',year:'1998'});return 101;},animeSeries:async({malIds,ids})=>(malIds?[{id:102,idMal:2}]:[{id:101,idMal:99}]).map(value=>({...value,type:'ANIME',status:'RELEASING',format:'TV',nextAiringEpisode:{episode:9,airingAt:Math.floor(at/1000)+1000}})),animeAiring:async(ids,since,until)=>{assert.ok(ids.every(id=>id>100));assert.equal(until,Math.floor(at/1000)+1);assert.equal(until-since,90*86400+1);return ids.map(mediaId=>({mediaId,episode:8,airingAt:Math.floor(at/1000)-1000}));}});
  await api.check([anime,manual],{},undefined,(item,result,error)=>{assert.equal(error,null);assert.equal(result.next.airingAt,at+1000000);assert.equal(result.episodes[0].number,8);results.push(result);});assert.equal(results.length,2);
  assert.equal(results.find(value=>value.source.id===102).episodes[0].id,'anilist:102:e8');
});

test('missing anime/malformed identities are visible errors, not a false finished status',async()=>{
  const results=[],item={title:'Missing anime',type:'Anime',malId:5};const api=createEpisodeProviders({animeSeries:async()=>[]});await api.check([item],{},undefined,(_item,result,error)=>results.push({result,error}));assert.equal(results.length,1);assert.equal(results[0].result,null);assert.match(results[0].error.message,/find/);
});

test('AniList episode methods stay public/key-free and paginate schedules through the existing rate queue',async()=>{
  let clock=0;const starts=[],calls=[];const client=createAniListClient({now:()=>clock,sleep:async ms=>{clock+=ms;},fetchImpl:async(url,options)=>{
    assert.equal(url,'https://graphql.anilist.co');assert.equal(options.credentials,'omit');assert.doesNotMatch(options.body,/token|api_key|mutation/i);const body=JSON.parse(options.body);starts.push(clock);calls.push(body);
    if(body.query.includes('EpisodeSeries'))return Response.json({data:{Page:{pageInfo:{hasNextPage:false},media:[{id:101,idMal:1,type:'ANIME',status:'RELEASING'}]}}});
    assert.match(body.query,/airingSchedules\(mediaId_in: \$ids/);return Response.json({data:{Page:{pageInfo:{hasNextPage:body.variables.page===1},airingSchedules:[{id:body.variables.page,mediaId:101,episode:body.variables.page,airingAt:10+body.variables.page}]}}});
  }});
  assert.equal((await client.animeEpisodeSeries({malIds:[1]}))[0].id,101);assert.equal((await client.animeEpisodeAiring([101],1,100)).length,2);assert.deepEqual(starts,[0,2000,4000]);assert.equal(calls[2].variables.page,2);
  await assert.rejects(()=>client.animeEpisodeSeries({ids:[],malIds:[]}),/valid anime/);await assert.rejects(()=>client.animeEpisodeAiring([0],1,100),/Invalid/);
});

test('cancellation stops further TV/provider calls and never reports an aborted match as success',async()=>{
  const controller=new AbortController();let calls=0;const api=createEpisodeProviders({tmdb:async()=>{calls++;controller.abort();throw new DOMException('Cancelled','AbortError');}});
  await assert.rejects(()=>api.check([show,{...show,title:'Second'}],{},controller.signal,()=>assert.fail('no aborted report')),/abort/i);assert.equal(calls,1);
});

test('manual anime episode matching requires a unique exact title/year, including non-English aliases',async()=>{
  const build=hasNextPage=>createAniListClient({interval:0,fetchImpl:async(_url,options)=>{
    const body=JSON.parse(options.body);assert.match(body.query,/query EpisodeResolve/);assert.deepEqual(body.variables,{search:'日本語の題名'});
    return Response.json({data:{Page:{pageInfo:{hasNextPage},media:[{id:123,type:'ANIME',title:{english:'English title',native:'日本語の題名'},startDate:{year:1998}}]}}});
  }});
  assert.equal(await build(false).animeEpisodeResolve({title:'日本語の題名',year:'1998'}),123);
  await assert.rejects(()=>build(true).animeEpisodeResolve({title:'日本語の題名',year:'1998'}),/unique anime match/);
  await assert.rejects(()=>build(false).animeEpisodeResolve({title:'日本語の題名',year:'2024'}),/unique anime match/);
});
