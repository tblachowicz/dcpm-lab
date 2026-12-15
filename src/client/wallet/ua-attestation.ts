// The wallet's check of the browser's authentication attestation (spec:
// "Credential manager requirements"): it may skip its own fingerprint prompt
// only if the attestation comes from a browser it trusts and is bound to the
// current request. Otherwise it authenticates the user itself.
import { compactVerify, importJWK, type JWK } from "jose";
import type { PresentRequest } from "../../shared/protocol.ts";
import { sha256 } from "../../shared/sd-jwt.ts";
import { UA_ATTESTATION_MAX_AGE_S, UA_ATTESTATION_TYP, type UaAttestationClaims } from "../../shared/ua-attestation.ts";

export type AttestationCheck = { ok: true; claims: UaAttestationClaims } | { ok: false; reason: string };

export interface TrustedBrowser {
	origin: string;
	/** Its attestation key, as learned at sync; null if the wallet has none. */
	key: JWK | null;
}

export async function checkAttestation(present: PresentRequest, walletOrigin: string, browser: TrustedBrowser, now = Date.now() / 1000): Promise<AttestationCheck> {
	const token = present.uaAttestation;
	if (typeof token !== "string") return { ok: false, reason: "The browser sent no attestation." };
	const key = browser.key;
	if (!key) return { ok: false, reason: "This wallet trusts no browser to authenticate for it." };
	let claims: UaAttestationClaims;
	try {
		const { payload, protectedHeader } = await compactVerify(token, await importJWK(key, "ES256"));
		if (protectedHeader.typ !== UA_ATTESTATION_TYP) return { ok: false, reason: "The attestation has the wrong type." };
		claims = JSON.parse(new TextDecoder().decode(payload)) as UaAttestationClaims;
	} catch {
		return { ok: false, reason: "The attestation is not signed by the browser this wallet trusts." };
	}
	const request = present.request.data.request;
	if (claims.iss !== browser.origin || claims.aud !== walletOrigin) return { ok: false, reason: "The attestation is for another browser or wallet." };
	if (typeof request !== "string" || claims.request_hash !== (await sha256(request))) return { ok: false, reason: "The attestation is bound to another request." };
	if (claims.origin !== present.origin || claims.instrument !== present.instrumentId) return { ok: false, reason: "The attestation is for another merchant or card." };
	if (claims.amount?.value !== present.total.value || claims.amount?.currency !== present.total.currency) return { ok: false, reason: "The attestation is for another amount." };
	if (!(claims.auth_time <= now + 60 && claims.auth_time >= now - UA_ATTESTATION_MAX_AGE_S)) return { ok: false, reason: "The authentication is too old." };
	if (!claims.amr?.includes("fpt")) return { ok: false, reason: "The browser did not use a strong authentication method." };
	return { ok: true, claims };
}
