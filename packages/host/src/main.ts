// Starts the host. Settings come from the environment; see README.md.
import { Host } from "./server.ts";

const env = process.env;
const { AAP_ISSUER: issuer, AAP_CLIENT_ID: clientId, AAP_CLIENT_SECRET: clientSecret, AAP_LOCAL_NAME: localAccount } = env;
if (!localAccount && !(issuer && clientId)) {
  console.error("Set AAP_LOCAL_NAME to use this alone on your own computer, or AAP_ISSUER and AAP_CLIENT_ID to let people sign in. See packages/host/README.md.");
  process.exit(2);
}
const host = await Host.start({
  port: Number(env["AAP_PORT"] ?? 4600),
  path: env["AAP_DB"] ?? "aap.db",
  ...(env["AAP_URL"] ? { url: env["AAP_URL"] } : {}),
  ...(localAccount ? { localAccount } : { provider: { issuer: issuer!, clientId: clientId!, ...(clientSecret ? { clientSecret } : {}) } }),
});
console.log(`Open ${host.url}`);
