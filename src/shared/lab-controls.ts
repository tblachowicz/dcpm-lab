// Lab controls (DESIGN.md, "Lab controls"): how the user is authenticated, and
// one thing that can go wrong. Each party gets only the setting it acts on:
// the browser the authentication mode, the shop its fault, the wallets how
// they report a cancel.

/** Who authenticates the user (spec: "Credential manager requirements"). */
export type AuthMode = "wallet" | "browser";

export const AUTH_MODES: Record<AuthMode, { title: string; detail: string }> = {
	wallet: { title: "Wallet verifies", detail: "The wallet asks for your fingerprint after you confirm the payment in it." },
	browser: {
		title: "Browser verifies at Pay",
		detail:
			"The browser asks for your fingerprint when you tap Pay and passes the wallet an attestation bound to the request. The wallet still shows what it will share, and skips its own fingerprint prompt only if it can verify the attestation. The spec allows this; how the attestation travels is an open issue, so the format here is the lab's own.",
	},
};

export type Fault = "none" | "decline" | "timeout" | "amount" | "access-denied";

export const FAULTS: Record<Fault, { title: string; detail: string }> = {
	none: { title: "Nothing", detail: "The payment goes through. You can still cancel in the sheet or in the wallet." },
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
		detail: "Tap Cancel in the wallet: it answers with an OpenID4VP access_denied error instead of cancelling its ceremony. The browser treats both alike, and the shop cannot tell them apart.",
	},
};

export const authModeFrom = (value: string | null | undefined): AuthMode | null => (value === "wallet" || value === "browser" ? value : null);
export const faultFrom = (value: string | null | undefined): Fault | null => (value && value in FAULTS ? (value as Fault) : null);

/** How a wallet reports that the user cancelled its ceremony. */
export type CancelReply = "cancelled" | "access_denied";

/** The shop page's URL parameter that names its fault (lab plumbing). */
export const SHOP_FAULT_PARAM = "lab-fault";
