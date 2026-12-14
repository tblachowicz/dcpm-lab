// The merchant's server: creates orders, signs the final presentation request
// at paymentauthorize, and decrypts the wallet's response.
import { base64url, compactDecrypt, exportJWK, generateKeyPair, importJWK, importPKCS8, SignJWT, type JWK } from "jose";
import { MERCHANT_CERT_PEM as merchantCertPem } from "../shared/merchant-cert.ts";
import { CART, CREDENTIAL_QUERY, TRANSACTION_DATA_TYPE, type PaymentTransactionData } from "../shared/checkout.ts";
import type { Attempt, Order, Orders } from "./orders.ts";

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
			return createOrder(deps);
		case "/api/sign-presentation-request":
			return signRequest(url.origin, body, deps);
		case "/api/complete":
			return complete(url.origin, body, deps);
		default:
			return json({ error: "not_found" }, 404);
	}
}

async function createOrder(deps: ShopDeps): Promise<Response> {
	const orderId = crypto.randomUUID();
	const order: Order = { orderId, items: CART.items, total: CART.total.amount, status: "created", attempts: [], usedNonces: [] };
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
	if (body.amount !== order.total.value || body.currency !== order.total.currency) return json({ error: "amount_mismatch" }, 409);

	const nonce = base64url.encode(crypto.getRandomValues(new Uint8Array(32)));
	const { publicKey, privateKey } = await generateKeyPair("ECDH-ES", { crv: "P-256", extractable: true });
	const kid = crypto.randomUUID();
	const encryptionPublic: JWK = { ...(await exportJWK(publicKey)), kid, use: "enc", alg: "ECDH-ES" };
	const encryptionPrivate: JWK = { ...(await exportJWK(privateKey)), kid };

	const payment: PaymentTransactionData = { type: TRANSACTION_DATA_TYPE, credential_ids: ["card"], amount: order.total };
	const transactionData = [base64url.encode(JSON.stringify(payment))];
	const attempt: Attempt = { nonce, encryptionKey: encryptionPrivate, transactionData, createdAt: Date.now() };
	if (!(await stub.addAttempt(attempt))) return json({ error: "order_closed" }, 409);

	const host = new URL(shopOrigin).hostname;
	const signingKey = await importPKCS8(deps.signingKey, "ES256");
	const requestObject = await new SignJWT({
		client_id: `x509_san_dns:${host}`,
		response_type: "vp_token",
		response_mode: "dc_api.jwt",
		nonce,
		expected_origins: [shopOrigin],
		dcql_query: CREDENTIAL_QUERY,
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

async function sha256(text: string): Promise<string> {
	return base64url.encode(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));
}

/** Decrypts the wallet's response and checks what step 2's placeholder presentation carries. */
async function complete(shopOrigin: string, body: Record<string, unknown>, deps: ShopDeps): Promise<Response> {
	const stub = orderStub(deps, body.orderId);
	const order = await stub?.get();
	if (!stub || !order) return json({ error: "unknown_order" }, 404);
	const jwe = (body.response as { data?: { response?: unknown } } | undefined)?.data?.response;
	if (typeof jwe !== "string") return json({ error: "bad_response" }, 400);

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

	const response = JSON.parse(new TextDecoder().decode(plaintext)) as { vp_token?: Record<string, string[]> };
	const encoded = response.vp_token?.card?.[0];
	if (!encoded) return json({ error: "no_presentation" }, 400);
	const presentation = JSON.parse(new TextDecoder().decode(base64url.decode(encoded))) as {
		claims: Record<string, string>;
		nonce: string;
		aud: string;
		transaction_data_hashes: string[];
	};

	const expectedHashes = await Promise.all(attempt!.transactionData.map(sha256));
	const checks = {
		nonce: presentation.nonce === attempt!.nonce,
		audience: presentation.aud === `origin:${shopOrigin}`,
		amount: expectedHashes.every((h) => presentation.transaction_data_hashes?.includes(h)),
	};
	if (!checks.nonce || !checks.audience || !checks.amount) return json({ error: "checks_failed", checks }, 400);

	const outcome = await stub.markPaid(presentation.nonce);
	if (outcome !== "paid") return json({ error: outcome }, 409);
	return json({ status: "paid", amount: order.total, disclosed: presentation.claims, checks });
}
