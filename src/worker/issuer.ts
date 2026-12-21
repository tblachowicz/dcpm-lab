// The demo issuer, reached through each wallet origin's provisioning
// endpoint. It signs an SD-JWT VC for one of the lab's instruments (a card or
// a bank account), bound to the device key the wallet sends. Issuance is out
// of scope for the lab, so there is no enrolment or authentication: any wallet
// may ask for any lab instrument.
import { base64url, importPKCS8, SignJWT, type JWK } from "jose";
import { instrumentArtSvg } from "../shared/card-art.ts";
import { PAYMENT_CARD_VCT_INTEGRITY } from "../shared/checkout.ts";
import { DEMO_ISSUER_KID } from "../shared/demo-issuer.ts";
import { DEMO_ISSUER, disclosureDigest, encodeDisclosure, publicJwk, SD_ALG, SD_JWT_VC_TYP } from "../shared/sd-jwt.ts";
import { artOf, FUNDING_TYPE_NAMES, instrumentName, INSTRUMENTS, VCT_FOR_KIND, type Card, type Instrument } from "../shared/wallets.ts";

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
	const credential = await issueCredential(instrument, deviceKey, signingKey);
	return json(instrument.kind === "card" ? { credential, credential_metadata: cardMetadata(instrument) } : { credential });
}

function isP256PublicKey(jwk: JWK | undefined): jwk is JWK {
	return (
		typeof jwk === "object" && jwk !== null && jwk.kty === "EC" && jwk.crv === "P-256" &&
		typeof jwk.x === "string" && typeof jwk.y === "string" && !("d" in jwk)
	);
}

/** The lab has no card networks; DPC requires the claim, so it carries a placeholder. */
const NETWORK = "demonet";
const CARD_LIFETIME = "365d";

const artUri = (instrument: Instrument) => `data:image/svg+xml,${encodeURIComponent(instrumentArtSvg(artOf(instrument)))}`;

/**
 * What a DPC card looks like and ends in travels beside the credential, never in
 * it (EMVCo DPC schema 1.8, section A.6).
 */
export function cardMetadata(card: Card) {
	const art = artUri(card);
	const alias = instrumentName(card);
	return {
		display: [{ name: alias, locale: "en-US", background_image: { uri: art } }],
		"urn:emvco:dpc:card:meta:1": {
			display: [{
				locale: "en-US",
				type: { code: card.fundingType.toUpperCase(), label: `${FUNDING_TYPE_NAMES[card.fundingType]} Card` },
				last_four: card.last4,
				alias,
				card_art: [{ theme: "DEFAULT", image_url: art }],
				issuer: { branding: { name: card.bank } },
			}],
		},
	};
}

/**
 * The instrument's claims, every one selectively disclosable. A card has the DPC
 * claims (schema 1.8, section A.2.3); a bank account the lab's own.
 */
function claimsOf(instrument: Instrument): Record<string, string> {
	if (instrument.kind === "card") return { credential_id: instrument.credentialId, card_id: instrument.cardId, network: NETWORK };
	return { bank: instrument.bank, account_type: instrument.accountType, last4: instrument.last4, art: artUri(instrument) };
}

/** Returns the SD-JWT VC `<issuer-jwt>~<disclosure>~...~` with every disclosure. */
export async function issueCredential(instrument: Instrument, deviceKey: JWK, issuerKey: CryptoKey): Promise<string> {
	const disclosures = Object.entries(claimsOf(instrument)).map(([name, value]) =>
		encodeDisclosure(base64url.encode(crypto.getRandomValues(new Uint8Array(16))), name, value),
	);
	const digests = await Promise.all(disclosures.map(disclosureDigest));
	const jwt = new SignJWT({
		vct: VCT_FOR_KIND[instrument.kind],
		...(instrument.kind === "card" ? { "vct#integrity": PAYMENT_CARD_VCT_INTEGRITY } : {}),
		cnf: { jwk: publicJwk(deviceKey) },
		// Sorted, so the order of the digests says nothing about the claims.
		_sd: digests.sort(),
		_sd_alg: SD_ALG,
	})
		.setProtectedHeader({ alg: "ES256", typ: SD_JWT_VC_TYP, kid: DEMO_ISSUER_KID })
		.setIssuer(DEMO_ISSUER)
		.setIssuedAt();
	if (instrument.kind === "card") jwt.setExpirationTime(CARD_LIFETIME);
	const issuerJwt = await jwt.sign(issuerKey);
	return [issuerJwt, ...disclosures].join("~") + "~";
}
