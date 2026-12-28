import {test} from 'node:test';
import assert from 'node:assert/strict';
import {episodeItemKey,episodeItems,validAirDate,validEpisodeRecord,mergeEpisodeRecord,episodeCheckDue,episodeRows,episodeNotifications,airedEpisode,nextEpisodeLabel,EPISODE_REFRESH_MS,ENDED_REFRESH_MS,EPISODE_HISTORY_MS} from '../src/episodes.js';
import {createEpisodeStore,episodeStoreFor} from '../src/episodeStore.js';
import {checkEpisodeUpdates} from '../src/episodeTracker.js';

const at=Date.parse('2026-12-04T12:00:00Z');
const item={id:'97000000-0000-4000-8000-000000000001',title:'Wild Cards',type:'TV Shows',year:'2024',group:'Liked'};
const episode=(number,airDate,extra={})=>({id:`tmdb:17:s3:e${number}`,number,season:3,name:`Episode ${number}`,airDate,airingAt:null,...extra});
const data=(episodes=[],next=null,extra={})=>({source:{provider:'tmdb',id:17},status:'ongoing',providerStatus:'Returning Series',episodes,next,...extra});
function storeFixture(){const values=new Map(),events=new EventTarget();let time=at;return {values,events,now:()=>time,advance:ms=>time+=ms,store:createEpisodeStore('local-project:admin',{storage:()=>({getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,value)}),eventTarget:events,now:()=>time})};}

test('all series participate independently of My Take/MAL watch status; films do not',()=>{
  const items=[item,{...item,id:'other',type:'K-Dramas'}, {...item,type:'Movies'}, {...item,title:'Anime',type:'Anime',malId:9,watchStatus:'Completed',group:'Disliked'}];
  assert.equal(episodeItems(items).length,2);assert.equal(episodeItemKey(items[2]),null);assert.equal(episodeItemKey(items[3]),'mal:9');
  assert.equal(episodeItemKey({...item,title:'WILD: cards!'}),episodeItemKey(item));
  assert.notEqual(episodeItemKey({...item,year:'2025'}),episodeItemKey(item));
  assert.equal(episodeItems([{title:item.title,type:item.type,year:item.year},item])[0].id,item.id,'prefer a saved detail link when a bundled duplicate exists');
});

test('date-only schedules do not claim an episode is out before its broadcast date has passed',()=>{
  assert.equal(airedEpisode(episode(1,'2026-12-03'),at),true);
  assert.equal(airedEpisode(episode(1,'2026-12-04'),at),false);
  assert.equal(airedEpisode(episode(1,'2026-12-05'),at),false);
  assert.equal(airedEpisode(episode(1,null,{airingAt:at}),at),true);
  assert.equal(airedEpisode(episode(1,null,{airingAt:at+1}),at),false);
  for(const value of ['2026-02-30','not-a-date','2026-1-01',null])assert.equal(validAirDate(value),false);
  assert.match(nextEpisodeLabel(episode(1,'2026-12-04'),at),/Airs today/);assert.match(nextEpisodeLabel(null,at),/not announced/);
});

test('the first successful check establishes a baseline without a flood of old unread episodes',()=>{
  const record=mergeEpisodeRecord(null,data([episode(1,'2026-12-02'),episode(2,'2026-12-03')],episode(3,'2026-12-05')),at);
  assert.equal(validEpisodeRecord(record),true);assert.equal(record.episodes.length,2);assert.equal(record.episodes.every(value=>value.read),true);assert.equal(record.next.number,3);
});

test('later checks catch every newly aired episode, not just the latest, without duplicates',()=>{
  const initial=mergeEpisodeRecord(null,data([episode(1,'2026-12-03')]),at);
  const next=mergeEpisodeRecord(initial,data([episode(1,'2026-12-03'),episode(2,'2026-12-04'),episode(3,'2026-12-05')]),at+2*86400000);
  assert.deepEqual(next.episodes.map(value=>[value.number,value.read]),[[3,false],[2,false],[1,true]]);
  const repeat=mergeEpisodeRecord(next,data([episode(2,'2026-12-04'),episode(3,'2026-12-05')]),at+3*86400000);
  assert.equal(repeat.episodes.length,3);assert.equal(repeat.episodes.filter(value=>!value.read).length,2);
  const oldAdded=mergeEpisodeRecord(initial,data([episode(99,'2026-12-01')]),at+86400000);assert.equal(oldAdded.episodes.find(value=>value.number===99).read,true,'new metadata for a historical episode is not a new release');
});

test('MAL schedules use exact timestamps and preserve read choices while new data arrives',()=>{
  const one=episode(1,null,{id:'anilist:1:e1',season:null,airingAt:at-1000}),two=episode(2,null,{id:'anilist:1:e2',season:null,airingAt:at+1000});
  const first=mergeEpisodeRecord(null,data([one],two,{source:{provider:'anilist',id:1}}),at);
  const next=mergeEpisodeRecord(first,data([one,two],null,{source:{provider:'anilist',id:1}}),at+2000);
  assert.equal(next.episodes[0].read,false);next.episodes[0].read=true;
  assert.equal(mergeEpisodeRecord(next,data([two],null,{source:{provider:'anilist',id:1}}),at+3000).episodes[0].read,true);
});

test('hiatuses keep following with no fabricated return date, and changed provider identity rebaselines',()=>{
  const initial=mergeEpisodeRecord(null,data(),at);assert.equal(initial.next,null);assert.equal(initial.status,'ongoing');
  const changed=mergeEpisodeRecord(initial,data([episode(2,'2026-12-05')],null,{source:{provider:'tmdb',id:99}}),at+2*86400000);
  assert.equal(changed.episodes.every(value=>value.read),true);assert.equal(changed.baselineAt,at+2*86400000);
});

test('rescheduled future episodes are not unread releases; old history is bounded to 90 days',()=>{
  const first=mergeEpisodeRecord(null,data(),at);
  const aired=mergeEpisodeRecord(first,data([episode(2,'2026-12-05')]),at+2*86400000);assert.equal(aired.episodes[0].read,false);
  const moved=mergeEpisodeRecord(aired,data([],episode(2,'2027-01-05')),at+3*86400000);assert.equal(moved.episodes.length,0);assert.equal(moved.next.airDate,'2027-01-05');
  const old=mergeEpisodeRecord(aired,data(),at+EPISODE_HISTORY_MS+3*86400000);assert.equal(old.episodes.length,0);
});

test('freshness honors ongoing/ended TTL, due broadcasts, rate-limit cooldown and explicit retry',()=>{
  const first=mergeEpisodeRecord(null,data([],episode(2,'2026-12-05')),at);
  assert.equal(episodeCheckDue(first,null,at+1000),false);assert.equal(episodeCheckDue(first,null,at+EPISODE_REFRESH_MS),true);
  assert.equal(episodeCheckDue({...first,checkedAt:at+2*86400000-1000},null,at+2*86400000),true,'a now-aired next episode overrides the six-hour cache');
  assert.equal(episodeCheckDue({...first,status:'ended',next:null},null,at+EPISODE_REFRESH_MS),false);assert.equal(episodeCheckDue({...first,status:'ended',next:null},null,at+ENDED_REFRESH_MS),true);
  assert.equal(episodeCheckDue(null,{at},at+1000),false);assert.equal(episodeCheckDue(null,{at},at+1000,true),true);assert.equal(episodeCheckDue(null,{at,retryAt:at+5000},at+1000,true),false);
});

test('storage persists read/unfollow choices without using or overwriting Auth/public caches',()=>{
  const f=storeFixture(),key=episodeItemKey(item);f.values.set('sb-project-auth-token','do not touch');f.store.save(key,()=>mergeEpisodeRecord(null,data(),at));
  f.advance(2*86400000);f.store.save(key,previous=>mergeEpisodeRecord(previous,data([episode(2,'2026-12-05')]),at+2*86400000));
  assert.equal(f.store.getSnapshot().records[key].episodes[0].read,false);
  f.store.markRead();assert.equal(f.store.getSnapshot().records[key].episodes[0].read,true);f.store.follow(key,false);assert.deepEqual(f.store.getSnapshot().muted,[key]);
  const loaded=createEpisodeStore('local-project:admin',{storage:()=>({getItem:name=>f.values.get(name)}),now:()=>at+2*86400000});assert.deepEqual(loaded.getSnapshot().muted,[key]);assert.equal(loaded.getSnapshot().records[key].episodes[0].read,true);assert.equal(f.values.get('sb-project-auth-token'),'do not touch');
  f.store.follow(key,true);assert.equal(f.store.getSnapshot().records[key],undefined,'re-follow starts a fresh baseline, not months of backlog');
});

test('multi-tab writes merge latest read choices, propagate storage events and clean up listeners',()=>{
  const f=storeFixture(),key=episodeItemKey(item);f.store.save(key,()=>mergeEpisodeRecord(null,data(),at));f.advance(2*86400000);f.store.save(key,previous=>mergeEpisodeRecord(previous,data([episode(2,'2026-12-05')]),at+2*86400000));
  const other=createEpisodeStore('local-project:admin',{storage:()=>({getItem:name=>f.values.get(name),setItem:(name,value)=>f.values.set(name,value)}),eventTarget:f.events,now:f.now});
  let changes=0;const stop=other.subscribe(()=>changes++);other.markRead();f.advance(86400000);f.store.save(key,previous=>mergeEpisodeRecord(previous,data([episode(2,'2026-12-05')]),at+3*86400000));
  assert.equal(f.store.getSnapshot().records[key].episodes[0].read,true);
  const event=new Event('storage');event.key=f.store.key;f.events.dispatchEvent(event);assert.equal(other.getSnapshot().records[key].episodes[0].read,true);assert.equal(changes,2);stop();f.events.dispatchEvent(event);assert.equal(changes,2);
});

test('blocked/corrupt storage is nonfatal, with memory operation and scoped admin isolation',()=>{
  const store=createEpisodeStore('blocked',{storage:()=>{throw new Error('blocked');}}),key=episodeItemKey(item);
  store.save(key,()=>mergeEpisodeRecord(null,data(),at));assert.equal(store.getSnapshot().persistent,false);assert.equal(store.getSnapshot().records[key].status,'ongoing');
  for(const value of ['not-json','{}',JSON.stringify({v:1,records:{bad:{status:'ongoing'}},errors:{},muted:[]})]){const bad=createEpisodeStore('bad',{storage:()=>({getItem:()=>value})});assert.deepEqual(bad.getSnapshot().records,{});}
  assert.equal(episodeStoreFor({status:'signed-out'}),null);assert.equal(episodeStoreFor({status:'signed-in',config:{supabaseUrl:'test'}}),null);
  const admin=id=>({status:'signed-in',userId:id,config:{supabaseUrl:'test'}});assert.notEqual(episodeStoreFor(admin('one')).key,episodeStoreFor(admin('two')).key);
});

test('deletion prunes only episode data; unfollow prevents in-flight results from reviving notifications',()=>{
  const f=storeFixture(),key=episodeItemKey(item);f.store.save(key,()=>mergeEpisodeRecord(null,data(),at));f.store.follow(key,false);f.store.save(key,()=>{throw new Error('must not run');});f.store.fail(key,new Error('must not persist'));
  assert.deepEqual(f.store.getSnapshot().errors,{});assert.equal(episodeNotifications(episodeRows([item],f.store.getSnapshot())).length,0);f.store.reconcile([]);assert.deepEqual(f.store.getSnapshot().records,{});assert.deepEqual(f.store.getSnapshot().muted,[]);
});

test('the scan caches successes independently, retries failed titles and skips fresh/ignored records',async()=>{
  const f=storeFixture(),second={...item,title:'Other show'},key=episodeItemKey(item);let calls=0;
  const providers={check:async(items,records,signal,report)=>{calls++;for(const value of items)report(value,value.title===item.title?data():null,value.title===item.title?null:new Error('Provider unavailable'));}};
  await checkEpisodeUpdates({items:[item,second],store:f.store,providers,now:()=>at});assert.equal(f.store.getSnapshot().records[key].status,'ongoing');assert.match(f.store.getSnapshot().errors[episodeItemKey(second)].message,/unavailable/);
  let checked;await checkEpisodeUpdates({items:[item,second],store:f.store,providers,now:()=>at+1000,onProgress:value=>checked=value.total});assert.equal(checked,0);
  f.store.follow(episodeItemKey(second),false);await checkEpisodeUpdates({items:[item,second],store:f.store,providers,now:()=>at+EPISODE_REFRESH_MS});assert.equal(calls,3);assert.equal(f.store.getSnapshot().muted.length,1);
});

test('aborted scans cannot save late results or leave an account switch showing old new episodes',async()=>{
  const f=storeFixture(),controller=new AbortController();
  const providers={check:async(items,records,signal,report)=>{controller.abort();report(items[0],data([episode(1,'2026-12-03')]),null);}};
  await checkEpisodeUpdates({items:[item],store:f.store,providers,signal:controller.signal,now:()=>at});assert.deepEqual(f.store.getSnapshot().records,{});
});

test('quota failures preserve this visit’s read/unfollow choices instead of rereading an older saved copy',()=>{
  const values=new Map(),events=new EventTarget(),key=episodeItemKey(item),other=episodeItemKey({...item,title:'Another series'}),now=()=>at+2*86400000;let quota=false;
  const storage=()=>({getItem:key=>values.get(key)||null,setItem:(key,value)=>{if(quota)throw new Error('Quota exceeded');values.set(key,value);}});
  const store=createEpisodeStore('quota',{storage,eventTarget:events,now});
  store.save(key,()=>mergeEpisodeRecord(null,data(),at));store.save(key,previous=>mergeEpisodeRecord(previous,data([episode(2,'2026-12-05')]),now()));
  const stale=values.get(store.key),stop=store.subscribe(()=>{});quota=true;
  store.markRead();store.follow(other,false);store.fail(key,new Error('Fixture provider outage'));
  assert.equal(store.getSnapshot().persistent,false);assert.equal(store.getSnapshot().records[key].episodes[0].read,true);assert.deepEqual(store.getSnapshot().muted,[other]);
  const event=new Event('storage');event.key=store.key;event.newValue=stale;events.dispatchEvent(event);
  assert.equal(store.getSnapshot().records[key].episodes[0].read,true,'a stale cross-tab snapshot must not erase unsaved choices');
  quota=false;store.save(key,previous=>mergeEpisodeRecord(previous,data([episode(2,'2026-12-05')]),now()));
  const loaded=createEpisodeStore('quota',{storage,now});assert.equal(store.getSnapshot().persistent,true);assert.equal(loaded.getSnapshot().records[key].episodes[0].read,true);assert.deepEqual(loaded.getSnapshot().muted,[other]);
  values.delete(store.key);event.newValue=null;events.dispatchEvent(event);assert.deepEqual(store.getSnapshot().records,{});stop();
});
