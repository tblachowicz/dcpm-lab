// Payment transaction data: the FIDO DPC Transaction Context, single payment
// profile `urn:fido:dpc:payment:1` (dpc-tx-ctx.md in the FIDO payments-specs),
// with its OpenID4VP binding (Appendix A). The lab uses it in place of the
// DCPM draft's own `digital-credential-payment` entry (DESIGN.md, "Cryptography").
import { base64url } from "jose";
import type { Amount } from "./checkout.ts";

export const TRANSACTION_DATA_TYPE = "urn:fido:dpc:payment:1";

export interface Payee {
	locale?: string;
	name?: string;
	website?: string;
	logo?: unknown;
}

export interface PaymentTransactionData {
	type: typeof TRANSACTION_DATA_TYPE;
	credential_ids: string[];
	/** New and unpredictable for every request; not the OpenID4VP nonce (section A.2). */
	transaction_id: string;
	amount: Amount;
	payee_id?: string;
	payee: Payee | Payee[];
}

export class InvalidTransactionData extends Error {}

const invalid = (message: string): never => {
	throw new InvalidTransactionData(message);
};

const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);
const onlyKeys = (value: Record<string, unknown>, keys: string[]) =>
	Object.keys(value).every((k) => keys.includes(k));
const optionalString = (value: unknown) => value === undefined || typeof value === "string";

/** The payee variant without a locale, or the only object (section 2.6.1). The lab shows no translations. */
export function defaultPayee(payee: Payee | Payee[]): Payee {
	return Array.isArray(payee) ? (payee.find((p) => p.locale === undefined) ?? payee[0]!) : payee;
}

/** Sections 3.1.1: exactly as many fraction digits as ISO 4217 gives the currency. */
function fractionDigitsMatch({ currency, value }: Amount): boolean {
	const digits = new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions()
		.maximumFractionDigits;
	return (value.split(".")[1]?.length ?? 0) === digits;
}

/** Validates one decoded element against the registration of the single payment profile (Appendix A.4.1.1). */
export function checkPayment(entry: unknown): PaymentTransactionData {
	if (!isObject(entry) || entry.type !== TRANSACTION_DATA_TYPE)
		return invalid("The request carries transaction data this wallet does not recognize.");
	if (!onlyKeys(entry, ["type", "credential_ids", "transaction_id", "amount", "payee_id", "payee"]))
		invalid("The payment transaction data has unknown members.");
	const ids = entry.credential_ids;
	if (
		!Array.isArray(ids) ||
		ids.length === 0 ||
		!ids.every((id) => typeof id === "string") ||
		new Set(ids).size !== ids.length
	)
		invalid("The payment transaction data names no credential query.");
	if (typeof entry.transaction_id !== "string" || !entry.transaction_id)
		invalid("The payment has no transaction_id.");
	const amount = entry.amount;
	if (
		!isObject(amount) ||
		!onlyKeys(amount, ["value", "currency"]) ||
		typeof amount.value !== "string" ||
		!/^[0-9]+(\.[0-9]+)?$/.test(amount.value) ||
		typeof amount.currency !== "string" ||
		!/^[A-Z]{3}$/.test(amount.currency) ||
		!fractionDigitsMatch(amount as unknown as Amount)
	)
		invalid("The payment amount is malformed.");
	if (!optionalString(entry.payee_id)) invalid("The payee_id is malformed.");
	const variants = Array.isArray(entry.payee) ? entry.payee : [entry.payee];
	const wellFormed = (p: unknown) =>
		isObject(p) &&
		onlyKeys(p, ["locale", "name", "website", "logo"]) &&
		optionalString(p.locale) &&
		optionalString(p.name) &&
		optionalString(p.website);
	if (variants.length === 0 || !variants.every(wellFormed)) invalid("The payee is malformed.");
	const payee = defaultPayee(entry.payee as Payee | Payee[]);
	if (!payee.name && !payee.website) invalid("The payee has neither a name nor a website.");
	return entry as unknown as PaymentTransactionData;
}

/**
 * The request's one payment element. Rejects unrecognized types and anything but
 * exactly one payment profile (section 2.5), as whoever shows the payment must.
 */
export function readTransactionData(transactionData: unknown): PaymentTransactionData {
	if (!Array.isArray(transactionData) || transactionData.length !== 1)
		return invalid("The request must carry exactly one payment.");
	let entry: unknown;
	try {
		entry = JSON.parse(new TextDecoder().decode(base64url.decode(transactionData[0] as string)));
	} catch {
		return invalid("The transaction data cannot be decoded.");
	}
	return checkPayment(entry);
}
