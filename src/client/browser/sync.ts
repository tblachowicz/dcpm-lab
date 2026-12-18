// The browser's end of instrument record synchronization (spec: "Metadata
// interface synchronization"). A wallet's sync page embeds this page and sends
// its records; the browser files them under the sender's origin, so one wallet
// cannot add or replace another wallet's cards.
import type { SyncRecords, SyncReply } from "../../shared/protocol.ts";
import { originFor, siteForHost } from "../../shared/sites.ts";
import type { AccountType, FundingType, InstrumentRecord, WalletSite } from "../../shared/wallets.ts";
import { VCT_FOR_KIND } from "../../shared/wallets.ts";
import { attestationPublicKey } from "./attestation.ts";
import { storeWalletRecords } from "./instruments.ts";

const FUNDING_TYPES: readonly FundingType[] = ["debit", "credit"];
const ACCOUNT_TYPES: readonly AccountType[] = ["checking", "savings"];

function walletOf(origin: string): WalletSite | null {
	const site = siteForHost(new URL(origin).hostname);
	if (site !== "yellow-wallet" && site !== "orange-wallet") return null;
	return originFor(site, location.origin) === origin ? site : null;
}

function isRecord(value: unknown, wallet: WalletSite): value is InstrumentRecord {
	const r = value as InstrumentRecord;
	if (typeof r !== "object" || r === null || r.wallet !== wallet || typeof r.instrumentId !== "string" || r.format !== "dc+sd-jwt") return false;
	if (typeof r.displayName !== "string" || typeof r.art !== "object" || r.art === null || !/^\d{4}$/.test(r.art.last4)) return false;
	const a = r.attributes;
	if (r.art.kind === "card") {
		return (
			r.type === VCT_FOR_KIND.card && typeof r.art.bank === "string" && r.art.bank.length <= 40 && FUNDING_TYPES.includes(r.art.fundingType) &&
			a?.instrumentCategory === "card" && a.fundingType === r.art.fundingType
		);
	}
	if (r.art.kind === "bank") {
		return (
			r.type === VCT_FOR_KIND.bank && typeof r.art.bank === "string" && r.art.bank.length <= 40 && ACCOUNT_TYPES.includes(r.art.accountType) &&
			a?.instrumentCategory === "bank-transfer" && a.accountType === r.art.accountType
		);
	}
	return false;
}

window.addEventListener("message", (event: MessageEvent<SyncRecords>) => {
	const port = event.ports[0];
	if (event.data?.type !== "dcpm:sync-records" || !port) return;
	const reply = (message: SyncReply) => {
		port.postMessage(message);
		port.close();
	};
	const wallet = walletOf(event.origin);
	if (!wallet) return reply({ ok: false, error: `${event.origin} is not a wallet.` });
	const records = event.data.records;
	if (!Array.isArray(records) || !records.every((r) => isRecord(r, wallet))) {
		return reply({ ok: false, error: "Every record must be a well-formed card record of the sending wallet." });
	}
	storeWalletRecords(wallet, records);
	attestationPublicKey().then(
		(attestationKey) => reply({ ok: true, attestationKey }),
		() => reply({ ok: true }),
	);
});
