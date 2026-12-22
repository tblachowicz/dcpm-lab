// SD-JWT (RFC 9901) and SD-JWT VC pieces shared by the issuer (Worker), the
// holder (wallet) and the verifier (shop server). Only what the lab needs:
// flat, top-level selectively disclosable claims, SHA-256, ES256.
import { base64url, SignJWT, type JWK } from "jose";

/** Header `typ` of the issuer-signed JWT of an SD-JWT VC. */
export const SD_JWT_VC_TYP = "dc+sd-jwt";
/** Header `typ` of a key binding JWT. */
export const KB_JWT_TYP = "kb+jwt";
export const SD_ALG = "sha-256";
/** Default for transaction data hashes when the request names no algorithm (OpenID4VP Appendix B.3.3.1). */
export const TRANSACTION_DATA_HASH_ALG = "sha-256";

/** The demo card issuer. Its public key is pinned in demo-issuer.ts. */
export const DEMO_ISSUER = "https://credentials.dcpm-lab.loft70.dev";

export async function sha256(text: string): Promise<string> {
	return base64url.encode(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));
}

/** A disclosure: base64url of the JSON array [salt, claim name, claim value]. */
export function encodeDisclosure(salt: string, name: string, value: unknown): string {
	return base64url.encode(JSON.stringify([salt, name, value]));
}

export function decodeDisclosure(disclosure: string): { salt: string; name: string; value: unknown } {
	const parsed: unknown = JSON.parse(new TextDecoder().decode(base64url.decode(disclosure)));
	if (!Array.isArray(parsed) || parsed.length !== 3 || typeof parsed[0] !== "string" || typeof parsed[1] !== "string") {
		throw new Error("Not an object-property disclosure.");
	}
	return { salt: parsed[0], name: parsed[1], value: parsed[2] };
}

/** The digest the issuer puts in `_sd`: hash of the disclosure's ASCII form, base64url. */
export const disclosureDigest = sha256;

/** Splits `<issuer-jwt>~<disclosure>~...~[<kb-jwt>]` into its parts. */
export function splitSdJwt(sdJwt: string): { issuerJwt: string; disclosures: string[]; kbJwt: string } {
	const parts = sdJwt.split("~");
	if (parts.length < 2 || !parts[0]) throw new Error("Not an SD-JWT.");
	const disclosures = parts.slice(1, -1);
	if (disclosures.some((d) => !d)) throw new Error("Empty disclosure.");
	return { issuerJwt: parts[0], disclosures, kbJwt: parts.at(-1)! };
}

export interface KeyBindingInput {
	nonce: string;
	/** `origin:` followed by the origin of the requesting page (OpenID4VP Appendix A.4). */
	audience: string;
	/** The request's transaction_data strings, hashed as received (no base64url decoding). */
	transactionData: string[];
}

/**
 * The holder's presentation: the issuer JWT, only the disclosures for the
 * requested claims, and a key binding JWT signed with the device key that the
 * credential's `cnf` names.
 */
export async function presentSdJwt(
	credential: string,
	requestedClaims: string[],
	binding: KeyBindingInput,
	deviceKey: CryptoKey,
): Promise<string> {
	const { issuerJwt, disclosures } = splitSdJwt(credential);
	const chosen = disclosures.filter((d) => requestedClaims.includes(decodeDisclosure(d).name));
	const presented = [issuerJwt, ...chosen].join("~") + "~";
	const kbJwt = await new SignJWT({
		nonce: binding.nonce,
		sd_hash: await sha256(presented),
		// sha-256, the default: the request names no transaction_data_hashes_alg,
		// so the KB-JWT does not carry one either (OpenID4VP Appendix B.3.3.1).
		transaction_data_hashes: await Promise.all(binding.transactionData.map(sha256)),
	})
		.setProtectedHeader({ alg: "ES256", typ: KB_JWT_TYP })
		.setAudience(binding.audience)
		.setIssuedAt()
		.sign(deviceKey);
	return presented + kbJwt;
}

/** The public half of a device key, as it goes into `cnf.jwk`. */
export function publicJwk(jwk: JWK): JWK {
	const { kty, crv, x, y } = jwk;
	return { kty, crv, x, y };
}
