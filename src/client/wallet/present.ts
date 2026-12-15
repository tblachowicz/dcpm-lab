// The wallet's ceremony: invoked by the browser for one chosen card, it checks
// the merchant's signed request, shows the payment, authenticates the user,
// and returns a response encrypted to the merchant.
import { CompactEncrypt, importJWK } from "jose";
import { cardArtSvg } from "../../shared/card-art.ts";
import type { Amount } from "../../shared/checkout.ts";
import type { PresentRequest, WalletToBrowser } from "../../shared/protocol.ts";
import { presentSdJwt } from "../../shared/sd-jwt.ts";
import { originFor } from "../../shared/sites.ts";
import { NETWORK_NAMES, type Card } from "../../shared/wallets.ts";
import { credentialFor, type HeldCredential } from "./credentials.ts";
import { thisWallet, walletCards } from "./store.ts";
import "./wallet.css";
import { RequestRejected, verifyRequest, type VerifiedRequest } from "./verify-request.ts";

const wallet = thisWallet();
const browserOrigin = originFor("browser", location.origin);
document.documentElement.style.setProperty("--brand", wallet.color);

window.addEventListener("message", (event: MessageEvent<PresentRequest>) => {
	// Only the browser can invoke the wallet, and only once per page.
	if (event.origin !== browserOrigin || event.data?.type !== "dcpm:present" || !event.ports[0]) return;
	void run(event.data, event.ports[0]);
}, { once: false });

async function run(present: PresentRequest, port: MessagePort): Promise<void> {
	const reply = (message: WalletToBrowser) => {
		port.postMessage(message);
		port.close();
	};
	const card = walletCards().find((c) => c.id === present.instrumentId);
	if (!card) return reply({ type: "result", outcome: "error", error: { name: "NotAllowedError", message: "Unknown instrument." } });

	let verified: VerifiedRequest;
	try {
		verified = await verifyRequest(present);
	} catch (e) {
		const reason = e instanceof RequestRejected ? e.message : "The request could not be read.";
		await showRejected(reason);
		return reply({ type: "result", outcome: "credential", data: { error: "invalid_request", error_description: reason } });
	}

	// Normally provisioned when the scenario is set up; fetched here if missing.
	const heldPromise = credentialFor(card);
	heldPromise.catch(() => {});
	const approved = await showApproval(verified, card, present.origin);
	if (!approved) return reply({ type: "result", outcome: "cancelled" });
	let response: string;
	try {
		response = await buildResponse(verified, await heldPromise, present.origin);
	} catch (e) {
		return reply({ type: "result", outcome: "error", error: { name: "NotAllowedError", message: `The wallet could not present the card: ${(e as Error).message}` } });
	}
	reply({ type: "result", outcome: "credential", data: { response } });
}

const CLAIM_LABELS: Record<string, string> = { network: "Card network", last4: "Last 4 digits of the card number", art: "Card design" };

/**
 * The response the merchant decrypts: an SD-JWT VC presentation disclosing
 * only the requested claims, with a key binding JWT over the nonce, the
 * origin and the payment transaction data, encrypted to the merchant's key.
 */
async function buildResponse(request: VerifiedRequest, held: HeldCredential, origin: string): Promise<string> {
	const presentation = await presentSdJwt(
		held.credential,
		request.claims.map((path) => path[0]!),
		{ nonce: request.nonce, audience: `origin:${origin}`, transactionData: request.transactionData },
		held.deviceKey,
	);
	const payload = { vp_token: { [request.queryId]: [presentation] } };
	const key = await importJWK(request.encryptionKey, "ECDH-ES");
	return new CompactEncrypt(new TextEncoder().encode(JSON.stringify(payload)))
		.setProtectedHeader({ alg: "ECDH-ES", enc: request.encryptionEnc, ...(request.encryptionKey.kid ? { kid: request.encryptionKey.kid } : {}) })
		.encrypt(key);
}

// --- Screens ---

const money = (a: Amount) => new Intl.NumberFormat(undefined, { style: "currency", currency: a.currency }).format(Number(a.value));

function dialog(content: string): HTMLElement {
	const root = document.getElementById("root")!;
	root.innerHTML = `<div class="backdrop"><div class="dialog" role="dialog" aria-modal="true" aria-labelledby="wallet-title" tabindex="-1">
		<header><span class="dot" aria-hidden="true"></span><span id="wallet-title">${wallet.name}</span></header>${content}</div></div>`;
	const el = root.querySelector<HTMLElement>(".dialog")!;
	el.focus();
	return el;
}

function escapeHtml(text: string): string {
	return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function showApproval(request: VerifiedRequest, card: Card, origin: string): Promise<boolean> {
	const shares = request.claims.map(([c]) => `<li>${escapeHtml(CLAIM_LABELS[c!] ?? c!)}</li>`).join("");
	const el = dialog(`
		<p class="lead">Pay <strong>${escapeHtml(request.merchantHost)}</strong></p>
		<p class="amount">${escapeHtml(money(request.amount))}</p>
		<div class="card">${cardArtSvg(card.network, card.last4)}<span>${NETWORK_NAMES[card.network]} •••• ${card.last4}</span></div>
		<div class="shares"><p>Shared with ${escapeHtml(new URL(origin).host)}:</p><ul>${shares}</ul></div>
		<div class="auth" role="status" aria-live="polite"></div>
		<footer>
			<button class="secondary" data-action="cancel">Cancel</button>
			<button class="primary" data-action="confirm"><span aria-hidden="true">\u{1F446}</span> Confirm with fingerprint</button>
		</footer>`);
	return new Promise((resolve) => {
		const status = el.querySelector<HTMLElement>(".auth")!;
		const buttons = el.querySelectorAll<HTMLButtonElement>("button");
		el.querySelector('[data-action="cancel"]')!.addEventListener("click", () => resolve(false));
		el.addEventListener("keydown", (e) => e.key === "Escape" && resolve(false));
		el.querySelector('[data-action="confirm"]')!.addEventListener("click", () => {
			// Simulated biometric check.
			buttons.forEach((b) => (b.disabled = true));
			status.textContent = "Verifying fingerprint…";
			setTimeout(() => {
				status.textContent = "✓ Verified";
				status.classList.add("ok");
				setTimeout(() => resolve(true), 500);
			}, 900);
		});
		el.querySelector<HTMLButtonElement>('[data-action="confirm"]')!.focus();
	});
}

function showRejected(reason: string): Promise<void> {
	const el = dialog(`
		<p class="lead">This payment request can't be trusted</p>
		<p class="reason">${escapeHtml(reason)}</p>
		<footer><button class="primary" data-action="close">Close</button></footer>`);
	return new Promise((resolve) => {
		el.querySelector('[data-action="close"]')!.addEventListener("click", () => resolve());
		el.querySelector<HTMLButtonElement>("button")!.focus();
	});
}
