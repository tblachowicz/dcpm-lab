// Data the shop page and the shop server must agree on.

export const PAYMENT_METHOD = "digital-credential-payment";

/** SD-JWT VC type of the lab's payment-card credential (invented; DCPM does not define one). */
export const PAYMENT_CARD_VCT = "https://credentials.dcpm-lab.loft70.net/payment-card";

/**
 * The merchant's DCQL query. The signed request's dcql_query must equal it
 * (spec: "Signed request validation"), so both sides import this one value.
 */
export const CREDENTIAL_QUERY = {
	credentials: [
		{
			id: "card",
			format: "dc+sd-jwt",
			meta: { vct_values: [PAYMENT_CARD_VCT] },
			claims: [{ path: ["network"] }, { path: ["last4"] }],
		},
	],
};

export interface Amount {
	currency: string;
	value: string;
}

export interface LineItem {
	label: string;
	amount: Amount;
}

/** The lab shop sells one thing at a fixed price. */
export const CART: { items: LineItem[]; total: LineItem } = {
	items: [
		{ label: "dcpm-lab mug", amount: { currency: "USD", value: "18.00" } },
		{ label: "Shipping", amount: { currency: "USD", value: "4.50" } },
	],
	total: { label: "Total", amount: { currency: "USD", value: "22.50" } },
};

/** The payment transaction data entry type (spec: "Payment transaction data"). */
export const TRANSACTION_DATA_TYPE = "digital-credential-payment";

export interface PaymentTransactionData {
	type: typeof TRANSACTION_DATA_TYPE;
	credential_ids: string[];
	amount: Amount;
}
