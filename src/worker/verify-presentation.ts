// The shop server's checks on an SD-JWT VC presentation with a key binding JWT
// (RFC 9901 section 7, OpenID4VP Appendix B.3), bound to one authorization attempt.
import { compactVerify, decodeProtectedHeader, importJWK, type JWK } from "jose";
import {
	decodeDisclosure,
	disclosureDigest,
	KB_JWT_TYP,
	SD_ALG,
	SD_JWT_VC_TYP,
	sha256,
	splitSdJwt,
	TRANSACTION_DATA_HASH_ALG,
} from "../shared/sd-jwt.ts";

export interface Expectations {
	/** Public key of the issuer the verifier trusts. */
	issuerKey: JWK;
	/** The credential type the matched Credential Query asked for. */
	vct: string;
	nonce: string;
	/** `origin:` followed by the shop's origin. */
	audience: string;
	/** The transaction_data strings of the signed request. */
	transactionData: string[];
	/** Claims the DCQL query asked for. */
	requiredClaims: string[];
	now?: number;
}

/** Each check the merchant console shows. All must pass. */
export interface PresentationChecks {
	issuerSignature: boolean;
	credentialType: boolean;
	disclosures: boolean;
	holderBinding: boolean;
	nonce: boolean;
	audience: boolean;
	fresh: boolean;
	sdHash: boolean;
	amount: boolean;
	requestedClaims: boolean;
}

export interface VerifiedPresentation {
	ok: boolean;
	checks: PresentationChecks;
	/** Claims the holder disclosed, from verified disclosures only. */
	disclosed: Record<string, unknown>;
	/** How many selectively disclosable claims the holder kept back. */
	undisclosed: number;
	/** The KB-JWT nonce, for the single-use check. */
	nonce?: string;
}

/** Thrown when the presentation is too malformed to evaluate. */
export class MalformedPresentation extends Error {}

const MAX_AGE_S = 300;
const CLOCK_SKEW_S = 60;
const RESERVED_NAMES = new Set(["_sd", "...", "_sd_alg", "iss", "iat", "nbf", "exp", "cnf", "vct", "status", "sub"]);

function readJson(bytes: Uint8Array): Record<string, unknown> {
	const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
	if (typeof value !== "object" || value === null || Array.isArray(value)) throw new MalformedPresentation("JWT payload is not an object.");
	return value as Record<string, unknown>;
}

/** Verifies a JWS, returning its payload, or null if the signature or header does not match. */
async function verifyJws(jws: string, key: JWK, typ: string): Promise<Record<string, unknown> | null> {
	try {
		const header = decodeProtectedHeader(jws);
		if (header.typ !== typ || header.alg !== "ES256") return null;
		const { payload } = await compactVerify(jws, await importJWK(key, "ES256"), { algorithms: ["ES256"] });
		return readJson(payload);
	} catch (e) {
		if (e instanceof MalformedPresentation) throw e;
		return null;
	}
}

export async function verifyPresentation(presentation: string, expect: Expectations): Promise<VerifiedPresentation> {
	let parts: ReturnType<typeof splitSdJwt>;
	try {
		parts = splitSdJwt(presentation);
	} catch (e) {
		throw new MalformedPresentation((e as Error).message);
	}
	if (!parts.kbJwt) throw new MalformedPresentation("The presentation has no key binding JWT.");

	// 1. The credential: signed by the issuer, of the type the query asked for, bound to a key.
	const credential = await verifyJws(parts.issuerJwt, expect.issuerKey, SD_JWT_VC_TYP);
	const issuerSignature = credential !== null;
	const payload = credential ?? {};
	const expired = typeof payload.exp === "number" && payload.exp * 1000 < (expect.now ?? Date.now());
	const credentialType = payload.vct === expect.vct && payload._sd_alg === SD_ALG && !expired;

	// 2. Disclosures: each must match a digest the issuer signed, once.
	const digests = Array.isArray(payload._sd) ? (payload._sd as unknown[]) : [];
	const disclosed: Record<string, unknown> = {};
	let disclosures = issuerSignature;
	const seen = new Set<string>();
	for (const encoded of parts.disclosures) {
		const digest = await disclosureDigest(encoded);
		let claim: ReturnType<typeof decodeDisclosure>;
		try {
			claim = decodeDisclosure(encoded);
		} catch {
			disclosures = false;
			continue;
		}
		const ok = digests.includes(digest) && !seen.has(digest) && !RESERVED_NAMES.has(claim.name) && !(claim.name in disclosed) && !(claim.name in payload);
		seen.add(digest);
		if (ok) disclosed[claim.name] = claim.value;
		else disclosures = false;
	}

	// 3. Holder binding: the KB-JWT is signed by the key in the credential's cnf.
	const cnfKey = (payload.cnf as { jwk?: JWK } | undefined)?.jwk;
	const kb = cnfKey ? await verifyJws(parts.kbJwt, cnfKey, KB_JWT_TYP) : null;
	const holderBinding = kb !== null;
	const binding = kb ?? {};

	// 4. The KB-JWT binds this request: nonce, audience, time, the exact presentation, the amount.
	const now = Math.floor((expect.now ?? Date.now()) / 1000);
	const iat = typeof binding.iat === "number" ? binding.iat : NaN;
	const presented = presentation.slice(0, presentation.lastIndexOf("~") + 1);
	const hashAlg = binding.transaction_data_hashes_alg ?? TRANSACTION_DATA_HASH_ALG;
	const hashes = Array.isArray(binding.transaction_data_hashes) ? (binding.transaction_data_hashes as unknown[]) : [];
	const expectedHashes = await Promise.all(expect.transactionData.map(sha256));

	const checks: PresentationChecks = {
		issuerSignature,
		credentialType,
		disclosures,
		holderBinding,
		nonce: binding.nonce === expect.nonce,
		audience: binding.aud === expect.audience,
		fresh: iat <= now + CLOCK_SKEW_S && iat >= now - MAX_AGE_S,
		sdHash: binding.sd_hash === (await sha256(presented)),
		amount: hashAlg === TRANSACTION_DATA_HASH_ALG && hashes.length === expectedHashes.length && expectedHashes.every((h, i) => hashes[i] === h),
		requestedClaims: expect.requiredClaims.every((c) => c in disclosed),
	};
	return {
		ok: Object.values(checks).every(Boolean),
		checks,
		disclosed,
		undisclosed: Math.max(0, digests.length - Object.keys(disclosed).length),
		nonce: typeof binding.nonce === "string" ? binding.nonce : undefined,
	};
}
