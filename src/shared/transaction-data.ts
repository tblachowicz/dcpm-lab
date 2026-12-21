// Payment transaction data. The request carries the payment twice (DESIGN.md,
// "Cryptography"): the DCPM draft's `digital-credential-payment` entry, which
// the browser checks, and the FIDO DPC Transaction Context single payment
// profile `urn:fido:dpc:payment:1` (dpc-tx-ctx.md in the FIDO payments-specs,
// OpenID4VP binding in Appendix A), which names the payee.
import { base64url } from "jose";
import type { Amount } from "./checkout.ts";

export const TRANSACTION_DATA_TYPE = "urn:fido:dpc:payment:1";
export const DCPM_TRANSACTION_DATA_TYPE = "digital-credential-payment";

export interface DcpmTransactionData {
	type: typeof DCPM_TRANSACTION_DATA_TYPE;
	credential_ids: string[];
	amount: Amount;
}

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

function decode(element: unknown): Record<string, unknown> {
	let entry: unknown;
	try {
		entry = JSON.parse(new TextDecoder().decode(base64url.decode(element as string)));
	} catch {
		return invalid("The transaction data cannot be decoded.");
	}
	return isObject(entry) ? entry : invalid("The transaction data is malformed.");
}

/**
 * The request's payment. Rejects unrecognized types and anything but one FIDO
 * payment profile (FIDO section 2.5) with one DCPM entry, and two entries that
 * do not say the same about the amount and the Credential Queries. Returns the
 * FIDO element.
 */
export function readTransactionData(transactionData: unknown): PaymentTransactionData {
	if (!Array.isArray(transactionData)) return invalid("The request has no transaction data.");
	const entries = transactionData.map(decode);
	const dcpm = entries.filter((e) => e.type === DCPM_TRANSACTION_DATA_TYPE);
	const fido = entries.filter((e) => e.type === TRANSACTION_DATA_TYPE);
	if (dcpm.length + fido.length !== entries.length) invalid("The request carries transaction data this wallet does not recognize.");
	if (dcpm.length !== 1 || fido.length !== 1) invalid("The request must carry the payment once in each of its two forms.");
	const payment = checkPayment(fido[0]);
	const amount = dcpm[0]!.amount as Partial<Amount> | undefined;
	const ids = dcpm[0]!.credential_ids;
	if (amount?.value !== payment.amount.value || amount?.currency !== payment.amount.currency) invalid("The two payment entries differ in their amount.");
	if (!Array.isArray(ids) || [...ids].sort().join() !== [...payment.credential_ids].sort().join()) invalid("The two payment entries name different credentials.");
	return payment;
}
