import {sectionAnchor} from './categories.js';

// Pages cannot rewrite arbitrary paths to index.html, so its static build uses
// query-string routes. The Node server keeps the existing clean URLs.
export function makeLinks(staticPages, base = '/') {
  const home = staticPages ? base : '/';
  return {
    home,
    admin: staticPages ? `${home}?page=admin` : '/admin',
    updates: staticPages ? `${home}?page=updates` : '/updates',
    notifications: staticPages ? `${home}?page=notifications` : '/notifications',
    notificationSignIn: staticPages ? `${home}?page=admin&returnTo=notifications` : '/admin?returnTo=notifications',
    collection: (type, group) => `${home}${type ? `?${new URLSearchParams({tab:type})}` : ''}#${sectionAnchor(group)}`,
    detail: item => {
      const params = new URLSearchParams(item.id != null ? {id:String(item.id)} : {type:item.type, title:item.title});
      if (staticPages) { params.set('page', 'title'); return `${home}?${params}`; }
      return `/title?${params}`;
    },
  };
}
export const staticPages = import.meta.env?.VITE_STATIC_PAGES === 'true';
export const links = makeLinks(staticPages, import.meta.env?.BASE_URL || '/');
