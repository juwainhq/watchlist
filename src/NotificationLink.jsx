import React from 'react';
import {Bell,LoaderCircle} from 'lucide-react';
import {links} from './links.js';
import './episode-nav.css';

// Navigation stays visible without a session. Only EpisodeBeacon mounts the
// owner-only tracker; this lightweight link never loads schedules or Auth.
export default function NotificationLink({unread=0,checking=false,variant='header',onClick}) {
  return <a className={`episode-link notification-link notification-link--${variant}`} href={links.notifications} onClick={onClick} aria-label={`Notifications${unread?`, ${unread} unread`:''}`} title={checking?'Checking for new episodes…':'New episode notifications'}>
    {checking?<LoaderCircle size={17} className="spin" aria-hidden="true"/>:<Bell size={17} aria-hidden="true"/>}
    <span className="episode-nav-label">Notifications{variant==='sidebar'&&<small>New episodes &amp; upcoming</small>}</span>
    {unread>0&&<span className="episode-unread" aria-hidden="true">{unread>99?'99+':unread}</span>}
  </a>;
}
