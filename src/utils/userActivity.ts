// Opening/returning to the foreground and real interactions count as activity.
// An idle tab, token refresh, background polling and push delivery do not.
export function startUserActivityTracking(report: () => Promise<boolean | void>) {
  let disposed = false;
  let unavailable = false;
  let inFlight = false;
  let lastAttempt = -Infinity;
  const record = () => {
    if (disposed || unavailable || inFlight || document.visibilityState !== 'visible' || navigator.onLine === false) return;
    const now = Date.now();
    if (now-lastAttempt < 60000) return;
    lastAttempt = now;
    inFlight = true;
    void Promise.resolve().then(() => { if (!disposed) return report(); }).then(result => {
      if (result === false) unavailable = true;
    }).catch(() => { /* Activity tracking must not interrupt using the app. */ })
      .finally(() => { inFlight = false; });
  };
  const interactions = ['pointerdown','keydown','scroll'] as const;
  interactions.forEach(event => document.addEventListener(event,record,{ passive:true,capture:true }));
  document.addEventListener('visibilitychange',record);
  window.addEventListener('focus',record);
  window.addEventListener('online',record);
  record();
  return () => {
    disposed = true;
    interactions.forEach(event => document.removeEventListener(event,record,true));
    document.removeEventListener('visibilitychange',record);
    window.removeEventListener('focus',record);
    window.removeEventListener('online',record);
  };
}
