// Messages between the parties. Each hop runs over a MessagePort handed over
// in a single postMessage, so the receiver can check the sender's origin once.
import type { JWK } from "jose";
import type { Amount, LineItem } from "./checkout.ts";
import type { CancelReply } from "./lab-controls.ts";

// --- Merchant page (PaymentRequest polyfill) <-> browser payment sheet ---

export interface SheetDetails {
	total: LineItem;
	displayItems: LineItem[];
	error?: string;
}

export interface DigitalCredentialMetadata {
	instrumentType?: string;
	network?: string;
	fundingType?: "credit" | "debit" | "prepaid" | "charge";
	accountType?: "checking" | "savings";
}

export interface DigitalCredentialMethodDetails {
	type: string;
	instrumentHandle: string;
	metadata?: DigitalCredentialMetadata;
}

export interface DigitalCredentialSignedRequest {
	protocol: string;
	data: Record<string, unknown>;
}

export interface SerializedError {
	name: string;
	message: string;
}

/** Sent by the page with the port, to open the sheet. */
export interface OpenSheet {
	type: "dcpm:open-sheet";
	requestId: string;
	/** The title of the merchant's page: the name the sheet shows for the merchant. */
	pageTitle: string;
	credentialQuery: unknown;
	details: SheetDetails;
}

export type PageToSheet =
	| { type: "update"; details: SheetDetails | null }
	| { type: "authorize-dispatched"; outcome: "respond"; instrumentHandle: string }
	| { type: "authorize-dispatched"; outcome: "decline"; reason: string }
	| { type: "authorize-dispatched"; outcome: "none" }
	| { type: "signed-request"; ok: true; value: unknown }
	| { type: "signed-request"; ok: false }
	| { type: "complete"; result: "success" | "fail" | "unknown" }
	| { type: "abort" };

export type SheetToPage =
	| { type: "methodchange"; methodName: string; methodDetails: DigitalCredentialMethodDetails }
	| { type: "authorize"; total: Amount }
	| { type: "accept"; methodName: string; details: { protocol: string; data: unknown } }
	| { type: "reject"; error: SerializedError }
	| { type: "closed" };

// --- Browser <-> credential manager (wallet) ---

/** Sent by the browser with the port, to start the wallet's ceremony. */
export interface PresentRequest {
	type: "dcpm:present";
	/** The Digital Credentials API request, unchanged from the merchant. */
	request: DigitalCredentialSignedRequest;
	/** The origin of the page that made the request, as the browser saw it. */
	origin: string;
	/** The total shown in the payment sheet. */
	total: Amount;
	/** Opaque, wallet-scoped id of the instrument the user chose. */
	instrumentId: string;
	/**
	 * Present if the browser authenticated the user at Pay: its attestation,
	 * bound to this request (src/shared/ua-attestation.ts).
	 */
	uaAttestation?: string;
}

export type WalletToBrowser =
	| { type: "result"; outcome: "credential"; data: Record<string, unknown> }
	| { type: "result"; outcome: "cancelled" }
	| { type: "result"; outcome: "error"; error: SerializedError };

// --- Scenario set-up (lab plumbing, not part of a payment) ---

/** Lab stage -> wallet's sync page: the instruments this wallet now holds. */
export interface SetCards {
	type: "dcpm:set-cards";
	instrumentIds: string[];
	/** How the wallet reports a cancelled ceremony (lab control). */
	cancelReply?: CancelReply;
}

/**
 * Wallet's sync page -> browser's sync page: the wallet's instrument records
 * (spec: "Metadata interface synchronization"). The browser takes the wallet
 * from the sender's origin, so a wallet can only replace its own records.
 */
export interface SyncRecords {
	type: "dcpm:sync-records";
	records: unknown[];
}

/**
 * The browser's sync page answers with its attestation key, so the wallet can
 * verify authentications the browser collects (the lab's stand-in for the
 * platform-defined trust the spec leaves open). The wallet's own sync page
 * answers the lab stage without it.
 */
export type SyncReply = { ok: true; attestationKey?: JWK } | { ok: false; error: string };
