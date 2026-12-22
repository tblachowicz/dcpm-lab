// The wallet's reading of payment transaction data: the FIDO DPC Transaction
// Context single payment profile beside the DCPM entry, and the rules for the whole request.
import { base64url } from "jose";
import { describe, expect, it } from "vite-plus/test";
import { readTransactionData } from "../src/shared/transaction-data.ts";

const good = {
	type: "urn:fido:dpc:payment:1",
	credential_ids: ["card"],
	transaction_id: "a1b2c3d4e5f6a7b8",
	amount: { currency: "USD", value: "22.50" },
	payee: { name: "DCPM Lab Shop", website: "https://shop.dcpm-lab.loft70.dev/" },
};
const dcpm = { type: "digital-credential-payment", credential_ids: ["card"], amount: good.amount };
const encode = (value: unknown) => base64url.encode(JSON.stringify(value));
/** The request's two entries, with `over` changing the FIDO one. */
const request = (over: object = {}) => [encode(dcpm), encode({ ...good, ...over })];

describe("readTransactionData", () => {
	it("reads the payment from the two entries", () => {
		expect(readTransactionData(request())).toEqual(good);
	});

	it.each([
		["an unrecognized type", [...request(), encode({ ...good, type: "urn:fido:dpc:ext:other:1" })]],
		["no element", []],
		["no DCPM entry", [encode(good)]],
		["no FIDO profile", [encode(dcpm)]],
		["a second FIDO profile", [...request(), encode(good)]],
		["another amount in the DCPM entry", [encode({ ...dcpm, amount: { currency: "USD", value: "1.00" } }), encode(good)]],
		["other credentials in the DCPM entry", [encode({ ...dcpm, credential_ids: ["bank"] }), encode(good)]],
		["no transaction_id", request({ transaction_id: undefined })],
		["no payee", request({ payee: undefined })],
		["a payee with only a locale", request({ payee: { locale: "pl-PL" } })],
		["an unknown member", request({ note: "x" })],
		["too few decimals", request({ amount: { currency: "USD", value: "22.5" } })],
		["a lower-case currency", request({ amount: { currency: "usd", value: "22.50" } })],
	])("rejects %s", (_, transactionData) => {
		expect(() => readTransactionData(transactionData)).toThrow();
	});
});
