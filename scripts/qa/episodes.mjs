import assert from 'node:assert/strict';

// All air dates below are fictional fixtures, NOT claims about Wild Cards.
// No real Auth, collection changes, provider calls or notification sends.
export async function checkEpisodes({browser,base,directory,pixel}) {
  const origin=new URL(base).origin,contexts=[],errors=[],writes=[];
  const initial=Date.parse('2026-12-04T12:00:00Z');
  const user={id:'11111111-1111-4111-8111-111111111111',aud:'authenticated',role:'authenticated',email:'test-admin@example.com'};
  const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url'),expires=Math.floor(Date.now()/1000)+365*86400;
  const session={access_token:`${encode({alg:'HS256',typ:'JWT'})}.${encode({sub:user.id,role:'authenticated',aud:'authenticated',exp:expires})}.local-test-signature`,refresh_token:'local-test-refresh',token_type:'bearer',expires_in:365*86400,expires_at:expires,user};
  const show={id:'96000000-0000-4000-8000-000000000001',title:'Wild Cards',type:'TV Show',category:'Liked',release_year:'2024',poster_url:'https://example.com/wild.jpg',genre:'Drama',description:'Keep the saved description.',note:'Do not change this note.',created_at:'2026-12-01T00:00:00Z'};
  const anime=(index,status='Completed')=>({id:`96000000-0000-4000-8000-${String(index+10).padStart(12,'0')}`,title:index===0?'Ongoing Anime Fixture':`Finished anime ${index}`,type:'Anime',category:'Favorite',release_year:'2024',poster_url:'https://example.com/anime.jpg',genre:'Drama',mal_id:500+index,mal_score:9,watch_status:status,mal_metadata_state:'ready',created_at:'2026-12-01T00:00:00Z'});
  async function open({width=1280,admin=true,signedIn=true,large=false}={}) {
    const context=await browser.newContext({viewport:{width,height:1000},isMobile:width<=800,hasTouch:width<=800,reducedMotion:'reduce'});contexts.push(context);
    const store={rows:[structuredClone(show),...Array.from({length:large?53:2},(_,index)=>anime(index)),{...show,id:'96000000-0000-4000-8000-000000000099',title:'A movie, not a series',type:'Movie'}],phase:0,requests:[],down:false,failRead:false,series:new Map(),sequence:10000};
    await context.addInitScript(({origin,session,signedIn,initial})=>{
      if(location.origin!==origin)return;
      if(signedIn&&!sessionStorage.getItem('fixture-session')){localStorage.setItem('sb-episode-test-auth-token',JSON.stringify(session));sessionStorage.setItem('fixture-session','1');}
      const RealDate=Date;
      const now=()=>Number(localStorage.getItem('episode-fixture-now'))||initial;
      window.Date=class extends RealDate {constructor(...args){super(...(args.length?args:[now()]));}static now(){return now();}};
    },{origin,session,signedIn,initial});
    await context.routeWebSocket('**',socket=>socket.close());
    await context.route('**/*',async route=>{
      const request=route.request(),url=new URL(request.url()),method=request.method();
      const json=(body,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
      if(url.origin===origin){if(url.pathname.endsWith('watchlist-config.json'))return json({supabaseUrl:'https://episode-test.supabase.co',supabaseAnonKey:'public-test-key',tmdbApiKey:'public-test-key'});return route.continue();}
      if(url.hostname==='episode-test.supabase.co'){
        if(url.pathname==='/auth/v1/user'&&method==='GET')return json(user);
        if(url.pathname==='/auth/v1/token'&&method==='POST'&&url.searchParams.get('grant_type')==='password')return json(session);
        if(url.pathname==='/rest/v1/watchlist_admins'&&method==='GET')return json(admin?[{user_id:user.id}]:[]);
        if(url.pathname==='/rest/v1/bundled_title_categories'&&method==='GET')return json([]);
        if(url.pathname==='/rest/v1/shows'&&method==='GET'){
          if(store.failRead)return json({message:'Fixture collection outage'},503);
          const filtered=url.searchParams.has('id')?store.rows.filter(row=>row.id===url.searchParams.get('id').slice(3)):store.rows;
          const offset=Number(url.searchParams.get('offset')||0),limit=Number(url.searchParams.get('limit')||500);return json(filtered.slice(offset,offset+limit));
        }
      }
      if(url.hostname==='api.themoviedb.org'){
        if(url.pathname.endsWith('/search/multi'))return json({results:[]}); // Existing poster recovery stays independent.
        store.requests.push(url.pathname+url.search);
        if(url.pathname.endsWith('/search/tv')){
          const name=url.searchParams.get('query'),year=url.searchParams.get('first_air_date_year')||'2000';
          const id=name==='Wild Cards'?101:++store.sequence;store.series.set(id,{name,year});
          return json({total_pages:1,results:[{id,name,first_air_date:`${year}-01-01`}]});
        }
        const episode=(season_number,episode_number,air_date)=>({season_number,episode_number,air_date,name:`Fixture episode ${episode_number}`});
        if(url.pathname==='/3/tv/101'){
          if(store.down)return json({},503);
          const next=store.phase===0?null:store.phase<3?episode(4,1,'2027-01-05'):store.phase===3?episode(4,3,'2027-01-12'):episode(4,4,'2027-01-12');
          return json({id:101,status:'Returning Series',last_episode_to_air:store.phase>=3?episode(4,store.phase===3?2:3,store.phase===3?'2027-01-06':'2027-01-08'):episode(3,12,'2026-12-01'),next_episode_to_air:next,seasons:[{season_number:3,air_date:'2026-01-01'},...(store.phase?[{season_number:4,air_date:'2027-01-05'}]:[])]});
        }
        if(url.pathname==='/3/tv/101/season/3')return json({episodes:[episode(3,12,'2026-12-01')]});
        if(url.pathname==='/3/tv/101/season/4')return json({episodes:[episode(4,1,'2027-01-05'),episode(4,2,'2027-01-06'),...(store.phase>=4?[episode(4,3,'2027-01-08')]:[])]});
        const match=url.pathname.match(/^\/3\/tv\/(\d+)$/);
        if(match)return json({id:Number(match[1]),status:'Ended',seasons:[],last_episode_to_air:null,next_episode_to_air:null});
        assert.fail(`Unexpected episode endpoint: ${url.pathname}`);
      }
      if(url.hostname==='graphql.anilist.co'&&method==='POST'){
        const body=request.postDataJSON();store.requests.push(body.query.includes('EpisodeAiring')?`airing:${body.variables.ids}`:`series:${body.variables.malIds||body.variables.ids}`);
        if(body.query.includes('EpisodeSeries')){
          const ids=body.variables.malIds||body.variables.ids.map(id=>id-1000);
          return json({data:{Page:{pageInfo:{hasNextPage:false},media:ids.map(idMal=>({id:1000+idMal,idMal,type:'ANIME',format:'TV',status:idMal===500?'RELEASING':'FINISHED',nextAiringEpisode:idMal===500?{episode:store.phase<2?9:10,airingAt:Math.floor(Date.parse(store.phase<2?'2026-12-05T10:00:00Z':'2027-01-12T10:00:00Z')/1000)}:null}))}}});
        }
        if(body.query.includes('EpisodeAiring')){
          assert.deepEqual(body.variables.ids,[1500],'finished MAL titles must not fetch episode history');
          return json({data:{Page:{pageInfo:{hasNextPage:false},airingSchedules:[{id:8,mediaId:1500,episode:8,airingAt:Math.floor(Date.parse('2026-12-03T10:00:00Z')/1000)},...(store.phase>=2?[{id:9,mediaId:1500,episode:9,airingAt:Math.floor(Date.parse('2027-01-05T10:00:00Z')/1000)}]:[])]}}});
        }
        assert.fail('Episode checks must not perform anime metadata mutations or arbitrary lookups.');
      }
      if(['example.com','image.tmdb.org','s4.anilist.co'].includes(url.hostname))return route.fulfill({contentType:'image/png',body:pixel});
      if(!['GET','OPTIONS'].includes(method))writes.push(`${method} ${url.origin}${url.pathname}`);
      return route.abort();
    });
    const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
    return {context,page,store};
  }
  const clock=(page,value)=>page.evaluate(at=>localStorage.setItem('episode-fixture-now',String(at)),Date.parse(value));
  const snapshots=page=>page.evaluate(()=>JSON.parse(localStorage.getItem(Object.keys(localStorage).find(key=>key.startsWith('watchlist:episodes:v1:')))||'null'));
  const row=(page,title='Wild Cards')=>page.locator('.episode-series').filter({has:page.getByRole('link',{name:title,exact:true})});
  const tab=(page,name)=>page.getByRole('tab',{name,exact:true});
  async function settled(page){await page.getByRole('button',{name:'Check now',exact:true}).waitFor();await page.waitForFunction(()=>document.querySelector('.episode-refresh')?.disabled===false&&!document.querySelector('.episode-summary .spin'));}
  async function check(page){await page.getByRole('button',{name:'Check now',exact:true}).click();await settled(page);}
  try{
    const {page,store,context}=await open({large:true});await page.goto(`${base}?page=updates`);
    await page.locator('.episode-summary').getByText('2 ongoing series',{exact:true}).waitFor();await settled(page);
    await page.getByRole('heading',{name:'Notifications.',exact:true}).waitFor();
    assert.equal(Object.keys((await snapshots(page)).errors).length,0);assert.ok(await page.locator('.episode-notice').count()>0,'first visits show recent episodes, not a mysteriously empty page');
    assert.equal(await page.locator('.episode-notice:not(.is-read)').count(),0,'historical episodes are visible but do not create unread notifications');
    assert.equal(await page.locator('.episode-intro').getAttribute('open'),null,'the explanation must not push notifications off screen');
    await page.getByRole('button',{name:'Unread',exact:true}).click();assert.equal(await page.locator('.episode-notice').count(),0);
    await page.getByRole('button',{name:'All recent',exact:true}).click();await page.screenshot({path:`${directory}/notifications-recent-desktop.png`,fullPage:false,animations:'disabled',caret:'hide'});
    await page.getByRole('button',{name:'Unread',exact:true}).click();
    assert.equal(store.requests.filter(value=>value.startsWith('series:')).length,2,'53 MAL imports need two status batches, not 53 detail requests');
    assert.equal(store.requests.some(value=>value.includes('A+movie')||value.includes('A%20movie')),false);
    // Exercise large recent-history lists using a valid, fresh local cache.
    // This does not increase provider requests or replace collection data.
    const originalCache=await snapshots(page);
    await page.evaluate(()=>{
      const key=Object.keys(localStorage).find(key=>key.startsWith('watchlist:episodes:v1:')),cache=JSON.parse(localStorage.getItem(key)),record=cache.records['["tv","wild cards","2024"]'];
      record.episodes=Array.from({length:25},(_,index)=>({id:`tmdb:101:s3:e${index+1}`,number:index+1,season:3,name:`History fixture ${index+1}`,airDate:`2026-11-${String(index+1).padStart(2,'0')}`,airingAt:null,read:true}));
      localStorage.setItem(key,JSON.stringify(cache));
    });
    await page.reload();await settled(page);assert.equal(await page.locator('.episode-notice').count(),20,'recent history must not mount an unbounded list');
    await page.getByRole('button',{name:/^Show more notifications/}).click();assert.equal(await page.locator('.episode-notice').count(),26);
    assert.equal(await page.getByRole('button',{name:'All notifications shown',exact:true}).isDisabled(),true);
    await page.getByRole('button',{name:'Unread',exact:true}).click();await page.getByRole('button',{name:'See recent episodes',exact:true}).click();assert.equal(await page.locator('.episode-notice').count(),20,'changing filters resets the history budget');
    await page.evaluate(cache=>{const key=Object.keys(localStorage).find(key=>key.startsWith('watchlist:episodes:v1:'));localStorage.setItem(key,JSON.stringify(cache));},originalCache);
    await page.reload();await settled(page);await page.getByRole('button',{name:'Unread',exact:true}).click();
    const originalRows=JSON.stringify(store.rows);await tab(page,'Upcoming').click();await row(page).getByText(/Waiting for the next episode or season date/).waitFor();
    await page.screenshot({path:`${directory}/episode-hiatus-desktop.png`,fullPage:false,animations:'disabled',caret:'hide'});
    store.phase=1;await clock(page,'2026-12-04T20:00:00Z');await check(page);
    await row(page).getByText(/S4 · E1/).waitFor();assert.equal((await snapshots(page)).records['["tv","wild cards","2024"]'].next.airDate,'2027-01-05');
    assert.equal(store.requests.filter(value=>value.includes('/search/tv')&&value.includes('Wild+Cards')).length,1,'subsequent checks reuse the verified provider identity');
    store.phase=2;await clock(page,'2027-01-05T12:00:00Z');await check(page);await row(page).getByText(/Airs today/).waitFor();
    assert.equal((await snapshots(page)).records['["tv","wild cards","2024"]'].episodes.filter(value=>!value.read).length,0,'do not call date-only episodes released early today');
    store.phase=3;await clock(page,'2027-01-07T12:00:00Z');await check(page);await page.getByRole('tab',{name:/^New episodes/}).click();
    assert.equal(await page.locator('.episode-notice').count(),3,'catch both missed TV episodes and the real-time anime broadcast');
    await page.screenshot({path:`${directory}/episode-unread-desktop.png`,fullPage:false,animations:'disabled',caret:'hide'});
    await page.getByRole('button',{name:'Mark Wild Cards season 4 episode 2 read',exact:true}).click();assert.equal(await page.locator('.episode-notice').count(),2);
    await page.getByRole('button',{name:'Mark all read',exact:true}).click();await page.getByRole('heading',{name:'You’re all caught up.',exact:true}).waitFor();
    const before=store.requests.length;await page.reload();await settled(page);await page.waitForTimeout(2300);assert.equal(store.requests.length,before,'fresh schedules and ended-series statuses survive reload without another provider sweep');
    await page.getByRole('button',{name:'All recent',exact:true}).click();assert.ok(await page.locator('.episode-notice').count()>=3);await tab(page,'Manage series').click();await page.getByRole('searchbox',{name:'Search tracked series',exact:true}).fill('Wild Cards');await row(page).getByRole('button',{name:'Unfollow Wild Cards',exact:true}).click();
    await page.reload();await settled(page);await tab(page,'Manage series').click();await page.getByRole('combobox',{name:'Series status',exact:true}).selectOption('unfollowed');await row(page).getByRole('button',{name:'Follow Wild Cards',exact:true}).click();
    await settled(page);await page.getByRole('combobox',{name:'Series status',exact:true}).selectOption('ongoing');await row(page).waitFor();
    assert.equal((await snapshots(page)).records['["tv","wild cards","2024"]'].episodes.every(value=>value.read),true,'refollow does not flood the inbox with old episodes');
    store.down=true;await clock(page,'2027-01-07T20:00:00Z');await check(page);await row(page).getByText(/TMDB is unavailable/).waitFor();assert.equal((await snapshots(page)).records['["tv","wild cards","2024"]'].status,'ongoing','an outage must never mark a returning show finished');store.down=false;await check(page);
    store.phase=4;await clock(page,'2027-01-09T12:00:00Z');await page.goto(base);await page.getByRole('link',{name:'Wild Cards',exact:true}).waitFor();
    const headerNotifications=page.locator('.topbar').getByRole('link',{name:'Notifications, 1 unread',exact:true});await headerNotifications.waitFor();
    await page.locator('.side-nav').getByRole('link',{name:'Notifications',exact:true}).waitFor();
    await page.screenshot({path:`${directory}/notifications-navigation-desktop.png`,fullPage:false,animations:'disabled',caret:'hide'});
    await headerNotifications.click();await page.waitForURL(url=>url.searchParams.get('page')==='notifications');await settled(page);
    assert.equal(await page.locator('.episode-notice:not(.is-read)').count(),1,'opening the site automatically checks due broadcasts and displays a badge');
    await page.getByRole('button',{name:'Unread (1)',exact:true}).click();
    assert.equal(JSON.stringify(store.rows),originalRows,'tracking must not modify titles, notes, category, MAL fields or creation dates');
    const second=await context.newPage();await second.goto(`${base}?page=updates`);await settled(second);await second.getByRole('button',{name:'Mark all read',exact:true}).click();await page.locator('.episode-summary').getByText('0 unread',{exact:true}).waitFor();assert.equal(await page.locator('.episode-notice:not(.is-read)').count(),0);await second.close();
    store.failRead=true;const requests=store.requests.length;await page.evaluate(()=>dispatchEvent(new Event('focus')));await page.getByText(/episode checks are paused/).waitFor();await page.waitForTimeout(2100);assert.equal(store.requests.length,requests,'a failed collection read must pause provider work rather than prune the cache');store.failRead=false;await page.getByRole('button',{name:'Retry collection',exact:true}).click();await settled(page);
    store.rows=store.rows.filter(value=>value.id!==show.id);await page.evaluate(()=>dispatchEvent(new Event('focus')));await page.waitForFunction(()=>{const key=Object.keys(localStorage).find(key=>key.startsWith('watchlist:episodes:v1:'));return !JSON.parse(localStorage.getItem(key)).records['["tv","wild cards","2024"]'];});
    await page.locator('.episode-tabs [role=tab]').first().focus();await page.keyboard.press('ArrowRight');assert.equal(await tab(page,'Upcoming').getAttribute('aria-selected'),'true','new view tabs must support arrow-key navigation');await page.close();

    for(const width of [320,360,375,390,430,560,600,680,768,800]){
      const mobile=await open({width});await mobile.page.goto(`${base}?page=notifications`);await mobile.page.locator('.episode-summary').getByText('2 ongoing series',{exact:true}).waitFor();await settled(mobile.page);await tab(mobile.page,'Upcoming').click();
      assert.equal(await mobile.page.evaluate(()=>document.documentElement.scrollWidth),width);const toggle=await row(mobile.page).getByRole('button',{name:'Unfollow Wild Cards',exact:true}).boundingBox();assert.ok(toggle.width>=44&&toggle.height>=44);
      if(width===390)await mobile.page.screenshot({path:`${directory}/episode-upcoming-mobile.png`,fullPage:true,animations:'disabled',caret:'hide'});
      await row(mobile.page).getByRole('button',{name:'Unfollow Wild Cards',exact:true}).tap();assert.equal(await row(mobile.page).count(),0);await mobile.page.goto(base);const header=mobile.page.locator('.topbar').getByRole('link',{name:'Notifications',exact:true});await header.waitFor();
      assert.equal(await header.locator('.episode-nav-label').isVisible(),true,'mobile navigation must have a readable label, not just a bell');
      assert.equal(await mobile.page.evaluate(()=>document.documentElement.scrollWidth),width);
      if(width===390)await mobile.page.screenshot({path:`${directory}/notifications-navigation-mobile.png`,fullPage:false,animations:'disabled',caret:'hide'});
      await mobile.page.getByRole('button',{name:'Open navigation menu',exact:true}).tap();await mobile.page.getByRole('dialog',{name:'Library navigation',exact:true}).getByRole('link',{name:'Notifications',exact:true}).tap();
      await mobile.page.waitForURL(url=>url.searchParams.get('page')==='notifications');await settled(mobile.page);
      assert.equal(await mobile.page.locator('.episode-notice').first().isVisible(),true);assert.equal(await mobile.page.evaluate(()=>document.body.style.overflow),'','navigation must release the drawer scroll lock');
      await mobile.page.close();
    }
    for(const width of [320,390]){
      const mobileAdmin=await open({width});await mobileAdmin.page.goto(`${base}?page=notifications`);await settled(mobileAdmin.page);
      mobileAdmin.store.phase=4;await clock(mobileAdmin.page,'2027-01-09T12:00:00Z');await mobileAdmin.page.goto(`${base}?page=admin`);
      const notificationLink=mobileAdmin.page.locator('.admin-header').getByRole('link',{name:/^Notifications, \d+ unread$/});await notificationLink.waitFor();
      assert.equal(await notificationLink.locator('.episode-nav-label').isVisible(),true);assert.equal(await mobileAdmin.page.evaluate(()=>document.documentElement.scrollWidth),width,'Admin header must fit with both a text label and unread badge');
      await mobileAdmin.page.close();
    }
    for(const width of [801,1024,1440,1920]){
      const desktop=await open({width,signedIn:false});await desktop.page.goto(base);await desktop.page.locator('.card').first().waitFor();
      await desktop.page.locator('.topbar').getByRole('link',{name:'Notifications',exact:true}).waitFor();await desktop.page.locator('.side-nav').getByRole('link',{name:'Notifications',exact:true}).waitFor();
      assert.equal(await desktop.page.evaluate(()=>document.documentElement.scrollWidth),width,`notification navigation must fit at ${width}px`);assert.equal(desktop.store.requests.length,0);await desktop.page.close();
    }
    for(const options of [{signedIn:false},{admin:false}]){
      const visitor=await open(options);await visitor.page.goto(base);await visitor.page.locator('.card').first().waitFor();await visitor.page.waitForTimeout(2300);
      await visitor.page.locator('.side-nav').getByRole('link',{name:'Notifications',exact:true}).waitFor();
      await visitor.page.locator('.topbar').getByRole('link',{name:'Notifications',exact:true}).click();await visitor.page.waitForURL(url=>url.searchParams.get('page')==='notifications');
      const signIn=visitor.page.getByRole('link',{name:'Sign in to view notifications →',exact:true});await signIn.waitFor();assert.equal(visitor.store.requests.length,0,'visible navigation must not run tracking for visitors or non-admins');
      assert.equal(await visitor.page.locator('.episode-notice').count(),0);
      if(options.signedIn===false){
        await signIn.click();await visitor.page.waitForURL(url=>url.searchParams.get('page')==='admin'&&url.searchParams.get('returnTo')==='notifications');
        await visitor.page.getByLabel('Email',{exact:true}).fill('test-admin@example.com');await visitor.page.getByLabel('Password',{exact:true}).fill('local-fixture-password');
        await visitor.page.getByRole('button',{name:/^Sign in/}).click();await visitor.page.waitForURL(url=>url.searchParams.get('page')==='notifications');await settled(visitor.page);
        await visitor.page.getByRole('heading',{name:'Notifications.',exact:true}).waitFor();await visitor.page.locator('.episode-notice').first().waitFor();assert.ok(await visitor.page.locator('.episode-notice').count()>0,'sign-in returns to notifications and finishes its initial schedule check');
      }
      await visitor.page.close();
    }
    assert.deepEqual(errors,[]);assert.deepEqual(writes,[]);
    return {discoverableNotificationsNavigation:true,mobileHasTextLabel:true,firstVisitShowsRecentEpisodes:true,allAndUnreadFilters:true,recentHistoryPaginates:true,signInReturnsToNotifications:true,legacyUpdatesRoute:true,allOngoingAutomatic:true,hiatusWithoutGuessedDate:true,seasonAndEpisodeDates:true,noEarlyDateOnlyRelease:true,newEpisodeUnreadBadge:true,missedMultipleEpisodes:true,firstCheckNoBacklogFlood:true,animeBatchedWithRealTimes:true,finishedAndMoviesExcluded:true,cachedProviderIdentities:true,readAndUnfollowPersist:true,crossTabReadSync:true,refollowRebaselines:true,outageKeepsSchedules:true,collectionFailurePausesChecks:true,deletionPrunesOnlyEpisodeCache:true,keyboardAndMobile:true,visitorAndNonAdminUnchanged:true,productionWrites:0};
  }finally{for(const context of contexts)await context.close();}
}
