import React,{useEffect,useMemo,useState} from 'react';
import {ArrowLeft,Bell,BellOff,Bookmark,CalendarDays,Check,ExternalLink,LoaderCircle,RefreshCw,Search} from 'lucide-react';
import {observeAdmin,subscribeTitles} from './supabase.js';
import {mergeCollection} from './collection.js';
import {links} from './links.js';
import {useEpisodeFeed} from './useEpisodeFeed.js';
import {episodeTime,episodeTitle,nextEpisodeLabel} from './episodes.js';
import './episode-nav.css';
import './episode-updates.css';

const calendar=new Intl.DateTimeFormat(undefined,{year:'numeric',month:'short',day:'numeric',timeZone:'UTC'});
const timestamp=new Intl.DateTimeFormat(undefined,{year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'});
function AirDate({episode}) {
  if(!episode)return <span>Date not announced</span>;
  return episode.airingAt!==null?<time dateTime={new Date(episode.airingAt).toISOString()}>{timestamp.format(episode.airingAt)}</time>:<time dateTime={episode.airDate}>{calendar.format(Date.parse(`${episode.airDate}T12:00:00Z`))}</time>;
}
const sourceHref=source=>source.provider==='tmdb'?`https://www.themoviedb.org/tv/${source.id}`:`https://anilist.co/anime/${source.id}`;
function SeriesRow({row,feed}) {
  const {item,record,following,error}=row,next=record?.next;
  return <article className="episode-series" data-series-title={item.title}>
    <div className="episode-series-copy"><a className="episode-series-title" href={links.detail(item)}>{item.title}</a><p>{item.type}{item.year&&` · ${item.year}`} <span>·</span> {!following?'Unfollowed':record?.status==='ongoing'?'Ongoing':record?.status==='ended'?'Ended / no episodic schedule':record?'Status unavailable':'Not checked yet'}</p>
      {following&&record?.status==='ongoing'&&<div className="episode-next"><CalendarDays size={14} aria-hidden="true"/>{next?<span>{nextEpisodeLabel(next)} <span>·</span> <AirDate episode={next}/></span>:<span>Waiting for the next episode or season date. You’re still following this series.</span>}</div>}
      {following&&error&&<p className="episode-row-error" role="status">{error.message} Previous schedule is kept.{error.retryAt&&Date.now()<error.retryAt?` Retry after ${timestamp.format(error.retryAt)}.`:''}</p>}
      {record&&<small>Last checked {timestamp.format(record.checkedAt)} · {record.providerStatus} · <a href={sourceHref(record.source)} target="_blank" rel="noreferrer">{record.source.provider==='tmdb'?'TMDB':'AniList'} <ExternalLink size={10} aria-hidden="true"/></a></small>}
    </div><button type="button" className="episode-follow" aria-label={`${following?'Unfollow':'Follow'} ${item.title}`} onClick={()=>feed.follow(row.key,!following)}>{following?<BellOff size={14} aria-hidden="true"/>:<Bell size={14} aria-hidden="true"/>}{following?'Unfollow':'Follow'}</button>
  </article>;
}
function Inbox({admin}) {
  const [items,setItems]=useState([]),[ready,setReady]=useState(false),[collectionError,setCollectionError]=useState(''),[revision,setRevision]=useState(0);
  const [limit,setLimit]=useState(20);
  const [view,setView]=useState('updates'),[showRead,setShowRead]=useState(true),[query,setQuery]=useState(''),[seriesFilter,setSeriesFilter]=useState('ongoing');
  useEffect(()=>{
    setReady(false);setCollectionError('');
    return subscribeTitles((rows,info)=>{setItems(rows);setCollectionError('');if(!info?.cached&&!info?.change)setReady(true);},error=>{setReady(false);setCollectionError(error.message||'Could not load your collection.');});
  },[revision]);
  const collection=useMemo(()=>Object.values(mergeCollection(items,[])).flatMap(groups=>Object.values(groups).flat()),[items]);
  const feed=useEpisodeFeed({admin,items:collection,ready,immediate:true});
  const ongoing=feed.rows.filter(row=>row.following&&row.record?.status==='ongoing');
  const upcoming=[...ongoing].sort((a,b)=>(episodeTime(a.record.next)??Infinity)-(episodeTime(b.record.next)??Infinity)||a.item.title.localeCompare(b.item.title));
  const notices=feed.notifications.filter(episode=>showRead||!episode.read);
  const series=feed.rows.filter(row=>(!query||episodeTitle(row.item.title).includes(episodeTitle(query)))&&(seriesFilter==='all'||seriesFilter==='unfollowed'&&!row.following||seriesFilter==='ongoing'&&row.following&&row.record?.status!=='ended')).sort((a,b)=>a.item.title.localeCompare(b.item.title));
  const failed=feed.rows.filter(row=>row.following&&row.error).length;
  useEffect(()=>setLimit(20),[showRead]);
  return <main className="episode-main">
    <a className="episode-back" href={links.home}><ArrowLeft size={15} aria-hidden="true"/> Back to the collection</a>
    <div className="episode-heading"><div><div className="admin-kicker"><Bell size={15} aria-hidden="true"/> YOUR EPISODE INBOX</div><h1>Notifications<span>.</span></h1><p>New episodes from your collection, all in one place.</p></div><button type="button" className="episode-refresh" disabled={!ready||Boolean(feed.progress)} onClick={feed.refresh}><RefreshCw size={15} aria-hidden="true" className={feed.progress?'spin':undefined}/>{feed.progress?'Checking…':'Check now'}</button></div>
    {!ready&&<div className={`episode-alert${collectionError?' is-error':''}`} role="status">{collectionError?<>Could not refresh the collection. Existing updates are shown; episode checks are paused. <button type="button" onClick={()=>setRevision(value=>value+1)}>Retry collection</button></>:'Loading your collection before checking schedules…'}</div>}
    {!feed.state.persistent&&<div className="episode-alert" role="status">Browser storage is unavailable. Tracking works for this visit, but read/unfollow choices may be lost when you leave.</div>}
    {feed.error&&<div className="episode-alert is-error" role="status">{feed.error}</div>}
    <div className="episode-summary" role="status" aria-live="polite">{feed.progress?<><LoaderCircle className="spin" size={14} aria-hidden="true"/> Checking {feed.progress.done} of {feed.progress.total} series{feed.progress.title?` · ${feed.progress.title}`:''}</>:<><span>{feed.unread} unread</span><span>{ongoing.length} ongoing series</span>{failed>0&&<button type="button" onClick={()=>{setView('series');setSeriesFilter('ongoing');}}>Could not check {failed} series</button>}<span>Schedules are cached for 6 hours; known broadcasts can refresh sooner.</span></>}</div>
    <div className="episode-tabs" role="tablist" aria-label="Episode inbox views" onKeyDown={event=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;const tabs=[...event.currentTarget.querySelectorAll('[role=tab]')],index=tabs.indexOf(document.activeElement);event.preventDefault();const next=event.key==='Home'?0:event.key==='End'?tabs.length-1:(index+(event.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;tabs[next]?.click();tabs[next]?.focus();}}>{[['updates','New episodes'],['upcoming','Upcoming'],['series','Manage series']].map(([value,label])=><button key={value} type="button" role="tab" id={`episode-tab-${value}`} aria-selected={view===value} tabIndex={view===value?0:-1} aria-controls="episode-view" onClick={()=>setView(value)}>{label}{value==='updates'&&feed.unread>0&&<span>{feed.unread}</span>}</button>)}</div>
    <section id="episode-view" className="episode-view" role="tabpanel" aria-labelledby={`episode-tab-${view}`}>
      {view==='updates'?<>
        <div className="episode-tools"><div className="episode-notice-filters" role="group" aria-label="Filter notifications"><button type="button" aria-pressed={showRead} onClick={()=>setShowRead(true)}>All recent</button><button type="button" aria-pressed={!showRead} onClick={()=>setShowRead(false)}>Unread{feed.unread>0?` (${feed.unread})`:''}</button></div><button type="button" disabled={!feed.unread} onClick={()=>feed.markRead()}><Check size={14} aria-hidden="true"/> Mark all read</button></div>
        {notices.length?<div className="episode-notices">{notices.slice(0,limit).map(episode=><article key={episode.id} className={`episode-notice${episode.read?' is-read':''}`}><div><span className="episode-notice-label">{episode.read?'AIRED':'NEW EPISODE'}</span><h2><a href={links.detail(episode.item)} onClick={()=>feed.markRead([episode.id])}>{episode.item.title}</a></h2><p>{episode.season===null?`Episode ${episode.number}`:`Season ${episode.season} · Episode ${episode.number}`}{episode.name&&` · ${episode.name}`}</p><small>Aired <AirDate episode={episode}/></small></div>{!episode.read&&<button type="button" aria-label={`Mark ${episode.item.title} ${episode.season===null?'':`season ${episode.season} `}episode ${episode.number} read`} onClick={()=>feed.markRead([episode.id])}><Check size={15} aria-hidden="true"/> Mark read</button>}</article>)}{notices.length>20&&<button type="button" className="episode-more" disabled={limit>=notices.length} onClick={()=>setLimit(value=>value+20)}>{limit>=notices.length?'All notifications shown':`Show more notifications (${notices.length-limit} more)`}</button>}</div>:<div className="episode-empty"><Bell size={25} aria-hidden="true"/><h2>{showRead?'No episode notifications yet.':'You’re all caught up.'}</h2><p>{feed.progress?'Checking for new episodes now…':showRead?'Recently aired episodes will appear here after your first check. New releases get an unread badge. Waiting for a new season? Look in Upcoming.':'No unread episodes. You can still browse recently aired episodes or see what’s coming next.'}</p>{!showRead&&feed.notifications.length>0&&<button type="button" onClick={()=>setShowRead(true)}>See recent episodes</button>}<button type="button" onClick={()=>setView('upcoming')}>See upcoming episodes</button></div>}
      </>:view==='upcoming'?<>
        <p className="episode-section-help">Next known broadcasts and series waiting for a return date. No date is guessed for a new season.</p>
        {upcoming.length?upcoming.map(row=><SeriesRow key={row.key} row={row} feed={feed}/>):<div className="episode-empty"><CalendarDays size={25} aria-hidden="true"/><h2>{feed.progress?'Finding ongoing series…':'No upcoming schedules yet.'}</h2><p>Check Manage series for pending matches, provider errors, or unfollowed titles.</p><button type="button" onClick={()=>setView('series')}>Manage series</button></div>}
      </>:<>
        <div className="episode-manage-tools"><label className="episode-search"><Search size={16} aria-hidden="true"/><input type="search" aria-label="Search tracked series" placeholder="Find a series…" value={query} onChange={event=>setQuery(event.target.value)}/></label><label>Show <select aria-label="Series status" value={seriesFilter} onChange={event=>setSeriesFilter(event.target.value)}><option value="ongoing">Ongoing &amp; unchecked</option><option value="all">All series</option><option value="unfollowed">Unfollowed</option></select></label></div>
        <p className="episode-section-help">Finished series do not trigger regular episode checks; their status is rechecked weekly in case they return. Films are excluded. Anime seasons are separate AniList titles—add a sequel season to your collection to track it.</p>
        {series.length?series.map(row=><SeriesRow key={row.key} row={row} feed={feed}/>):<p className="episode-empty">No series match these filters.</p>}
      </>}
    </section>
    <details className="episode-intro"><summary>How notifications work</summary><p><strong>All ongoing series are followed automatically.</strong> TV shows, K-dramas and anime are checked when you open the collection or this inbox while signed in. Unfollow anything you don’t want to track.</p><p>This is an on-site inbox, not email or phone push. Read/unfollow choices are saved for this admin account in this browser, not synced between devices. The first successful check starts tracking without marking old episodes unread; recent history covers up to 90 days.</p></details>
    <footer className="episode-footer"><p>Schedules come from TMDB and AniList and can change. TMDB dates have no broadcast time; “Airs today” is not counted as released until the date has passed. AniList times are shown in your local time zone. “Aired” does not guarantee availability on your streaming service.</p><a href={links.admin}>Back to Admin ↗</a></footer>
  </main>;
}
export default function EpisodeUpdates() {
  const [admin,setAdmin]=useState(null);
  useEffect(()=>observeAdmin(setAdmin,{onChecking:()=>setAdmin(null)}),[]);
  useEffect(()=>{const previous=document.title;document.title='Notifications · the watchlist';return()=>{document.title=previous;};},[]);
  return <div className="episode-page admin-page"><header className="admin-header"><a className="admin-brand" href={links.home}><span><Bookmark size={24} strokeWidth={1.5} fill="none"/></span> the watchlist<b>.</b></a><a className="back-link" href={links.home}><ArrowLeft size={15} aria-hidden="true"/> Back to the collection</a></header>{admin?.status==='signed-in'?<Inbox key={admin.userId} admin={admin}/>:<main className="login-shell"><div className="login-card"><Bell size={25} aria-hidden="true"/><h1>Notifications<span>.</span></h1><p>{admin?'New episodes, upcoming releases, and your followed series live here. Sign in as the collection admin to see your notifications.':'Checking your admin session…'}</p>{admin&&<a className="admin-primary" href={links.notificationSignIn}>Sign in to view notifications →</a>}</div></main>}</div>;
}
