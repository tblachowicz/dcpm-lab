// Instrument discovery and metadata, as the browser stand-in performs them.
import type { DigitalCredentialMetadata } from "../../shared/protocol.ts";
import { DEFAULT_SCENARIO, scenarioRecords, WALLET_SITES, type InstrumentRecord, type WalletSite } from "../../shared/wallets.ts";

// v3: cards carry a bank and funding type instead of a network. Records saved under
// an older key are never read again.
const RECORDS_KEY = "dcpm-lab:instrument-records-v3";

/**
 * Instrument records pre-synchronized from the credential managers (spec:
 * "Metadata interface synchronization"). The sheet reads this cache and never
 * calls a wallet while the merchant waits.
 */
export function cachedRecords(): InstrumentRecord[] {
	const stored = localStorage.getItem(RECORDS_KEY);
	if (stored) {
		try {
			// Only wallets the lab still has: a record left by a removed wallet would break the sheet.
			return (JSON.parse(stored) as InstrumentRecord[]).filter((r) => WALLET_SITES.includes(r.wallet));
		} catch {
			// Fall through to the default scenario.
		}
	}
	return scenarioRecords(DEFAULT_SCENARIO);
}

/** Replaces one wallet's records, keeping the others. The sheet lists wallets in a fixed order. */
export function storeWalletRecords(wallet: WalletSite, records: InstrumentRecord[]): void {
	const all = [...cachedRecords().filter((r) => r.wallet !== wallet), ...records];
	all.sort((a, b) => WALLET_SITES.indexOf(a.wallet) - WALLET_SITES.indexOf(b.wallet));
	localStorage.setItem(RECORDS_KEY, JSON.stringify(all));
}

interface CredentialQueryEntry {
	id: string;
	format: string;
	meta: Record<string, unknown>;
}

function queries(credentialQuery: unknown): CredentialQueryEntry[] {
	return ((credentialQuery as { credentials?: CredentialQueryEntry[] }).credentials ?? []) as CredentialQueryEntry[];
}

/** Format and type constraint only; the browser cannot evaluate claims. */
function matches(record: InstrumentRecord, query: CredentialQueryEntry): boolean {
	if (record.format !== query.format) return false;
	if (query.format === "dc+sd-jwt") {
		const vcts = query.meta.vct_values;
		return Array.isArray(vcts) && vcts.includes(record.type);
	}
	return false;
}

/** The id of the first query the record matches, or null. */
export function matchingQueryId(record: InstrumentRecord, credentialQuery: unknown): string | null {
	return queries(credentialQuery).find((q) => matches(record, q))?.id ?? null;
}

export function matchingRecords(credentialQuery: unknown): InstrumentRecord[] {
	return cachedRecords().filter((r) => matchingQueryId(r, credentialQuery) !== null);
}

// The browser's controlled value sets (spec: "Entropy constraints").
const FUNDING_TYPES = new Set(["debit", "credit", "prepaid", "charge"]);
const INSTRUMENT_TYPES = new Set(["card", "bank-transfer"]);
const ACCOUNT_TYPES = new Set(["checking", "savings"]);

/** Spec: "obtain the metadata". Unknown values are dropped, never passed through. */
export function metadataFor(record: InstrumentRecord): DigitalCredentialMetadata | undefined {
	const metadata: DigitalCredentialMetadata = {};
	const a = record.attributes;
	if (INSTRUMENT_TYPES.has(a.instrumentCategory)) metadata.instrumentType = a.instrumentCategory;
	// Spec: fundingType for cards (the lab sets no network), accountType for bank transfer instruments.
	if (a.instrumentCategory === "card" && FUNDING_TYPES.has(a.fundingType)) metadata.fundingType = a.fundingType;
	if (a.instrumentCategory === "bank-transfer" && ACCOUNT_TYPES.has(a.accountType)) metadata.accountType = a.accountType;
	return Object.keys(metadata).length > 0 ? metadata : undefined;
}

/** Constructor check from the spec's DigitalCredentialPaymentMethodData section. */
export function checkCredentialQuery(credentialQuery: unknown): string | null {
	const list = (credentialQuery as { credentials?: unknown } | null)?.credentials;
	if (!Array.isArray(list) || list.length === 0) return "credentialQuery.credentials must be a non-empty array.";
	const ids = new Set<string>();
	for (const entry of list as Record<string, unknown>[]) {
		if (typeof entry?.id !== "string" || ids.has(entry.id)) return "Every credential query needs a unique string id.";
		ids.add(entry.id);
		if (typeof entry.format !== "string") return "Every credential query needs a string format.";
		if (typeof entry.meta !== "object" || entry.meta === null) return "Every credential query needs a meta object.";
		if (entry.require_cryptographic_holder_binding === false) return "Cryptographic holder binding cannot be turned off.";
	}
	return null;
}
