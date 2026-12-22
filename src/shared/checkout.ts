// Data the shop page and the shop server must agree on.

export const PAYMENT_METHOD = "digital-credential-payment";

/** The merchant's name, as the payee of its transaction data. */
export const MERCHANT_NAME = "DCPM Lab Shop";

/** A card is an EMVCo DPC card credential, schema 1.8. */
export const PAYMENT_CARD_VCT = "urn:emvco:dpc:card:1";
/** `vct#integrity` of the Type Metadata of that type (schema 1.8, section A.3.1.4). */
export const PAYMENT_CARD_VCT_INTEGRITY = "sha256-r22ij9nQJe7M0ussz9rnPMYr5wYNr4yTIVWGpGYRA54=";
/** EMVCo DPC covers cards only, so the bank account type is the lab's own. */
export const BANK_ACCOUNT_VCT = "https://credentials.dcpm-lab.loft70.dev/bank-account";

/** The merchant's Credential Queries, one per kind of instrument it accepts. */
const CARD_QUERY = {
	id: "card",
	format: "dc+sd-jwt",
	meta: { vct_values: [PAYMENT_CARD_VCT] },
	// The issuer's card reference and the network: what the merchant needs to route the payment.
	claims: [{ path: ["card_id"] }, { path: ["network"] }],
};
const BANK_QUERY = {
	id: "bank",
	format: "dc+sd-jwt",
	meta: { vct_values: [BANK_ACCOUNT_VCT] },
	claims: [{ path: ["bank"] }, { path: ["last4"] }],
};

export type QueryId = "card" | "bank";
export const QUERIES: Record<QueryId, typeof CARD_QUERY> = { card: CARD_QUERY, bank: BANK_QUERY };

/**
 * The merchant's DCQL query for card payments. The signed request's dcql_query
 * must equal the credentialQuery (spec: "Signed request validation"), so the
 * shop page and server both take it from here.
 */
export const CREDENTIAL_QUERY = { credentials: [CARD_QUERY] };

/** What one checkout accepts. */
export type Offer = "card" | "bank" | "card-or-bank";
export const OFFERS: readonly Offer[] = ["card", "bank", "card-or-bank"];

export function credentialQueryFor(offer: Offer): { credentials: (typeof CARD_QUERY)[]; credential_sets?: { options: string[][] }[] } {
	if (offer === "card") return CREDENTIAL_QUERY;
	if (offer === "bank") return { credentials: [BANK_QUERY] };
	// As in the spec's example, one query per kind. In DCQL, a query without
	// credential_sets asks for every listed credential; credential_sets with one
	// option per kind asks for either, matching the spec's one credential per payment.
	return { credentials: [CARD_QUERY, BANK_QUERY], credential_sets: [{ options: [["card"], ["bank"]] }] };
}

export const queryIdsFor = (offer: Offer): QueryId[] => (offer === "card-or-bank" ? ["card", "bank"] : [offer]);

export interface Amount {
	currency: string;
	value: string;
}

export interface LineItem {
	label: string;
	amount: Amount;
}

/** The lab shop sells one thing. This is the price before an instrument is chosen. */
export const CART: { items: LineItem[]; total: LineItem } = {
	items: [
		{ label: "DCPM Lab mug", amount: { currency: "USD", value: "18.00" } },
		{ label: "Shipping", amount: { currency: "USD", value: "4.50" } },
	],
	total: { label: "Total", amount: { currency: "USD", value: "22.50" } },
};

/** flat: one price; card-discount: cards are $2.00 cheaper than bank accounts. */
export type Pricing = "flat" | "card-discount";
export const PRICINGS: readonly Pricing[] = ["flat", "card-discount"];

export const CARD_DISCOUNT: LineItem = { label: "Card Discount", amount: { currency: "USD", value: "-2.00" } };

/** The cart once the user has chosen an instrument that matched the query `queryId`. */
export function cartFor(queryId: string, pricing: Pricing): { items: LineItem[]; total: LineItem } {
	if (pricing !== "card-discount" || queryId !== "card") return structuredClone(CART);
	const value = (Number(CART.total.amount.value) + Number(CARD_DISCOUNT.amount.value)).toFixed(2);
	return { items: [...CART.items, CARD_DISCOUNT], total: { ...CART.total, amount: { ...CART.total.amount, value } } };
}

/** How the lab shop offers checkout: scenario 5's two variants, and plain card checkout. */
export type CheckoutMode = "card" | "one-button" | "two-buttons";

export interface CheckoutButton {
	label: string;
	offer: Offer;
	pricing: Pricing;
}

export const CHECKOUT_BUTTONS: Record<CheckoutMode, CheckoutButton[]> = {
	card: [{ label: "Buy now", offer: "card", pricing: "flat" }],
	"one-button": [{ label: "Buy now", offer: "card-or-bank", pricing: "card-discount" }],
	"two-buttons": [
		{ label: "Buy with card", offer: "card", pricing: "card-discount" },
		{ label: "Buy with account", offer: "bank", pricing: "card-discount" },
	],
};

export const checkoutModeFrom = (value: string | null | undefined): CheckoutMode =>
	value === "one-button" || value === "two-buttons" ? value : "card";
