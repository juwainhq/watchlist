import React from 'react';
import NotificationLink from './NotificationLink.jsx';
import {useEpisodeFeed} from './useEpisodeFeed.js';

export default function EpisodeBeacon({admin,items,ready}) {
  const feed=useEpisodeFeed({admin,items,ready});
  return <NotificationLink unread={feed.unread} checking={Boolean(feed.progress)}/>;
}
