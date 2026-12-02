import { createServer as createHttpsServer } from 'node:https';
import { readFileSync } from 'node:fs';
import { createApp } from './app.mjs';

const port = Number(process.env.PORT ?? 8080);
const host = process.env.HOST ?? '0.0.0.0';

const { server, handler } = createApp({
  dbPath: process.env.DB_PATH ?? './plans.db',
  adminToken: process.env.ADMIN_TOKEN ?? '',
  publicUrl: process.env.PUBLIC_URL ?? '',
});

server.listen(port, host, () => {
  console.log(`[planete] http://${host}:${port} — jetons ${process.env.ADMIN_TOKEN ? 'ok' : 'MANQUANT'}`);
});

// HTTPS facultatif (test sur téléphone / réseau local) : le GPS exige une origine sécurisée.
if (process.env.TLS_CERT && process.env.TLS_KEY) {
  const tlsPort = Number(process.env.TLS_PORT ?? 8443);
  const tls = createHttpsServer(
    { cert: readFileSync(process.env.TLS_CERT), key: readFileSync(process.env.TLS_KEY) },
    handler
  );
  tls.listen(tlsPort, host, () => console.log(`[planete] https://${host}:${tlsPort} (certificat local)`));
}
