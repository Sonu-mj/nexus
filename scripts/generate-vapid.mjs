// Generate a VAPID key pair locally (Rs 0, standard Web Push).
// Run ONCE on your own machine:  node scripts/generate-vapid.mjs
// Put the PUBLIC key in wrangler.toml var VAPID_PUBLIC_KEY.
// Put the PRIVATE key as Worker secret VAPID_PRIVATE_KEY only
// (Cloudflare dashboard > nexus-api > Settings > Variables and secrets,
// or: npx wrangler secret put VAPID_PRIVATE_KEY). Never commit it,
// never paste it in chat.
const keys = await crypto.subtle.generateKey(
  { name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const pub = new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey));
const jwk = await crypto.subtle.exportKey("jwk", keys.privateKey);
const b64u = bytes => Buffer.from(bytes).toString("base64url");
console.log("VAPID_PUBLIC_KEY (wrangler.toml [vars]):");
console.log(b64u(pub));
console.log("");
console.log("VAPID_PRIVATE_KEY (Worker SECRET only - do not commit or share):");
console.log(jwk.d);
