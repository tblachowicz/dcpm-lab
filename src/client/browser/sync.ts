// The browser's end of instrument record synchronization (spec: "Metadata
// interface synchronization"). A wallet's sync page embeds this page and sends
// its records; the browser files them under the sender's origin, so one wallet
// cannot add or replace another wallet's cards.
import type { SyncRecords, SyncReply } from "../../shared/protocol.ts";
import { originFor, siteForHost } from "../../shared/sites.ts";
import type { InstrumentRecord, Network, WalletSite } from "../../shared/wallets.ts";
import { attestationPublicKey } from "./attestation.ts";
import { storeWalletRecords } from "./instruments.ts";

const NETWORKS: readonly Network[] = ["mastercard", "visa"];

function walletOf(origin: string): WalletSite | null {
	const site = siteForHost(new URL(origin).hostname);
	if (site !== "green-wallet" && site !== "orange-wallet") return null;
	return originFor(site, location.origin) === origin ? site : null;
}

function isRecord(value: unknown, wallet: WalletSite): value is InstrumentRecord {
	const r = value as InstrumentRecord;
	return (
		typeof r === "object" && r !== null && r.wallet === wallet && typeof r.instrumentId === "string" && r.format === "dc+sd-jwt" &&
		typeof r.type === "string" && typeof r.displayName === "string" && NETWORKS.includes(r.art?.network) && /^\d{4}$/.test(r.art?.last4) &&
		NETWORKS.includes(r.attributes?.network) && r.attributes?.instrumentCategory === "card"
	);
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
