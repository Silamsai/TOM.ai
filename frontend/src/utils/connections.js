/**
 * Keeps the chat bar, the Connect button and the Connect window in step:
 * any page can open the window, and every list refreshes when a connection changes.
 */
import { useEffect, useState } from 'react';
import { getUserIntegrations, getConnectorStatus } from '../services/api';
import { ALL_APPS } from '../config/apps';

const OPEN_EVENT = 'tom-open-connect';
const CHANGED_EVENT = 'tom-connections-changed';

const subscribe = (event, fn) => {
  window.addEventListener(event, fn);
  return () => window.removeEventListener(event, fn);
};

export const openConnect = () => window.dispatchEvent(new Event(OPEN_EVENT));
export const onOpenConnect = (fn) => subscribe(OPEN_EVENT, fn);

export const notifyConnectionsChanged = () => window.dispatchEvent(new Event(CHANGED_EVENT));

/** The apps the signed-in user has connected, in display order. */
export const useConnectedApps = (enabled) => {
  const [apps, setApps] = useState([]);

  useEffect(() => {
    if (!enabled) {
      setApps([]);
      return undefined;
    }
    let latest = 0;
    const load = async () => {
      const run = ++latest;
      const [google, others] = await Promise.all([
        getUserIntegrations().then((r) => r.data?.data?.integrations || {}).catch(() => ({})),
        getConnectorStatus().then((r) => r.data?.data || {}).catch(() => ({})),
      ]);
      const status = { ...google, ...others };
      if (run === latest) setApps(ALL_APPS.filter((a) => status[a.id]?.connected));
    };
    load();
    const unsubscribe = subscribe(CHANGED_EVENT, load);
    return () => {
      latest = -1; // ignore a response that arrives after unmount
      unsubscribe();
    };
  }, [enabled]);

  return apps;
};
