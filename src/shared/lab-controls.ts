// Lab controls (DESIGN.md, "Lab controls"): one thing that can go wrong. Each
// party gets only the setting it acts on: the shop its fault, the wallets how
// they report a cancel.

export type Fault = "none" | "decline" | "timeout" | "amount" | "access-denied";

export const FAULTS: Record<Fault, { title: string; detail: string }> = {
	none: { title: "Nothing", detail: "The payment goes through. You can still cancel with the X in the sheet or in the wallet." },
	decline: {
		title: "Merchant declines",
		detail: "The shop calls decline() when you tap Pay. The sheet shows the shop's reason and returns to ready, so you can try again.",
	},
	timeout: {
		title: "Signing times out",
		detail: "The shop's server never answers the signing call. After the browser's 30-second authorization timeout, the sheet shows a timeout message and returns to ready.",
	},
	amount: {
		title: "Signed amount differs",
		detail: "The shop's server signs a request for a different amount than the total in the sheet. The browser rejects show() with a SecurityError and closes the sheet; the wallet is never called.",
	},
	"access-denied": {
		title: "Wallet answers access_denied",
		detail: "Tap the X in the wallet: it answers with an OpenID4VP access_denied error instead of cancelling its ceremony. The browser treats both alike, and the shop cannot tell them apart.",
	},
};

export const faultFrom = (value: string | null | undefined): Fault | null => (value && value in FAULTS ? (value as Fault) : null);

/** How a wallet reports that the user cancelled its ceremony. */
export type CancelReply = "cancelled" | "access_denied";

/** The shop page's URL parameter that names its fault (lab plumbing). */
export const SHOP_FAULT_PARAM = "lab-fault";

/** The shop page's URL parameter that names its checkout buttons, set by the scenario (lab plumbing). */
export const SHOP_CHECKOUT_PARAM = "lab-checkout";
