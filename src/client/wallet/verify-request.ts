// The wallet's checks on a signed OpenID4VP request before it shows anything
// to the user (spec: "Credential manager requirements").
import { compactVerify, importX509, type JWK } from "jose";
import { MERCHANT_CERT_PEM as merchantCertPem } from "../../shared/merchant-cert.ts";
import type { Amount } from "../../shared/checkout.ts";
import { defaultPayee, InvalidTransactionData, readTransactionData, type PaymentTransactionData } from "../../shared/transaction-data.ts";
import type { PresentRequest } from "../../shared/protocol.ts";

/**
 * Merchants this wallet trusts, pinned by certificate. A production wallet
 * would validate the x5c chain against its trust framework instead.
 */
const TRUSTED_MERCHANTS = [
	{ certificate: pemBody(merchantCertPem), hosts: ["shop.dcpm-lab.loft70.dev", "shop.dcpm-lab.localhost"] },
];

function pemBody(pem: string): string {
	return pem.replace(/-----(BEGIN|END) CERTIFICATE-----/g, "").replace(/\s+/g, "");
}

export interface VerifiedRequest {
	merchantHost: string;
	/** Who is paid, from the signed transaction data. */
	payeeName: string;
	clientId: string;
	nonce: string;
	amount: Amount;
	/** The id of the credential query this wallet's card answers. */
	queryId: string;
	/** Claim paths the merchant asked for. */
	claims: string[][];
	transactionData: string[];
	encryptionKey: JWK;
	encryptionEnc: string;
}

export class RequestRejected extends Error {}

const reject = (message: string): never => {
	throw new RequestRejected(message);
};

/** `vct` is the credential type of the instrument the browser invoked the wallet for. */
export async function verifyRequest(present: PresentRequest, vct: string): Promise<VerifiedRequest> {
	if (present.request.protocol !== "openid4vp-v1-signed") reject(`This wallet does not support "${present.request.protocol}".`);
	const jws = present.request.data.request;
	if (typeof jws !== "string") reject("The request object is missing.");

	// 1. Signature, by a merchant this wallet trusts.
	let trusted: (typeof TRUSTED_MERCHANTS)[number] | undefined;
	let payloadBytes: Uint8Array;
	try {
		const verified = await compactVerify(jws as string, async (header) => {
			if (header.typ !== "oauth-authz-req+jwt") reject("The request has the wrong type.");
			const leaf = header.x5c?.[0];
			trusted = TRUSTED_MERCHANTS.find((m) => m.certificate === leaf);
			if (!leaf || !trusted) reject("The request is signed by a merchant this wallet does not recognise.");
			return importX509(`-----BEGIN CERTIFICATE-----\n${leaf}\n-----END CERTIFICATE-----`, "ES256");
		});
		payloadBytes = verified.payload;
	} catch (e) {
		if (e instanceof RequestRejected) throw e;
		return reject("The request signature is not valid.");
	}
	const params = JSON.parse(new TextDecoder().decode(payloadBytes)) as Record<string, unknown>;

	// 2. The merchant identity the signature vouches for.
	const clientId = String(params.client_id ?? "");
	const host = clientId.startsWith("x509_san_dns:") ? clientId.slice("x509_san_dns:".length) : "";
	if (!trusted!.hosts.includes(host)) reject("The request's client_id does not match its certificate.");

	// 3. Origin binding: the browser-reported origin must be one the merchant listed.
	const expectedOrigins = params.expected_origins;
	if (!Array.isArray(expectedOrigins) || !expectedOrigins.includes(present.origin)) {
		reject(`The request was not made for ${present.origin}.`);
	}

	// 4. Freshness.
	if (typeof params.exp === "number" && params.exp * 1000 < Date.now()) reject("The request has expired.");
	if (typeof params.nonce !== "string" || params.nonce.length < 16) reject("The request has no usable nonce.");

	// 5. A query the chosen instrument's credential answers.
	const dcql = params.dcql_query as { credentials?: { id: string; format: string; meta?: { vct_values?: string[] }; claims?: { path: string[] }[] }[] };
	const query = dcql?.credentials?.find((q) => q.format === "dc+sd-jwt" && q.meta?.vct_values?.includes(vct));
	if (!query) reject("The request does not ask for this kind of credential.");

	// 6. The payment (FIDO DPC Transaction Context): one recognized element, whose
	// amount equals the total the browser showed.
	const transactionData = Array.isArray(params.transaction_data) ? (params.transaction_data as string[]) : [];
	let payment!: PaymentTransactionData;
	try {
		payment = readTransactionData(params.transaction_data);
	} catch (e) {
		reject(e instanceof InvalidTransactionData ? e.message : "The transaction data cannot be read.");
	}
	const { amount } = payment;
	if (amount.value !== present.total.value || amount.currency !== present.total.currency.toUpperCase()) {
		reject("The amount in the request differs from the amount shown by the browser.");
	}
	const payee = defaultPayee(payment.payee);
	// The amount must be one this credential may authorize: a price for another kind of instrument does not apply.
	if (!payment.credential_ids.includes(query!.id)) reject("The payment amount does not apply to this credential.");

	// 7. Where to send the encrypted response.
	if (params.response_mode !== "dc_api.jwt") reject("The request does not ask for an encrypted response.");
	const metadata = params.client_metadata as { jwks?: { keys?: JWK[] }; encrypted_response_enc_values_supported?: string[] } | undefined;
	const encryptionKey = metadata?.jwks?.keys?.find((k) => k.use === "enc" || k.alg === "ECDH-ES");
	if (!encryptionKey) reject("The request has no response encryption key.");

	return {
		merchantHost: host,
		payeeName: payee.name ?? new URL(payee.website!).host,
		clientId,
		nonce: params.nonce as string,
		amount,
		queryId: query!.id,
		claims: (query!.claims ?? []).map((c) => c.path),
		transactionData,
		encryptionKey: encryptionKey!,
		encryptionEnc: metadata?.encrypted_response_enc_values_supported?.[0] ?? "A128GCM",
	};
}
