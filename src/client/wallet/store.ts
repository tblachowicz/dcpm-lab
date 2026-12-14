// What this wallet holds. Each wallet origin keeps its own copy.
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
