// The browser's authentication attestation (spec: "Credential manager
// requirements", and the open issue "User-agent authentication attestation").
// The Digital Credentials API defines no way to convey one, so this format is
// the lab's own: a JWS signed with the browser's key, which the wallet learns
// when it synchronizes its instrument records with the browser.

export const UA_ATTESTATION_TYP = "dcpm-lab-ua-auth+jwt";

/** How long a wallet accepts an attestation after the user authenticated. */
export const UA_ATTESTATION_MAX_AGE_S = 120;

export interface UaAttestationClaims {
	/** The browser's origin. */
	iss: string;
	/** The wallet's origin. */
	aud: string;
	/** base64url SHA-256 of the signed request object (the JWS), binding the attestation to it. */
	request_hash: string;
	/** The merchant origin the browser saw. */
	origin: string;
	/** The total the user authenticated for. */
	amount: { currency: string; value: string };
	/** The wallet-scoped id of the chosen instrument. */
	instrument: string;
	/** Authentication methods (RFC 8176): fingerprint, user presence. */
	amr: string[];
	/** When the user authenticated. */
	auth_time: number;
	iat: number;
}
