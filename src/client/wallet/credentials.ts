// The wallet's device key and card credentials, kept on the wallet's own
// origin. The private key is a non-extractable WebCrypto key: page script can
// sign with it but never read it.
import { exportJWK } from "jose";
import { publicJwk } from "../../shared/sd-jwt.ts";
import type { Instrument } from "../../shared/wallets.ts";

const DB_NAME = "dcpm-lab-wallet";
const STORE = "device";
// v3: cards are EMVCo DPC credentials with a card_id. A state saved under an older key is never read again.
const RECORD = "state-v3";

interface DeviceState {
	keyPair: CryptoKeyPair;
	/** SD-JWT VC per instrument id, each bound to keyPair.publicKey. */
	credentials: Record<string, string>;
}

function open(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open(DB_NAME, 1);
		request.onupgradeneeded = () => request.result.createObjectStore(STORE);
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
}

async function transact<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
	const db = await open();
	try {
		return await new Promise<T>((resolve, reject) => {
			const tx = db.transaction(STORE, mode);
			const request = run(tx.objectStore(STORE));
			tx.oncomplete = () => resolve(request.result);
			tx.onerror = () => reject(tx.error);
		});
	} finally {
		db.close();
	}
}

const load = () => transact<DeviceState | undefined>("readonly", (s) => s.get(RECORD) as IDBRequest<DeviceState | undefined>);
const save = (state: DeviceState) => transact("readwrite", (s) => s.put(state, RECORD));

/** Loads the device state, creating the device key on first use. */
async function deviceState(): Promise<DeviceState> {
	const existing = await load();
	if (existing) return existing;
	const keyPair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"])) as CryptoKeyPair;
	const state: DeviceState = { keyPair, credentials: {} };
	try {
		// add, not put: if another page created the key meanwhile, keep that one.
		await transact("readwrite", (s) => s.add(state, RECORD));
		return state;
	} catch {
		return (await load())!;
	}
}

/** Asks the demo issuer, through this wallet's provisioning endpoint, for a credential bound to the device key. */
async function provision(instrument: Instrument, keyPair: CryptoKeyPair): Promise<string> {
	const deviceKey = publicJwk(await exportJWK(keyPair.publicKey));
	const response = await fetch("/api/provision", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ instrumentId: instrument.id, deviceKey }),
	});
	if (!response.ok) throw new Error(`Provisioning failed (${response.status}).`);
	const { credential } = (await response.json()) as { credential: string };
	return credential;
}

export interface HeldCredential {
	credential: string;
	deviceKey: CryptoKey;
}

/** The instrument's credential and the key it is bound to, provisioning it if the wallet has none yet. */
export async function credentialFor(instrument: Instrument): Promise<HeldCredential> {
	const state = await deviceState();
	let credential = state.credentials[instrument.id];
	if (!credential) {
		credential = await provision(instrument, state.keyPair);
		// Re-read, so concurrent provisioning of another instrument is not lost.
		const latest = (await load()) ?? state;
		latest.credentials[instrument.id] = credential;
		await save(latest);
	}
	return { credential, deviceKey: state.keyPair.privateKey };
}
