// Trace events for the lab inspector (DESIGN.md, "Inspector"). Lab tooling,
// not part of any party's protocol: each party reports its own steps to the
// lab stage, which files them under the sender's origin.

/** The inspector's lanes, left to right. */
export type Lane = "server" | "shop" | "browser" | "wallet";
export const LANES: readonly Lane[] = ["server", "shop", "browser", "wallet"];

export type StepId =
	// Shop page (the PaymentRequest polyfill and the page's server calls)
	| "pr.created"
	| "update"
	| "respond"
	| "declined"
	| "completed"
	| "sign"
	| "complete"
	// Shop server, relayed by the shop page
	| "signed"
	| "server.verified"
	| "server.result"
	// Browser
	| "sheet.opened"
	| "methodchange"
	| "ua.authenticated"
	| "ua.cancelled"
	| "returned"
	| "authorize"
	| "validated"
	| "invoke"
	| "accept"
	| "rejected"
	// Wallet
	| "wallet.verified"
	| "wallet.attestation"
	| "wallet.rejected"
	| "wallet.approved"
	| "wallet.presented"
	| "wallet.response"
	| "wallet.cancelled";

export interface TraceMessage {
	type: "dcpm:trace";
	step: StepId;
	data?: unknown;
}
