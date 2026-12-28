import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeLinks} from '../src/links.js';
import {contentTypes} from '../src/contentTypes.js';

test('GitHub Pages links stay under the project base and use shareable query routes', () => {
  const links = makeLinks(true, '/Watchlist/');
  assert.equal(links.home, '/Watchlist/');
  assert.equal(links.admin, '/Watchlist/?page=admin');
  assert.equal(links.updates, '/Watchlist/?page=updates');
  assert.equal(links.notifications, '/Watchlist/?page=notifications');
  assert.equal(links.notificationSignIn, '/Watchlist/?page=admin&returnTo=notifications');
  assert.equal(links.collection('K-Dramas'), '/Watchlist/?tab=K-Dramas#collection');
  const target = new URL(links.detail({type:'TV Shows',title:'Boy Meets World'}), 'https://example.com');
  assert.equal(target.pathname, '/Watchlist/');
  assert.equal(target.searchParams.get('page'), 'title');
  assert.equal(target.searchParams.get('type'), 'TV Shows');
  assert.equal(target.searchParams.get('title'), 'Boy Meets World');
  assert.equal(links.detail({id:42}), '/Watchlist/?id=42&page=title');
});

test('Node server links preserve the original paths', () => {
  const links = makeLinks(false, '/');
  assert.equal(links.home, '/');
  assert.equal(links.admin, '/admin');
  assert.equal(links.updates, '/updates');
  assert.equal(links.notifications, '/notifications');
  assert.equal(links.notificationSignIn, '/admin?returnTo=notifications');
  assert.equal(links.detail({id:42}), '/title?id=42');
  assert.equal(links.collection('Movies'), '/?tab=Movies#collection');
});

test('publish confirmations link to the exact public content type and section', () => {
  for (const staticPages of [false,true]) {
    const links = makeLinks(staticPages, '/watchlist/');
    for (const type of contentTypes) for (const group of ['Favorites','Liked','Decent','Disliked']) {
      const target = new URL(links.collection(type, group), 'https://example.com');
      assert.equal(target.pathname, staticPages ? '/watchlist/' : '/');
      assert.equal(target.searchParams.get('tab'), type);
      assert.equal(target.hash, `#section-${group.toLowerCase()}`);
      assert.equal(target.searchParams.get('page'), null, 'the link must open the public collection, not admin');
    }
  }
});

test('notification sign-in keeps a fixed local return route in both hosting modes',()=>{
  for(const staticPages of [true,false]){
    const links=makeLinks(staticPages,'/watchlist/'),signIn=new URL(links.notificationSignIn,'https://example.com');
    assert.equal(signIn.origin,'https://example.com');assert.equal(signIn.searchParams.get('returnTo'),'notifications');
    assert.equal(signIn.pathname,staticPages?'/watchlist/':'/admin');
    assert.equal(new URL(links.notifications,'https://example.com').origin,signIn.origin);
    assert.notEqual(links.updates,links.notifications,'old episode-inbox bookmarks remain supported separately');
  }
});
