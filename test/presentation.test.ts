import { base64url, exportJWK, exportPKCS8, generateKeyPair, SignJWT, type JWK } from "jose";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { BANK_ACCOUNT_VCT, PAYMENT_CARD_VCT } from "../src/shared/checkout.ts";
import { decodeDisclosure, disclosureDigest, encodeDisclosure, presentSdJwt, sha256, splitSdJwt } from "../src/shared/sd-jwt.ts";
import { INSTRUMENTS } from "../src/shared/wallets.ts";
import { handleWalletApi, issueCredential } from "../src/worker/issuer.ts";
import { MalformedPresentation, verifyPresentation, type Expectations } from "../src/worker/verify-presentation.ts";

const MASTERCARD = INSTRUMENTS.find((i) => i.kind === "card")!;
const CHECKING = INSTRUMENTS.find((i) => i.kind === "bank")!;
const ORIGIN = "https://shop.dcpm-lab.loft70.net";
const transactionData = [base64url.encode(JSON.stringify({ type: "digital-credential-payment", credential_ids: ["card"], amount: { currency: "USD", value: "22.50" } }))];
const binding = { nonce: "n-0123456789abcdef", audience: `origin:${ORIGIN}`, transactionData };

let issuer: CryptoKeyPair;
let issuerJwk: JWK;
let device: CryptoKeyPair;
let deviceJwk: JWK;
let credential: string;

const expectations = (over: Partial<Expectations> = {}): Expectations => ({
	issuerKey: issuerJwk,
	vct: PAYMENT_CARD_VCT,
	nonce: binding.nonce,
	audience: binding.audience,
	transactionData,
	requiredClaims: ["network", "last4"],
	...over,
});

const failed = (checks: object) => Object.entries(checks).filter(([, ok]) => !ok).map(([k]) => k);

beforeAll(async () => {
	issuer = await generateKeyPair("ES256", { extractable: true });
	issuerJwk = await exportJWK(issuer.publicKey);
	device = await generateKeyPair("ES256");
	deviceJwk = await exportJWK(device.publicKey);
	credential = await issueCredential(MASTERCARD, deviceJwk, issuer.privateKey);
});

describe("issued credential", () => {
	it("is an SD-JWT VC with every card claim selectively disclosable and bound to the device key", async () => {
		const { issuerJwt, disclosures, kbJwt } = splitSdJwt(credential);
		expect(kbJwt).toBe("");
		const payload = JSON.parse(new TextDecoder().decode(base64url.decode(issuerJwt.split(".")[1]!)));
		expect(payload).toMatchObject({ vct: PAYMENT_CARD_VCT, _sd_alg: "sha-256", cnf: { jwk: { kty: "EC", crv: "P-256", x: deviceJwk.x, y: deviceJwk.y } } });
		expect(payload).not.toHaveProperty("network");
		expect(disclosures.map((d) => decodeDisclosure(d).name).sort()).toEqual(["art", "last4", "network"]);
		expect([...(payload._sd as string[])].sort()).toEqual((await Promise.all(disclosures.map(disclosureDigest))).sort());
	});
});

describe("bank account credential", () => {
	it("is an SD-JWT VC of the bank account type with its own claims", async () => {
		const bank = await issueCredential(CHECKING, deviceJwk, issuer.privateKey);
		const { issuerJwt, disclosures } = splitSdJwt(bank);
		const payload = JSON.parse(new TextDecoder().decode(base64url.decode(issuerJwt.split(".")[1]!)));
		expect(payload.vct).toBe(BANK_ACCOUNT_VCT);
		expect(disclosures.map((d) => decodeDisclosure(d).name).sort()).toEqual(["account_type", "art", "bank", "last4"]);
	});

	it("verifies only where the query asked for a bank account", async () => {
		const bank = await issueCredential(CHECKING, deviceJwk, issuer.privateKey);
		const presentation = await presentSdJwt(bank, ["bank", "last4"], binding, device.privateKey);
		const asBank = await verifyPresentation(presentation, expectations({ vct: BANK_ACCOUNT_VCT, requiredClaims: ["bank", "last4"] }));
		expect(failed(asBank.checks)).toEqual([]);
		expect(asBank.disclosed).toEqual({ bank: "Lab Bank", last4: "6789" });
		// A bank account presented where a card was asked for fails the type check.
		const asCard = await verifyPresentation(presentation, expectations({ requiredClaims: ["bank", "last4"] }));
		expect(failed(asCard.checks)).toEqual(["credentialType"]);
	});
});

describe("provisioning endpoint", () => {
	const provision = async (body: unknown, headers: Record<string, string> = {}) => {
		const issuerKey = await exportPKCS8(issuer.privateKey);
		return handleWalletApi(
			new Request("https://yellow-wallet.dcpm-lab.loft70.net/api/provision", { method: "POST", headers, body: JSON.stringify(body) }),
			{ issuerKey },
		);
	};

	it("issues a credential for a lab card bound to the given public key", async () => {
		const response = await provision({ instrumentId: MASTERCARD.id, deviceKey: deviceJwk });
		expect(response.status).toBe(200);
		const { credential } = (await response.json()) as { credential: string };
		expect(splitSdJwt(credential).disclosures).toHaveLength(3);
	});

	it("refuses unknown instruments, private keys and other origins", async () => {
		expect((await provision({ instrumentId: "card-x", deviceKey: deviceJwk })).status).toBe(404);
		expect((await provision({ instrumentId: MASTERCARD.id, deviceKey: await exportJWK(issuer.privateKey) })).status).toBe(400);
		expect((await provision({ instrumentId: MASTERCARD.id, deviceKey: deviceJwk }, { origin: "https://shop.dcpm-lab.loft70.net" })).status).toBe(403);
	});
});

describe("verifyPresentation", () => {
	it("accepts a presentation of the requested claims bound to this request", async () => {
		const presentation = await presentSdJwt(credential, ["network", "last4"], binding, device.privateKey);
		const result = await verifyPresentation(presentation, expectations());
		expect(failed(result.checks as unknown as Record<string, boolean>)).toEqual([]);
		expect(result.ok).toBe(true);
		expect(result.disclosed).toEqual({ network: "mastercard", last4: "4444" });
		expect(result.undisclosed).toBe(1);
		expect(result.nonce).toBe(binding.nonce);
	});

	it("rejects another nonce, audience or amount", async () => {
		const presentation = await presentSdJwt(credential, ["network", "last4"], binding, device.privateKey);
		const otherAmount = [base64url.encode(JSON.stringify({ type: "digital-credential-payment", credential_ids: ["card"], amount: { currency: "USD", value: "1.00" } }))];
		expect(failed((await verifyPresentation(presentation, expectations({ nonce: "other-nonce-000000" }))).checks as never)).toEqual(["nonce"]);
		expect(failed((await verifyPresentation(presentation, expectations({ audience: "origin:https://attacker.example" }))).checks as never)).toEqual(["audience"]);
		expect(failed((await verifyPresentation(presentation, expectations({ transactionData: otherAmount }))).checks as never)).toEqual(["amount"]);
	});

	it("rejects a key binding JWT not signed by the credential's key", async () => {
		const other = await generateKeyPair("ES256");
		const presentation = await presentSdJwt(credential, ["network", "last4"], binding, other.privateKey);
		const result = await verifyPresentation(presentation, expectations());
		expect(result.ok).toBe(false);
		expect(result.checks.holderBinding).toBe(false);
	});

	it("rejects a credential not signed by the trusted issuer", async () => {
		const rogue = await generateKeyPair("ES256");
		const forged = await issueCredential(MASTERCARD, deviceJwk, rogue.privateKey);
		const result = await verifyPresentation(await presentSdJwt(forged, ["network", "last4"], binding, device.privateKey), expectations());
		expect(result.checks.issuerSignature).toBe(false);
		expect(result.ok).toBe(false);
	});

	it("rejects a disclosure the issuer did not sign", async () => {
		const presentation = await presentSdJwt(credential, ["network"], binding, device.privateKey);
		const { issuerJwt, kbJwt } = splitSdJwt(presentation);
		const fake = encodeDisclosure("salt", "last4", "9999");
		const network = splitSdJwt(presentation).disclosures[0]!;
		// Re-sign the KB-JWT over the altered presentation so only the disclosure check can catch it.
		const altered = `${issuerJwt}~${network}~${fake}~`;
		const kb = await new SignJWT({ nonce: binding.nonce, sd_hash: await sha256(altered), transaction_data_hashes: await Promise.all(transactionData.map(sha256)) })
			.setProtectedHeader({ alg: "ES256", typ: "kb+jwt" })
			.setAudience(binding.audience)
			.setIssuedAt()
			.sign(device.privateKey);
		expect(kbJwt).not.toBe("");
		const result = await verifyPresentation(altered + kb, expectations());
		expect(failed(result.checks as never)).toEqual(["disclosures", "requestedClaims"]);
		expect(result.disclosed).toEqual({ network: "mastercard" });
	});

	it("rejects a disclosure added after the holder signed", async () => {
		const presentation = await presentSdJwt(credential, ["network", "last4"], binding, device.privateKey);
		const art = splitSdJwt(credential).disclosures.find((d) => decodeDisclosure(d).name === "art")!;
		const i = presentation.lastIndexOf("~");
		const result = await verifyPresentation(`${presentation.slice(0, i)}~${art}${presentation.slice(i)}`, expectations());
		expect(failed(result.checks as never)).toEqual(["sdHash"]);
	});

	it("rejects a presentation that withholds a requested claim", async () => {
		const result = await verifyPresentation(await presentSdJwt(credential, ["network"], binding, device.privateKey), expectations());
		expect(failed(result.checks as never)).toEqual(["requestedClaims"]);
	});

	it("rejects a stale key binding JWT", async () => {
		const presentation = await presentSdJwt(credential, ["network", "last4"], binding, device.privateKey);
		const result = await verifyPresentation(presentation, expectations({ now: Date.now() + 10 * 60_000 }));
		expect(failed(result.checks as never)).toEqual(["fresh"]);
	});

	it("treats a presentation without a key binding JWT as malformed", async () => {
		await expect(verifyPresentation(credential, expectations())).rejects.toBeInstanceOf(MalformedPresentation);
	});
});
