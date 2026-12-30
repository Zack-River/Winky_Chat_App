import { useSyncExternalStore } from 'react';

const changed = () => void window.dispatchEvent(new Event('route'));

/** Where we are, as ['chat', '12', 'info']. */
export function useRoute(): string[] {
  const path = useSyncExternalStore(
    (again) => {
      window.addEventListener('popstate', again);
      window.addEventListener('route', again);
      return () => {
        window.removeEventListener('popstate', again);
        window.removeEventListener('route', again);
      };
    },
    () => location.pathname,
  );
  return path.split('/').filter(Boolean);
}

export function go(path: string, isInstead = false): void {
  if (path === location.pathname) return;
  if (isInstead) history.replaceState(history.state, '', path);
  else history.pushState({ hasBack: true }, '', path);
  changed();
}

/** Back to where I came from, or up when the app was opened here. */
export function back(up: string): void {
  if (history.state?.hasBack) history.back();
  else go(up, true);
}
