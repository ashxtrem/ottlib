import { loadBootstrapConfig, resolveAppRoot } from './config/configStore.js';
import { createDatabase } from './db/db.js';
import { applyPendingRestore } from './db/restorePending.js';
import { buildApp } from './app.js';
import { DiscoveryService } from './services/discoveryService.js';
import { ServerInfoService } from './services/serverInfoService.js';

const config = await loadBootstrapConfig(resolveAppRoot()); applyPendingRestore(config.absoluteAppDataPath); const db = createDatabase(config.absoluteAppDataPath, { backupBeforeMigrate: true }); const app = buildApp(db, config.absoluteAppDataPath, config.port, { localMaintenanceOnly: config.localMaintenanceOnly });
await app.hlsSessions.start();
await app.listen({ host: '0.0.0.0', port: config.port });
void app.pictureArea.runPending(); // background and never rejects; a scan started meanwhile joins this pass
void app.credits.runPending(); // same for the credits chapter pass
app.startTitleExtrasBackfill(); // once per start: a metadata refresh for matched titles without extras, unless a metadata run is active
if (config.advertise) {
  const info = new ServerInfoService(config.port); const discovery = new DiscoveryService(app.log);
  discovery.start(info.name(), config.port, info.get().addresses);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => {
    setTimeout(() => process.exit(0), 2_000).unref(); // never let a slow mDNS goodbye block shutdown
    void discovery.stop().then(() => app.close()).finally(() => process.exit(0));
  });
}
