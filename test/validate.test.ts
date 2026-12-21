import { base64url } from "jose";
import { describe, expect, it } from "vite-plus/test";
import { structurallyEqual, validateSignedRequest } from "../src/client/browser/validate.ts";
import { CREDENTIAL_QUERY } from "../src/shared/checkout.ts";

const total = { currency: "USD", value: "22.50" };
const encode = (value: unknown) => base64url.encode(JSON.stringify(value));
const payment = (value = "22.50", currency = "USD") => encode({ type: "digital-credential-payment", credential_ids: ["card"], amount: { currency, value } });

function signed(params: Record<string, unknown>, protocol = "openid4vp-v1-signed") {
	const jws = `${encode({ alg: "ES256" })}.${encode(params)}.c2ln`;
	return { protocol, data: { request: jws } };
}

const good = { dcql_query: CREDENTIAL_QUERY, transaction_data: [payment()] };

describe("validateSignedRequest", () => {
	it("accepts a request for the shown total and the same credential query", () => {
		expect(validateSignedRequest(signed(good), CREDENTIAL_QUERY, total).ok).toBe(true);
	});

	it("accepts a currency that differs only in case", () => {
		expect(validateSignedRequest(signed({ ...good, transaction_data: [payment("22.50", "usd")] }), CREDENTIAL_QUERY, total).ok).toBe(true);
	});

	it.each([
		["a different amount", { ...good, transaction_data: [payment("22.49")] }],
		["an equal amount written differently", { ...good, transaction_data: [payment("22.5")] }],
		["a different currency", { ...good, transaction_data: [payment("22.50", "EUR")] }],
		["a different credential query", { ...good, dcql_query: { credentials: [] } }],
	])("rejects %s with SecurityError", (_, params) => {
		const result = validateSignedRequest(signed(params), CREDENTIAL_QUERY, total);
		expect(result.ok ? null : result.error.name).toBe("SecurityError");
	});

	it.each([
		["an unsigned protocol", signed(good, "openid4vp-v1-unsigned")],
		["a missing request", { protocol: "openid4vp-v1-signed", data: {} }],
		["an undecodable payload", { protocol: "openid4vp-v1-signed", data: { request: "a.%%%.c" } }],
		["no payment entry", signed({ ...good, transaction_data: [] })],
		["two payment entries", signed({ ...good, transaction_data: [payment(), payment()] })],
	])("rejects %s with TypeError", (_, request) => {
		const result = validateSignedRequest(request, CREDENTIAL_QUERY, total);
		expect(result.ok ? null : result.error.name).toBe("TypeError");
	});

	it("ignores transaction data of other types", () => {
		const other = encode({ type: "something-else", credential_ids: ["card"] });
		expect(validateSignedRequest(signed({ ...good, transaction_data: [other, payment()] }), CREDENTIAL_QUERY, total).ok).toBe(true);
	});
});

describe("structurallyEqual", () => {
	it("ignores member order but not array order", () => {
		expect(structurallyEqual({ a: 1, b: [1, 2] }, { b: [1, 2], a: 1 })).toBe(true);
		expect(structurallyEqual({ a: [1, 2] }, { a: [2, 1] })).toBe(false);
		expect(structurallyEqual({ a: 1 }, { a: 1, b: undefined })).toBe(false);
	});
});
