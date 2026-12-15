// Wallets, their cards, and the scenarios that decide which cards each holds.
import { PAYMENT_CARD_VCT } from "./checkout.ts";

export type WalletSite = "green-wallet" | "orange-wallet";

export interface WalletInfo {
	site: WalletSite;
	name: string;
	/** Brand colour for the wallet's own screens. */
	color: string;
}

export const WALLETS: Record<WalletSite, WalletInfo> = {
	"green-wallet": { site: "green-wallet", name: "Green Wallet", color: "#1e7f4f" },
	"orange-wallet": { site: "orange-wallet", name: "Orange Wallet", color: "#d0621b" },
};

export type Network = "mastercard" | "visa";

export interface Card {
	/** Wallet-scoped instrument id. Never shown to the merchant. */
	id: string;
	network: Network;
	last4: string;
}

export const NETWORK_NAMES: Record<Network, string> = { mastercard: "Mastercard", visa: "Visa" };

const MASTERCARD: Card = { id: "card-mc-4444", network: "mastercard", last4: "4444" };
const VISA: Card = { id: "card-visa-1111", network: "visa", last4: "1111" };

/** Every card in the lab. The demo issuer issues credentials for these only. */
export const CARDS: readonly Card[] = [MASTERCARD, VISA];

export type ScenarioId = "1" | "2" | "3" | "4";

export interface Scenario {
	id: ScenarioId;
	title: string;
	/** What the scenario shows (DESIGN.md, "Scenarios"). */
	shows: string;
	cards: Record<WalletSite, Card[]>;
}

export const SCENARIOS: Record<ScenarioId, Scenario> = {
	"1": {
		id: "1",
		title: "One wallet, one card",
		shows: "The baseline flow, end to end.",
		cards: { "green-wallet": [MASTERCARD], "orange-wallet": [] },
	},
	"2": {
		id: "2",
		title: "One wallet, two cards",
		shows: "Choosing between two cards in one wallet. Each selection gets a new instrumentHandle; the price stays the same whichever card is chosen.",
		cards: { "green-wallet": [MASTERCARD, VISA], "orange-wallet": [] },
	},
	"3": {
		id: "3",
		title: "Two wallets, one card each",
		shows: "One sheet lists cards from two wallets, each labelled with its wallet. The request goes only to the chosen wallet, which shows its own approval screen.",
		cards: { "green-wallet": [MASTERCARD], "orange-wallet": [VISA] },
	},
	"4": {
		id: "4",
		title: "No cards",
		shows: "No matching card (fallback 4a): the sheet opens empty and explains how to add one. Cancelling, or leaving to open a wallet, rejects show() with the same AbortError as any cancellation, so the merchant cannot tell this user from one who declined, and offers everyone \"Pay another way\".",
		cards: { "green-wallet": [], "orange-wallet": [] },
	},
};

export const DEFAULT_SCENARIO: ScenarioId = "1";

export const WALLET_SITES = Object.keys(WALLETS) as WalletSite[];

export function scenarioFrom(value: string | null | undefined): ScenarioId | null {
	return value && value in SCENARIOS ? (value as ScenarioId) : null;
}

/**
 * An instrument record as the metadata interface delivers it to the browser
 * (spec: "Metadata interface data model"). Display fields stay in the sheet.
 */
export interface InstrumentRecord {
	wallet: WalletSite;
	instrumentId: string;
	format: "dc+sd-jwt";
	type: string;
	displayName: string;
	art: { network: Network; last4: string };
	attributes: { network: Network; instrumentCategory: "card" };
}

export function instrumentRecord(wallet: WalletSite, card: Card): InstrumentRecord {
	return {
		wallet,
		instrumentId: card.id,
		format: "dc+sd-jwt",
		type: PAYMENT_CARD_VCT,
		displayName: `${NETWORK_NAMES[card.network]} •••• ${card.last4}`,
		art: { network: card.network, last4: card.last4 },
		attributes: { network: card.network, instrumentCategory: "card" },
	};
}

export function scenarioRecords(id: ScenarioId): InstrumentRecord[] {
	const scenario = SCENARIOS[id];
	return (Object.keys(scenario.cards) as WalletSite[]).flatMap((wallet) =>
		scenario.cards[wallet].map((card) => instrumentRecord(wallet, card)),
	);
}
