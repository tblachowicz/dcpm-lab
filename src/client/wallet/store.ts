// What this wallet holds. Each wallet origin keeps its own copy.
import type { JWK } from "jose";
import type { CancelReply } from "../../shared/lab-controls.ts";
import { siteForHost } from "../../shared/sites.ts";
import { DEFAULT_SCENARIO, SCENARIOS, WALLETS, type Card, type WalletInfo, type WalletSite } from "../../shared/wallets.ts";

const CARDS_KEY = "dcpm-lab:cards";

export function thisWallet(): WalletInfo {
	const site = siteForHost(location.hostname);
	if (site !== "green-wallet" && site !== "orange-wallet") throw new Error(`Not a wallet origin: ${location.origin}`);
	return WALLETS[site as WalletSite];
}

export function walletCards(): Card[] {
	const stored = localStorage.getItem(CARDS_KEY);
	if (stored) {
		try {
			return JSON.parse(stored) as Card[];
		} catch {
			// Fall through to the default scenario.
		}
	}
	return SCENARIOS[DEFAULT_SCENARIO].cards[thisWallet().site];
}

export function storeCards(cards: Card[]): void {
	localStorage.setItem(CARDS_KEY, JSON.stringify(cards));
}

const CANCEL_REPLY_KEY = "dcpm-lab:cancel-reply";

/** How this wallet reports a cancelled ceremony (a lab control). */
export function cancelReply(): CancelReply {
	return localStorage.getItem(CANCEL_REPLY_KEY) === "access_denied" ? "access_denied" : "cancelled";
}

export function storeCancelReply(reply: CancelReply): void {
	localStorage.setItem(CANCEL_REPLY_KEY, reply);
}

const BROWSER_KEY = "dcpm-lab:trusted-browser-key";

/** The attestation key of the browser this wallet syncs with, which it trusts to authenticate the user. */
export function trustedBrowserKey(): JWK | null {
	try {
		return JSON.parse(localStorage.getItem(BROWSER_KEY) ?? "null") as JWK | null;
	} catch {
		return null;
	}
}

export function storeTrustedBrowserKey(key: JWK): void {
	localStorage.setItem(BROWSER_KEY, JSON.stringify(key));
}
