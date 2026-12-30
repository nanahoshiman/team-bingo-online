// Keep one background refresh in flight per room view. Manual updates stay immediate.
export function roomRefresh(read: () => Promise<boolean>) {
  let pending: Promise<void> | undefined;
  let retryAfter = 0;
  let delay = 8000;
  return function refresh() {
    if (pending) return pending;
    if (Date.now() < retryAfter) return Promise.resolve();
    pending = read().catch(() => false).then(ok => {
      delay = ok ? 8000 : Math.min(60000, delay * 2);
      retryAfter = Date.now() + (ok ? 1000 : delay);
    }).finally(() => { pending = undefined; });
    return pending;
  };
}
