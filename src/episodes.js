import {validMalId} from './anime.js';

export const EPISODE_REFRESH_MS = 6 * 60 * 60 * 1000;
export const ENDED_REFRESH_MS = 7 * 24 * 60 * 60 * 1000;
export const EPISODE_RETRY_MS = 30 * 60 * 1000;
export const EPISODE_HISTORY_MS = 90 * 24 * 60 * 60 * 1000;
export const episodeTitle = value => typeof value === 'string' ? value.normalize('NFKC').toLowerCase().replace(/[’‘]/g,"'").replace(/[^\p{L}\p{N}]+/gu,' ').trim() : '';
export const episodeYear = value => String(value ?? '').match(/^(?:18|19|20|21)\d{2}(?=$|\D)/)?.[0] || '';
export const utcDay = at => new Date(at).toISOString().slice(0,10);
export function validAirDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && utcDay(Date.parse(`${value}T00:00:00Z`)) === value;
}
export const seriesType = item => item?.type === 'Anime' ? 'anime' : ['TV Shows','K-Dramas'].includes(item?.type) ? 'tv' : null;
export function episodeItemKey(item) {
  const kind=seriesType(item);
  if(!kind || !episodeTitle(item.title) || item.title.length>200)return null;
  return kind==='anime'&&validMalId(item.malId) ? `mal:${Number(item.malId)}` : JSON.stringify([kind,episodeTitle(item.title),episodeYear(item.year)]);
}
// No category/watch-status filter: an ongoing series can be in any personal
// section (or marked Completed on MAL between seasons). Movies never participate.
export function episodeItems(items) {
  const found=new Map();
  for(const item of items){const key=episodeItemKey(item);if(key && (!found.has(key)||item.id&&!found.get(key).id))found.set(key,item);}
  return [...found.values()];
}
export const episodeTime = episode => episode?.airingAt ?? (validAirDate(episode?.airDate) ? Date.parse(`${episode.airDate}T00:00:00Z`) : null);
export function airedEpisode(episode,at) {
  // TMDB supplies a calendar date, NOT a broadcast/streaming timestamp. Do not
  // call an episode released early on its date: show "Airs today" instead.
  return Number.isFinite(episode?.airingAt) ? episode.airingAt<=at : validAirDate(episode?.airDate) && episode.airDate<utcDay(at);
}
export function validEpisode(value) {
  return value && typeof value.id==='string'&&value.id.length<=120 && Number.isSafeInteger(value.number)&&value.number>0
    && (value.season===null || Number.isSafeInteger(value.season)&&value.season>0)
    && typeof value.name==='string'&&value.name.length<=300 && (value.seasonPremiere==null||typeof value.seasonPremiere==='boolean')
    && (value.airingAt===null&&validAirDate(value.airDate) || Number.isFinite(value.airingAt)&&value.airingAt>0&&value.airDate===null);
}
export function validEpisodeRecord(record) {
  return record && ['ongoing','ended','unknown'].includes(record.status)
    && ['tmdb','anilist'].includes(record.source?.provider)&&Number.isSafeInteger(record.source.id)&&record.source.id>0
    && typeof record.providerStatus==='string'&&record.providerStatus.length<=100
    && Number.isFinite(record.baselineAt)&&Number.isFinite(record.checkedAt)
    && (record.next===null||validEpisode(record.next))
    && Array.isArray(record.episodes)&&record.episodes.length<=400&&record.episodes.every(episode=>validEpisode(episode)&&typeof episode.read==='boolean');
}
export function mergeEpisodeRecord(previous,result,at) {
  const same=previous?.source?.provider===result.source.provider && previous.source.id===result.source.id;
  const baselineAt=same?previous.baselineAt:at,known=new Map(same?previous.episodes.map(episode=>[episode.id,episode]):[]);
  const current=new Map((result.episodes||[]).filter(validEpisode).map(episode=>[episode.id,episode]));
  if(result.next&&validEpisode(result.next))current.set(result.next.id,result.next);
  const cutoff=at-EPISODE_HISTORY_MS;
  for(const [id,episode] of known)if(episodeTime(episode)<cutoff)known.delete(id);
  for(const [id,episode] of current){
    if(!airedEpisode(episode,at)){known.delete(id);continue;}
    if(episodeTime(episode)<cutoff)continue;
    const was=known.get(id);
    const afterBaseline=episode.airingAt!==null ? episode.airingAt>baselineAt : episode.airDate>=utcDay(baselineAt);
    known.set(id,{...episode,read:was?was.read:!same||!afterBaseline});
  }
  return {source:result.source,status:result.status,providerStatus:result.providerStatus,baselineAt,checkedAt:at,next:result.next&&validEpisode(result.next)&&!airedEpisode(result.next,at)?result.next:null,
    episodes:[...known.values()].sort((a,b)=>episodeTime(b)-episodeTime(a)||a.id.localeCompare(b.id)).slice(0,400)};
}
export function episodeCheckDue(record,error,at,force=false) {
  if(error?.retryAt>at)return false;
  if(force)return true;
  if(error?.at && at-error.at<EPISODE_RETRY_MS)return false;
  return !record || Boolean(record.next&&airedEpisode(record.next,at)) || at-record.checkedAt>=(record.status==='ended'?ENDED_REFRESH_MS:EPISODE_REFRESH_MS);
}
export function episodeRows(items,state) {
  const muted=new Set(state.muted);
  return episodeItems(items).map(item=>{const key=episodeItemKey(item);return {key,item,record:state.records[key]||null,error:state.errors[key]||null,following:!muted.has(key)};});
}
export function episodeNotifications(rows) {
  const found=new Map();
  for(const row of rows)if(row.following)for(const episode of row.record?.episodes||[]){
    const previous=found.get(episode.id);
    if(!previous || !episode.read)found.set(episode.id,{...episode,item:row.item,key:row.key});
  }
  return [...found.values()].sort((a,b)=>episodeTime(b)-episodeTime(a)||a.id.localeCompare(b.id));
}
export function nextEpisodeLabel(episode,at=Date.now()) {
  if(!episode)return 'Next episode date not announced';
  const name=episode.seasonPremiere?`Season ${episode.season} premiere (season listing)`:episode.season===null?`Episode ${episode.number}`:`S${episode.season} · E${episode.number}`;
  return `${name}${episode.airDate===utcDay(at)?' · Airs today (time not provided)':''}`;
}
