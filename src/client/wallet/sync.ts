// The wallet's set-up page for a scenario (lab plumbing). The lab stage tells
// the wallet which cards it holds; the wallet stores them, makes sure each has
// a credential bound to its device key, and pushes its instrument records to
// the browser, as a credential manager keeps the browser's records current.
import type { SetCards, SyncRecords, SyncReply } from "../../shared/protocol.ts";
import { originFor } from "../../shared/sites.ts";
import { CARDS, instrumentRecord, type Card } from "../../shared/wallets.ts";
import { credentialFor } from "./credentials.ts";
import { storeCancelReply, storeCards, storeTrustedBrowserKey, thisWallet } from "./store.ts";

const wallet = thisWallet();
const labOrigin = originFor("lab", location.origin);
const browserOrigin = originFor("browser", location.origin);

/** Sends this wallet's records to the browser's sync page and waits for its answer. */
function pushRecords(cards: Card[]): Promise<void> {
	const frame = document.createElement("iframe");
	frame.src = `${browserOrigin}/sync/`;
	frame.hidden = true;
	return new Promise<void>((resolve, reject) => {
		frame.addEventListener(
			"load",
			() => {
				const channel = new MessageChannel();
				channel.port1.onmessage = (e: MessageEvent<SyncReply>) => {
					channel.port1.close();
					frame.remove();
					if (!e.data.ok) return reject(new Error(e.data.error));
					// The browser this wallet syncs with is the one it trusts to authenticate the user.
					const key = e.data.attestationKey;
					if (key?.kty === "EC" && key.crv === "P-256" && !("d" in key)) storeTrustedBrowserKey(key);
					resolve();
				};
				const message: SyncRecords = { type: "dcpm:sync-records", records: cards.map((c) => instrumentRecord(wallet.site, c)) };
				frame.contentWindow!.postMessage(message, browserOrigin, [channel.port2]);
			},
			{ once: true },
		);
		document.body.append(frame);
	});
}

window.addEventListener("message", (event: MessageEvent<SetCards>) => {
	const port = event.ports[0];
	if (event.origin !== labOrigin || event.data?.type !== "dcpm:set-cards" || !port) return;
	const reply = (message: SyncReply) => {
		port.postMessage(message);
		port.close();
	};
	const ids = Array.isArray(event.data.cardIds) ? event.data.cardIds : [];
	const cards = ids.map((id) => CARDS.find((c) => c.id === id));
	if (cards.some((c) => !c)) return reply({ ok: false, error: "Unknown card." });
	void (async () => {
		try {
			storeCards(cards as Card[]);
			storeCancelReply(event.data.cancelReply === "access_denied" ? "access_denied" : "cancelled");
			await Promise.all((cards as Card[]).map(credentialFor));
			await pushRecords(cards as Card[]);
			reply({ ok: true });
		} catch (e) {
			reply({ ok: false, error: `${wallet.name}: ${(e as Error).message}` });
		}
	})();
});
