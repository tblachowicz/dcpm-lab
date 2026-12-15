// The browser's attestation key, kept on the browser's origin as a
// non-extractable WebCrypto key, and the attestations it signs.
import { exportJWK, SignJWT, type JWK } from "jose";
import { publicJwk, sha256 } from "../../shared/sd-jwt.ts";
import { UA_ATTESTATION_TYP, type UaAttestationClaims } from "../../shared/ua-attestation.ts";
import type { Amount } from "../../shared/checkout.ts";

const DB_NAME = "dcpm-lab-browser";
const STORE = "keys";
const RECORD = "attestation";

function transact<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
	return new Promise((resolve, reject) => {
		const open = indexedDB.open(DB_NAME, 1);
		open.onupgradeneeded = () => open.result.createObjectStore(STORE);
		open.onerror = () => reject(open.error);
		open.onsuccess = () => {
			const db = open.result;
			const tx = db.transaction(STORE, mode);
			const req = run(tx.objectStore(STORE));
			tx.oncomplete = () => {
				db.close();
				resolve(req.result);
			};
			tx.onerror = tx.onabort = () => {
				db.close();
				reject(tx.error);
			};
		};
	});
}

const load = () => transact("readonly", (s) => s.get(RECORD) as IDBRequest<CryptoKeyPair | undefined>);

async function keyPair(): Promise<CryptoKeyPair> {
	const existing = await load();
	if (existing) return existing;
	const created = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"])) as CryptoKeyPair;
	try {
		// add, not put: if another browser page created the key meanwhile, keep that one.
		await transact("readwrite", (s) => s.add(created, RECORD));
		return created;
	} catch {
		return (await load())!;
	}
}

/** The public key wallets use to verify this browser's attestations. */
export async function attestationPublicKey(): Promise<JWK> {
	return publicJwk(await exportJWK((await keyPair()).publicKey));
}

export interface AttestationInput {
	wallet: string;
	requestJws: string;
	origin: string;
	amount: Amount;
	instrument: string;
	authTime: number;
}

/** Signs an attestation that the user authenticated for this request. */
export async function attest(input: AttestationInput): Promise<string> {
	const claims: Omit<UaAttestationClaims, "iat"> = {
		iss: location.origin,
		aud: input.wallet,
		request_hash: await sha256(input.requestJws),
		origin: input.origin,
		amount: input.amount,
		instrument: input.instrument,
		amr: ["fpt", "user"],
		auth_time: input.authTime,
	};
	return new SignJWT({ ...claims })
		.setProtectedHeader({ alg: "ES256", typ: UA_ATTESTATION_TYP })
		.setIssuedAt()
		.sign((await keyPair()).privateKey);
}
