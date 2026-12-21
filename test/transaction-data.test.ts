// The wallet's reading of payment transaction data: the FIDO DPC Transaction
// Context single payment profile, and its rules for the whole request.
import { base64url } from "jose";
import { describe, expect, it } from "vite-plus/test";
import { readTransactionData } from "../src/shared/transaction-data.ts";

const good = {
	type: "urn:fido:dpc:payment:1",
	credential_ids: ["card"],
	transaction_id: "a1b2c3d4e5f6a7b8",
	amount: { currency: "USD", value: "22.50" },
	payee: { name: "Lab Shop", website: "https://shop.dcpm-lab.loft70.net/" },
};
const encode = (value: unknown) => base64url.encode(JSON.stringify(value));

describe("readTransactionData", () => {
	it("reads the single payment profile", () => {
		expect(readTransactionData([encode(good)])).toEqual(good);
	});

	it.each([
		["an unrecognized type", [encode({ ...good, type: "digital-credential-payment" })]],
		["a second element", [encode(good), encode({ ...good, type: "urn:fido:dpc:ext:other:1" })]],
		["no element", []],
		["no transaction_id", [encode({ ...good, transaction_id: undefined })]],
		["no payee", [encode({ ...good, payee: undefined })]],
		["a payee with only a locale", [encode({ ...good, payee: { locale: "pl-PL" } })]],
		["an unknown member", [encode({ ...good, note: "x" })]],
		["too few decimals", [encode({ ...good, amount: { currency: "USD", value: "22.5" } })]],
		["a lower-case currency", [encode({ ...good, amount: { currency: "usd", value: "22.50" } })]],
	])("rejects %s", (_, transactionData) => {
		expect(() => readTransactionData(transactionData)).toThrow();
	});
});
