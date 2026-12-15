// Public key of the lab's demo card issuer. The private key is the Worker
// secret DEMO_ISSUER_KEY (certs/private/demo-issuer.key, never committed).
// The shop server pins it in place of an issuer trust framework, which is out
// of scope (DESIGN.md, "Scope").
import type { JWK } from "jose";

export const DEMO_ISSUER_KID = "demo-issuer-1";

export const DEMO_ISSUER_PUBLIC_JWK: JWK = {
	kty: "EC",
	crv: "P-256",
	x: "tM5ubu3YTyVEvo1o3cGot6qk0JpbTdfIT44X7nvgzfs",
	y: "wvzz-orSDHlg02Wo2yraUJ5KQvuS-GYkI-EZ4_ydCW4",
	kid: DEMO_ISSUER_KID,
};
