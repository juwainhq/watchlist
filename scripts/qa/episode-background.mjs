// Existing publication/ranking/search scenarios have no episode metadata.
// Stub ONLY the new read-only episode operations, before counting the older
// user-initiated provider lookups. Full episode behavior is tested in episodes.mjs.
export async function mockEpisodeBackground({route,url,request}) {
  const json=body=>route.fulfill({contentType:'application/json',body:JSON.stringify(body)});
  if(url.hostname==='api.themoviedb.org'&&url.pathname==='/3/search/tv'){
    await json({results:[],total_pages:1});return true;
  }
  if(url.hostname==='graphql.anilist.co'&&request.method()==='POST'){
    const {query,variables}=request.postDataJSON();
    if(query.includes('query EpisodeSeries(')){
      const ids=variables.malIds||variables.ids;
      await json({data:{Page:{pageInfo:{hasNextPage:false},media:ids.map(id=>({id,idMal:variables.malIds?id:null,type:'ANIME',format:'TV',status:'FINISHED',nextAiringEpisode:null}))}}});return true;
    }
    if(query.includes('query EpisodeResolve(')){await json({data:{Page:{pageInfo:{hasNextPage:false},media:[]}}});return true;}
    if(query.includes('query EpisodeAiring(')){await json({data:{Page:{pageInfo:{hasNextPage:false},airingSchedules:[]}}});return true;}
  }
  return false;
}
