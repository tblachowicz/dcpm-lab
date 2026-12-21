// Wallets, their instruments (cards and bank accounts), and the scenarios that
// decide which instruments each holds.
import { BANK_ACCOUNT_VCT, PAYMENT_CARD_VCT, type CheckoutMode } from "./checkout.ts";

/** A credential manager: a wallet, or a bank's own app. */
export type WalletSite = "yellow-wallet" | "orange-wallet" | "blue-bank" | "purple-bank";

export interface WalletInfo {
	site: WalletSite;
	name: string;
	/** Brand colour for the wallet's own screens. */
	color: string;
}

export const WALLETS: Record<WalletSite, WalletInfo> = {
	"yellow-wallet": { site: "yellow-wallet", name: "Yellow Wallet", color: "#a67c00" },
	"orange-wallet": { site: "orange-wallet", name: "Orange Wallet", color: "#d0621b" },
	"blue-bank": { site: "blue-bank", name: "Blue Bank", color: "#0a5ed9" },
	"purple-bank": { site: "purple-bank", name: "Purple Bank", color: "#7333bf" },
};

export type FundingType = "debit" | "credit";
export type AccountType = "checking" | "savings";

export interface Card {
	kind: "card";
	/** Wallet-scoped instrument id. Never shown to the merchant. */
	id: string;
	/** The DPC `credential_id` the issuer assigned to the credential. */
	credentialId: string;
	/** The DPC `card_id`, the issuer's reference to the card; unlike `id`, the merchant sees it. */
	cardId: string;
	/** The issuing bank, shown as text. */
	bank: string;
	fundingType: FundingType;
	last4: string;
}

export interface BankAccount {
	kind: "bank";
	/** Wallet-scoped instrument id. Never shown to the merchant. */
	id: string;
	bank: string;
	accountType: AccountType;
	last4: string;
}

export type Instrument = Card | BankAccount;

/** What the sheet and wallet draw: the instrument without its id. */
export type InstrumentArt = Omit<Card, "id" | "credentialId" | "cardId"> | Omit<BankAccount, "id">;

export const FUNDING_TYPE_NAMES: Record<FundingType, string> = { debit: "Debit", credit: "Credit" };
export const ACCOUNT_TYPE_NAMES: Record<AccountType, string> = { checking: "Checking", savings: "Savings" };

/** "Blue Bank Debit Card •••• 4444", "Blue Bank Checking •••• 6789". */
export function instrumentName(i: InstrumentArt): string {
	return i.kind === "card" ? `${i.bank} ${FUNDING_TYPE_NAMES[i.fundingType]} Card •••• ${i.last4}` : `${i.bank} ${ACCOUNT_TYPE_NAMES[i.accountType]} •••• ${i.last4}`;
}

/** The credential type that backs each kind of instrument. */
export const VCT_FOR_KIND: Record<Instrument["kind"], string> = { card: PAYMENT_CARD_VCT, bank: BANK_ACCOUNT_VCT };

const BLUE_DEBIT: Card = { kind: "card", id: "card-blue-debit-4444", credentialId: "urn:uuid:6f1c2a9e-4b7d-4a51-9c3e-2d8f5b0a7e14", cardId: "urn:uuid:0b7e4d12-95a3-4f68-8c21-6a4d9e1f3b57", bank: "Blue Bank", fundingType: "debit", last4: "4444" };
const PURPLE_CREDIT: Card = { kind: "card", id: "card-purple-credit-1111", credentialId: "urn:uuid:c83d5f07-1e92-4b6a-a4d8-7f20b9e361cb", cardId: "urn:uuid:e2a96c48-3d1b-4c70-b5f9-18d7a0c4629e", bank: "Purple Bank", fundingType: "credit", last4: "1111" };
const CHECKING: BankAccount = { kind: "bank", id: "bank-chk-6789", bank: "Blue Bank", accountType: "checking", last4: "6789" };

/** Every instrument in the lab. The demo issuer issues credentials for these only. */
export const INSTRUMENTS: readonly Instrument[] = [BLUE_DEBIT, PURPLE_CREDIT, CHECKING];

export type ScenarioId = "1" | "2" | "3a" | "3b" | "4" | "5a" | "5b";

export interface Scenario {
	id: ScenarioId;
	title: string;
	/** What the scenario shows (DESIGN.md, "Scenarios"). */
	shows: string;
	instruments: Record<WalletSite, Instrument[]>;
	/** How the shop offers checkout. */
	checkout: CheckoutMode;
}

const CARD_AND_ACCOUNT_PRICE = "Cards are $2.00 cheaper: picking the card applies a Card Discount through paymentmethodchange, so the total drops from $22.50 to $20.50; the bank account pays $22.50.";

export const SCENARIOS: Record<ScenarioId, Scenario> = {
	"1": {
		id: "1",
		title: "One wallet, one card",
		shows: "The baseline flow, end to end.",
		instruments: { "yellow-wallet": [BLUE_DEBIT], "orange-wallet": [], "blue-bank": [], "purple-bank": [] },
		checkout: "card",
	},
	"2": {
		id: "2",
		title: "One wallet, two cards",
		shows: "Choosing between two cards in one wallet. Each selection gets a new instrumentHandle; the price stays the same whichever card is chosen.",
		instruments: { "yellow-wallet": [BLUE_DEBIT, PURPLE_CREDIT], "orange-wallet": [], "blue-bank": [], "purple-bank": [] },
		checkout: "card",
	},
	"3a": {
		id: "3a",
		title: "Two wallets, one card each",
		shows: "One sheet lists cards from two wallets, each labelled with its wallet. The request goes only to the chosen wallet, which shows its own approval screen.",
		instruments: { "yellow-wallet": [BLUE_DEBIT], "orange-wallet": [PURPLE_CREDIT], "blue-bank": [], "purple-bank": [] },
		checkout: "card",
	},
	"3b": {
		id: "3b",
		title: "A wallet and a bank app, one card each",
		shows: "The Blue Bank card is in Yellow Wallet; the Purple Bank card is held by the Purple Bank app. One sheet lists both, and the request opens whichever of the two holds the chosen card.",
		instruments: { "yellow-wallet": [BLUE_DEBIT], "orange-wallet": [], "blue-bank": [], "purple-bank": [PURPLE_CREDIT] },
		checkout: "card",
	},
	"4": {
		id: "4",
		title: "No cards",
		shows: "No matching card. As the spec requires, the sheet still appears, showing no cards; the user can only cancel, which rejects show() with AbortError, as for a user who has several cards and cancels without choosing one. (With a single card the browser selects it itself, so the merchant does learn there is one.) The sheet explains why and how to add a card.",
		instruments: { "yellow-wallet": [], "orange-wallet": [], "blue-bank": [], "purple-bank": [] },
		checkout: "card",
	},
	"5a": {
		id: "5a",
		title: "Card and bank account, one button",
		shows: `One Buy now button. The credentialQuery holds a card query and a bank query, as in the spec's example, so the sheet lists both instruments (the card from Yellow Wallet, the account from the Blue Bank app) and paymentmethodchange tells the shop which query the choice matched. ${CARD_AND_ACCOUNT_PRICE}`,
		instruments: { "yellow-wallet": [BLUE_DEBIT], "orange-wallet": [], "blue-bank": [CHECKING], "purple-bank": [] },
		checkout: "one-button",
	},
	"5b": {
		id: "5b",
		title: "Card and bank account, two buttons",
		shows: `Buy with card and Buy with account. Each button's credentialQuery holds only its own query, so the sheet lists only that instrument. ${CARD_AND_ACCOUNT_PRICE}`,
		instruments: { "yellow-wallet": [BLUE_DEBIT], "orange-wallet": [], "blue-bank": [CHECKING], "purple-bank": [] },
		checkout: "two-buttons",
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
	art: InstrumentArt;
	attributes: { instrumentCategory: "card"; fundingType: FundingType } | { instrumentCategory: "bank-transfer"; accountType: AccountType };
}

export function artOf(instrument: Instrument): InstrumentArt {
	if (instrument.kind === "bank") {
		const { id: _id, ...art } = instrument;
		return art;
	}
	const { id: _id, credentialId: _credentialId, cardId: _cardId, ...art } = instrument;
	return art;
}

export function instrumentRecord(wallet: WalletSite, instrument: Instrument): InstrumentRecord {
	return {
		wallet,
		instrumentId: instrument.id,
		format: "dc+sd-jwt",
		type: VCT_FOR_KIND[instrument.kind],
		displayName: instrumentName(instrument),
		art: artOf(instrument),
		attributes:
			instrument.kind === "card"
				? { instrumentCategory: "card", fundingType: instrument.fundingType }
				: { instrumentCategory: "bank-transfer", accountType: instrument.accountType },
	};
}

export function scenarioRecords(id: ScenarioId): InstrumentRecord[] {
	const scenario = SCENARIOS[id];
	return (Object.keys(scenario.instruments) as WalletSite[]).flatMap((wallet) =>
		scenario.instruments[wallet].map((instrument) => instrumentRecord(wallet, instrument)),
	);
}
