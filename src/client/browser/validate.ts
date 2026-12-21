// The browser's checks on the merchant's signed request, following the spec's
// "validate the signed request" steps. The browser reads the JWS payload but
// does not verify the signature: the credential manager does that.
import { base64url } from "jose";
import type { Amount } from "../../shared/checkout.ts";
import type { DigitalCredentialSignedRequest, SerializedError } from "../../shared/protocol.ts";
import { DCPM_TRANSACTION_DATA_TYPE } from "../../shared/transaction-data.ts";

export const SUPPORTED_PROTOCOLS = ["openid4vp-v1-signed", "openid4vp-v1-multisigned", "org-iso-mdoc"];

export type ValidationResult = { ok: true; params?: Record<string, unknown> } | { ok: false; error: SerializedError };

const typeError = (message: string): ValidationResult => ({ ok: false, error: { name: "TypeError", message } });
const securityError = (message: string): ValidationResult => ({ ok: false, error: { name: "SecurityError", message } });

function decodeJson(segment: string): unknown {
	return JSON.parse(new TextDecoder().decode(base64url.decode(segment)));
}

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Same members and array elements, recursively; member order is not significant. */
export function structurallyEqual(a: unknown, b: unknown): boolean {
	if (Array.isArray(a) || Array.isArray(b)) {
		return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => structurallyEqual(v, b[i]));
	}
	if (isObject(a) || isObject(b)) {
		if (!isObject(a) || !isObject(b)) return false;
		const keys = Object.keys(a);
		return keys.length === Object.keys(b).length && keys.every((k) => k in b && structurallyEqual(a[k], b[k]));
	}
	return a === b;
}

export function validateSignedRequest(
	signedRequest: DigitalCredentialSignedRequest,
	credentialQuery: unknown,
	total: Amount,
): ValidationResult {
	const { protocol, data } = signedRequest;
	if (!SUPPORTED_PROTOCOLS.includes(protocol)) return typeError(`Unsupported or unsigned protocol "${protocol}".`);
	if (protocol === "org-iso-mdoc") return { ok: true };

	const member = protocol === "openid4vp-v1-signed" ? data.request : data.payload;
	if (typeof member !== "string") return typeError("The signed request is missing.");
	const payload = protocol === "openid4vp-v1-signed" ? member.split(".")[1] : member;
	if (protocol === "openid4vp-v1-signed" && member.split(".").length !== 3) {
		return typeError("The request is not in JWS Compact Serialization.");
	}

	let params: unknown;
	try {
		params = decodeJson(payload ?? "");
	} catch {
		return typeError("The request payload cannot be decoded.");
	}
	if (!isObject(params)) return typeError("The request payload is not a JSON object.");

	const transactionData = params.transaction_data;
	if (!Array.isArray(transactionData)) return typeError("The request has no transaction_data.");
	const entries: Record<string, unknown>[] = [];
	for (const item of transactionData) {
		let entry: unknown;
		try {
			entry = typeof item === "string" ? decodeJson(item) : undefined;
		} catch {
			return typeError("A transaction_data entry cannot be decoded.");
		}
		if (!isObject(entry)) return typeError("A transaction_data entry is malformed.");
		if (entry.type === DCPM_TRANSACTION_DATA_TYPE) entries.push(entry);
	}
	if (entries.length !== 1) return typeError("The request must carry exactly one payment transaction data entry.");

	const amount = entries[0]!.amount;
	if (!isObject(amount) || typeof amount.currency !== "string" || typeof amount.value !== "string") {
		return typeError("The payment transaction data amount is malformed.");
	}
	if (amount.value !== total.value || amount.currency.toUpperCase() !== total.currency.toUpperCase()) {
		return securityError(`The signed amount ${amount.currency} ${amount.value} does not match the total ${total.currency} ${total.value}.`);
	}

	if (!structurallyEqual(params.dcql_query, credentialQuery)) {
		return securityError("The signed request asks for different credentials than the merchant's credential query.");
	}
	return { ok: true, params };
}
