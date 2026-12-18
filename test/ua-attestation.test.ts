// The wallet's check of the browser's authentication attestation (spec:
// "Credential manager requirements"): accepted only from the trusted browser
// and bound to the current request; anything else makes the wallet fall back.
import { exportJWK, generateKeyPair, SignJWT, type JWK } from "jose";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import type { PresentRequest } from "../src/shared/protocol.ts";
import { publicJwk, sha256 } from "../src/shared/sd-jwt.ts";
import { UA_ATTESTATION_TYP, type UaAttestationClaims } from "../src/shared/ua-attestation.ts";
import { checkAttestation, type TrustedBrowser } from "../src/client/wallet/ua-attestation.ts";

const BROWSER = "https://browser.dcpm-lab.loft70.net";
const WALLET = "https://yellow-wallet.dcpm-lab.loft70.net";
const SHOP = "https://shop.dcpm-lab.loft70.net";
const REQUEST_JWS = "eyJhbGciOiJFUzI1NiJ9.eyJub25jZSI6Im4ifQ.c2ln";
const NOW = 1_800_000_000;

let browserKey: CryptoKeyPair;
let trusted: TrustedBrowser;

const present = (uaAttestation?: string, over: Partial<PresentRequest> = {}): PresentRequest => ({
	type: "dcpm:present",
	request: { protocol: "openid4vp-v1-signed", data: { request: REQUEST_JWS } },
	origin: SHOP,
	total: { currency: "USD", value: "22.50" },
	instrumentId: "card-mc-4444",
	...(uaAttestation ? { uaAttestation } : {}),
	...over,
});

async function attestation(over: Partial<UaAttestationClaims> = {}, key = browserKey.privateKey, typ = UA_ATTESTATION_TYP): Promise<string> {
	const claims: UaAttestationClaims = {
		iss: BROWSER,
		aud: WALLET,
		request_hash: await sha256(REQUEST_JWS),
		origin: SHOP,
		amount: { currency: "USD", value: "22.50" },
		instrument: "card-mc-4444",
		amr: ["fpt", "user"],
		auth_time: NOW - 5,
		iat: NOW,
		...over,
	};
	return new SignJWT({ ...claims }).setProtectedHeader({ alg: "ES256", typ }).sign(key);
}

beforeAll(async () => {
	browserKey = await generateKeyPair("ES256", { extractable: true });
	trusted = { origin: BROWSER, key: publicJwk(await exportJWK(browserKey.publicKey)) };
});

describe("browser authentication attestation", () => {
	it("is accepted from the trusted browser when bound to this request", async () => {
		const check = await checkAttestation(present(await attestation()), WALLET, trusted, NOW);
		expect(check.ok).toBe(true);
	});

	it("is refused when absent, or when the wallet trusts no browser", async () => {
		expect((await checkAttestation(present(), WALLET, trusted, NOW)).ok).toBe(false);
		expect((await checkAttestation(present(await attestation()), WALLET, { origin: BROWSER, key: null }, NOW)).ok).toBe(false);
	});

	it("is refused when signed by another key", async () => {
		const other = await generateKeyPair("ES256");
		expect((await checkAttestation(present(await attestation({}, other.privateKey)), WALLET, trusted, NOW)).ok).toBe(false);
	});

	it("is refused with the wrong type", async () => {
		expect((await checkAttestation(present(await attestation({}, browserKey.privateKey, "JWT")), WALLET, trusted, NOW)).ok).toBe(false);
	});

	const mismatches: [string, Partial<UaAttestationClaims>][] = [
		["another request", { request_hash: "AAAA" }],
		["another wallet", { aud: "https://orange-wallet.dcpm-lab.loft70.net" }],
		["another browser origin", { iss: "https://evil.example" }],
		["another merchant", { origin: "https://evil.example" }],
		["another card", { instrument: "card-purple-credit-1111" }],
		["another amount", { amount: { currency: "USD", value: "1.00" } }],
		["an old authentication", { auth_time: NOW - 600 }],
		["a weak method", { amr: ["user"] }],
	];
	for (const [name, over] of mismatches) {
		it(`is refused for ${name}`, async () => {
			const check = await checkAttestation(present(await attestation(over)), WALLET, trusted, NOW);
			expect(check.ok).toBe(false);
		});
	}

	it("is refused when the request it came with is not the one it is bound to", async () => {
		const token = await attestation();
		const swapped = present(token, { request: { protocol: "openid4vp-v1-signed", data: { request: `${REQUEST_JWS}x` } } });
		expect((await checkAttestation(swapped, WALLET, trusted, NOW)).ok).toBe(false);
	});
});

// Keep the trusted key public-only, as the sync handshake does.
it("trusts only a public key", () => {
	expect("d" in (trusted.key as JWK)).toBe(false);
});
