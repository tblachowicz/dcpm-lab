// The demo issuer, reached through each wallet origin's provisioning
// endpoint. It signs an SD-JWT VC for one of the lab's instruments (a card or
// a bank account), bound to the device key the wallet sends. Issuance is out
// of scope for the lab, so there is no enrolment or authentication: any wallet
// may ask for any lab instrument.
import { base64url, importPKCS8, SignJWT, type JWK } from "jose";
import { instrumentArtSvg } from "../shared/card-art.ts";
import { DEMO_ISSUER_KID } from "../shared/demo-issuer.ts";
import { DEMO_ISSUER, disclosureDigest, encodeDisclosure, publicJwk, SD_ALG, SD_JWT_VC_TYP } from "../shared/sd-jwt.ts";
import { artOf, INSTRUMENTS, VCT_FOR_KIND, type Instrument } from "../shared/wallets.ts";

export interface WalletApiDeps {
	/** PKCS#8 PEM of the demo issuer's signing key. */
	issuerKey: string;
}

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

export async function handleWalletApi(request: Request, deps: WalletApiDeps): Promise<Response> {
	const url = new URL(request.url);
	if (url.pathname !== "/api/provision") return json({ error: "not_found" }, 404);
	if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
	// Only the wallet's own pages provision its credentials.
	const origin = request.headers.get("origin");
	if (origin && origin !== url.origin) return json({ error: "forbidden" }, 403);

	let body: { instrumentId?: unknown; deviceKey?: unknown };
	try {
		body = (await request.json()) as typeof body;
	} catch {
		return json({ error: "bad_request" }, 400);
	}
	const instrument = INSTRUMENTS.find((i) => i.id === body.instrumentId);
	if (!instrument) return json({ error: "unknown_instrument" }, 404);
	const deviceKey = body.deviceKey as JWK | undefined;
	if (!isP256PublicKey(deviceKey)) return json({ error: "bad_device_key" }, 400);

	const signingKey = await importPKCS8(deps.issuerKey, "ES256");
	return json({ credential: await issueCredential(instrument, deviceKey, signingKey) });
}

function isP256PublicKey(jwk: JWK | undefined): jwk is JWK {
	return (
		typeof jwk === "object" && jwk !== null && jwk.kty === "EC" && jwk.crv === "P-256" &&
		typeof jwk.x === "string" && typeof jwk.y === "string" && !("d" in jwk)
	);
}

/** The instrument's claims, every one selectively disclosable. */
function claimsOf(instrument: Instrument): Record<string, string> {
	const art = `data:image/svg+xml,${encodeURIComponent(instrumentArtSvg(artOf(instrument)))}`;
	if (instrument.kind === "card") return { bank: instrument.bank, funding_type: instrument.fundingType, last4: instrument.last4, art };
	return { bank: instrument.bank, account_type: instrument.accountType, last4: instrument.last4, art };
}

/** Returns the SD-JWT VC `<issuer-jwt>~<disclosure>~...~` with every disclosure. */
export async function issueCredential(instrument: Instrument, deviceKey: JWK, issuerKey: CryptoKey): Promise<string> {
	const disclosures = Object.entries(claimsOf(instrument)).map(([name, value]) =>
		encodeDisclosure(base64url.encode(crypto.getRandomValues(new Uint8Array(16))), name, value),
	);
	const digests = await Promise.all(disclosures.map(disclosureDigest));
	const issuerJwt = await new SignJWT({
		vct: VCT_FOR_KIND[instrument.kind],
		cnf: { jwk: publicJwk(deviceKey) },
		// Sorted, so the order of the digests says nothing about the claims.
		_sd: digests.sort(),
		_sd_alg: SD_ALG,
	})
		.setProtectedHeader({ alg: "ES256", typ: SD_JWT_VC_TYP, kid: DEMO_ISSUER_KID })
		.setIssuer(DEMO_ISSUER)
		.setIssuedAt()
		.sign(issuerKey);
	return [issuerJwt, ...disclosures].join("~") + "~";
}
