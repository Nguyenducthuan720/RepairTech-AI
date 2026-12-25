// Never fall back to libpq's default local port. Docker's db:5432 belongs
// to the private Compose network, not to the Windows PostgreSQL service.
export function repairTechUrl(raw: string | undefined, container: boolean, testing = false) {
  // The disposable Windows test cluster can run while the thesis DB is online.
  const target = container ? 'db:5432' : '127.0.0.1:5433';
  const path = testing ? '/repairtech_test' : '/repairtech_ai';
  const error = new Error('RepairTech requires repairtech_api on ' + target + path);
  if (!raw) throw error;
  let url: URL;
  try { url = new URL(raw); } catch { throw error; }
  const isolatedTest = testing && !container && url.host === '127.0.0.1:55433';
  if (url.protocol !== 'postgresql:' || (url.host !== target && !isolatedTest) ||
      url.username !== 'repairtech_api' || !url.password || url.search || url.hash ||
      url.pathname !== path) {
    throw error;
  }
  return url.href;
}
