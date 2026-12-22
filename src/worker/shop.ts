// The merchant's server: creates orders, signs the final presentation request
// at paymentauthorize, and decrypts and verifies the wallet's response.
import { base64url, compactDecrypt, exportJWK, generateKeyPair, importJWK, importPKCS8, SignJWT, type JWK } from "jose";
import { MERCHANT_CERT_PEM as merchantCertPem } from "../shared/merchant-cert.ts";
import {
	CART,
	cartFor,
	credentialQueryFor,
	OFFERS,
	PRICINGS,
	QUERIES,
	queryIdsFor,
	MERCHANT_NAME,
	type Offer,
	type Pricing,
	type QueryId,
} from "../shared/checkout.ts";
import { DEMO_ISSUER_PUBLIC_JWK } from "../shared/demo-issuer.ts";
import { DCPM_TRANSACTION_DATA_TYPE, TRANSACTION_DATA_TYPE, type DcpmTransactionData, type PaymentTransactionData } from "../shared/transaction-data.ts";
import { publicOrigin } from "../shared/sites.ts";
import type { Attempt, Order, Orders } from "./orders.ts";
import { MalformedPresentation, verifyPresentation } from "./verify-presentation.ts";

export interface ShopDeps {
	orders: DurableObjectNamespace<Orders>;
	signingKey: string;
}

const REQUEST_LIFETIME_S = 120;

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const certificate = merchantCertPem.replace(/-----(BEGIN|END) CERTIFICATE-----/g, "").replace(/\s+/g, "");

function orderStub(deps: ShopDeps, orderId: unknown) {
	if (typeof orderId !== "string" || !/^[0-9a-f-]{36}$/.test(orderId)) return null;
	return deps.orders.get(deps.orders.idFromName(orderId));
}

async function readJson(request: Request): Promise<Record<string, unknown> | null> {
	try {
		const body = await request.json();
		return typeof body === "object" && body !== null ? (body as Record<string, unknown>) : null;
	} catch {
		return null;
	}
}

export async function handleShopApi(request: Request, deps: ShopDeps): Promise<Response> {
	const url = new URL(request.url);
	if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
	// Same-origin calls only: the signing endpoint must not serve other sites.
	const origin = request.headers.get("origin");
	if (origin && origin !== url.origin) return json({ error: "forbidden" }, 403);
	const body = await readJson(request);
	if (!body) return json({ error: "bad_request" }, 400);

	switch (url.pathname) {
		case "/api/orders":
			return createOrder(body, deps);
		case "/api/sign-presentation-request":
			return signRequest(publicOrigin(url.origin), body, deps);
		case "/api/complete":
			return complete(publicOrigin(url.origin), body, deps);
		default:
			return json({ error: "not_found" }, 404);
	}
}

/** An order for the mug, paid by the kinds of instrument the checkout button offers. */
async function createOrder(body: Record<string, unknown>, deps: ShopDeps): Promise<Response> {
	const offer = (body.offer ?? "card") as Offer;
	const pricing = (body.pricing ?? "flat") as Pricing;
	if (!OFFERS.includes(offer) || !PRICINGS.includes(pricing)) return json({ error: "bad_request" }, 400);
	const orderId = crypto.randomUUID();
	const order: Order = { orderId, items: CART.items, total: CART.total.amount, offer, pricing, status: "created", attempts: [], usedNonces: [] };
	await deps.orders.get(deps.orders.idFromName(orderId)).create(order);
	return json({ orderId, total: CART.total, displayItems: CART.items });
}

/**
 * Builds the request from server-side order state. The client sends only the
 * order and the total it expects, so this endpoint cannot sign arbitrary
 * requests (spec: "Handling authorization").
 */
async function signRequest(shopOrigin: string, body: Record<string, unknown>, deps: ShopDeps): Promise<Response> {
	const stub = orderStub(deps, body.orderId);
	const order = await stub?.get();
	if (!stub || !order) return json({ error: "unknown_order" }, 404);
	if (order.status !== "created") return json({ error: "order_closed" }, 409);
	// The price depends on the kind of instrument chosen. The amount binds to the
	// Credential Queries it is the price for (credential_ids), so a bank account
	// cannot authorize the card price.
	const credentialIds = queryIdsFor(order.offer).filter((id) => {
		const total = cartFor(id, order.pricing).total.amount;
		return body.amount === total.value && body.currency === total.currency;
	});
	if (credentialIds.length === 0) return json({ error: "amount_mismatch" }, 409);
	const price = cartFor(credentialIds[0]!, order.pricing).total.amount;

	const nonce = base64url.encode(crypto.getRandomValues(new Uint8Array(32)));
	const { publicKey, privateKey } = await generateKeyPair("ECDH-ES", { crv: "P-256", extractable: true });
	const kid = crypto.randomUUID();
	const encryptionPublic: JWK = { ...(await exportJWK(publicKey)), kid, use: "enc", alg: "ECDH-ES" };
	const encryptionPrivate: JWK = { ...(await exportJWK(privateKey)), kid };

	// Lab control "Signed amount differs": a merchant bug that signs one dollar
	// more than the total the user sees. The browser must refuse it.
	const signedAmount = (body.lab as { fault?: unknown } | undefined)?.fault === "amount" ? { ...price, value: (Number(price.value) + 1).toFixed(2) } : price;
	const payment: PaymentTransactionData = {
		type: TRANSACTION_DATA_TYPE,
		credential_ids: credentialIds,
		transaction_id: base64url.encode(crypto.getRandomValues(new Uint8Array(16))),
		amount: signedAmount,
		payee: { name: MERCHANT_NAME, website: `${shopOrigin}/` },
	};
	const dcpm: DcpmTransactionData = { type: DCPM_TRANSACTION_DATA_TYPE, credential_ids: credentialIds, amount: signedAmount };
	const transactionData = [dcpm, payment].map((entry) => base64url.encode(JSON.stringify(entry)));
	const attempt: Attempt = { nonce, encryptionKey: encryptionPrivate, transactionData, amount: signedAmount, credentialIds, createdAt: Date.now() };
	if (!(await stub.addAttempt(attempt))) return json({ error: "order_closed" }, 409);

	const host = new URL(shopOrigin).hostname;
	const signingKey = await importPKCS8(deps.signingKey, "ES256");
	const requestObject = await new SignJWT({
		client_id: `x509_san_dns:${host}`,
		response_type: "vp_token",
		response_mode: "dc_api.jwt",
		nonce,
		expected_origins: [shopOrigin],
		dcql_query: credentialQueryFor(order.offer),
		transaction_data: transactionData,
		client_metadata: {
			jwks: { keys: [encryptionPublic] },
			encrypted_response_enc_values_supported: ["A128GCM"],
			vp_formats_supported: { "dc+sd-jwt": { "sd-jwt_alg_values": ["ES256"], "kb-jwt_alg_values": ["ES256"] } },
		},
	})
		.setProtectedHeader({ alg: "ES256", typ: "oauth-authz-req+jwt", x5c: [certificate] })
		.setIssuedAt()
		.setExpirationTime(`${REQUEST_LIFETIME_S}s`)
		.sign(signingKey);

	return json({ protocol: "openid4vp-v1-signed", data: { request: requestObject } });
}

/** Decrypts the wallet's response and verifies the SD-JWT VC presentation inside. */
async function complete(shopOrigin: string, body: Record<string, unknown>, deps: ShopDeps): Promise<Response> {
	const stub = orderStub(deps, body.orderId);
	const order = await stub?.get();
	if (!stub || !order) return json({ error: "unknown_order" }, 404);
	const jwe = (body.response as { data?: { response?: unknown } } | undefined)?.data?.response;
	if (typeof jwe !== "string") return json({ error: "bad_response" }, 400);

	// The response key identifies the attempt, and with it the nonce and amount.
	let attempt: Attempt | undefined;
	let plaintext: Uint8Array;
	try {
		({ plaintext } = await compactDecrypt(jwe, async (header) => {
			attempt = order.attempts.find((a) => a.encryptionKey.kid === header.kid);
			if (!attempt) throw new Error("unknown key");
			return importJWK(attempt.encryptionKey, "ECDH-ES");
		}));
	} catch {
		return json({ error: "cannot_decrypt" }, 400);
	}

	// One presentation, for a Credential Query the signed amount applies to.
	let presentation: unknown;
	let queryId: QueryId | undefined;
	try {
		const response = JSON.parse(new TextDecoder().decode(plaintext)) as { vp_token?: Record<string, unknown> };
		const answered = Object.keys(response.vp_token ?? {});
		if (answered.length === 1 && attempt!.credentialIds.includes(answered[0] as QueryId)) {
			queryId = answered[0] as QueryId;
			presentation = (response.vp_token![queryId] as unknown[] | undefined)?.[0];
		}
	} catch {
		// Falls through to no_presentation.
	}
	if (typeof presentation !== "string" || !queryId) return json({ error: "no_presentation" }, 400);

	const query = QUERIES[queryId];
	let verified;
	try {
		verified = await verifyPresentation(presentation, {
			issuerKey: DEMO_ISSUER_PUBLIC_JWK,
			vct: query.meta.vct_values[0]!,
			nonce: attempt!.nonce,
			audience: `origin:${shopOrigin}`,
			transactionData: attempt!.transactionData,
			requiredClaims: query.claims.map((c) => c.path[0]!),
		});
	} catch (e) {
		if (e instanceof MalformedPresentation) return json({ error: "malformed_presentation", reason: e.message }, 400);
		throw e;
	}
	const { checks, disclosed, undisclosed } = verified;
	// For the lab inspector only: the decrypted presentation, which the merchant holds anyway.
	const lab = { presentation };
	if (!verified.ok) return json({ error: "checks_failed", checks, lab }, 400);

	const outcome = await stub.markPaid(verified.nonce!);
	if (outcome !== "paid") return json({ error: outcome, lab }, 409);
	return json({ status: "paid", amount: attempt!.amount, paidWith: queryId, disclosed, undisclosed, checks, lab });
}
