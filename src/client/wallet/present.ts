// The wallet's ceremony: invoked by the browser for one chosen instrument (card or bank account), it checks
// the merchant's signed request, shows the payment, authenticates the user,
// and returns a response encrypted to the merchant. Drawn as the phone's
// system prompt (Android: a bottom sheet, then a fingerprint prompt).
import { CompactEncrypt, importJWK } from "jose";
import { instrumentArtSvg } from "../../shared/card-art.ts";
import type { Amount } from "../../shared/checkout.ts";
import type { PresentRequest, WalletToBrowser } from "../../shared/protocol.ts";
import { decodeDisclosure, presentSdJwt, splitSdJwt } from "../../shared/sd-jwt.ts";
import { trace } from "../trace.ts";
import { originFor } from "../../shared/sites.ts";
import { artOf, instrumentName, VCT_FOR_KIND, type Instrument } from "../../shared/wallets.ts";
import { credentialFor, type HeldCredential } from "./credentials.ts";
import { cancelReply, thisWallet, trustedBrowserKey, walletInstruments } from "./store.ts";
import { checkAttestation } from "./ua-attestation.ts";
import "@fontsource-variable/roboto";
import "./wallet.css";
import { PLATFORMS, platformFrom } from "../../shared/platforms.ts";
import { RequestRejected, verifyRequest, type VerifiedRequest } from "./verify-request.ts";

const wallet = thisWallet();
const browserOrigin = originFor("browser", location.origin);
document.documentElement.style.setProperty("--brand", wallet.color);
// The phone's platform decides the look of the system prompt. Only Android exists so far.
const platform = platformFrom(new URLSearchParams(location.search).get("platform"));
document.documentElement.dataset.platform = platform;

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
	const instrument = walletInstruments().find((i) => i.id === present.instrumentId);
	if (!instrument) return reply({ type: "result", outcome: "error", error: { name: "NotAllowedError", message: "Unknown instrument." } });

	let verified: VerifiedRequest;
	try {
		verified = await verifyRequest(present, VCT_FOR_KIND[instrument.kind]);
	} catch (e) {
		const reason = e instanceof RequestRejected ? e.message : "The request could not be read.";
		trace("wallet.rejected", { reason });
		await showRejected(reason);
		return reply({ type: "result", outcome: "credential", data: { error: "invalid_request", error_description: reason } });
	}

	trace("wallet.verified", {
		merchantHost: verified.merchantHost,
		clientId: verified.clientId,
		origin: present.origin,
		amount: verified.amount,
		claims: verified.claims.map((p) => p.join(".")),
	});

	// Normally provisioned when the scenario is set up; fetched here if missing.
	const heldPromise = credentialFor(instrument);
	heldPromise.catch(() => {});
	// Spec: the wallet may rely on the browser's authentication only if it can
	// verify the attestation; otherwise it authenticates the user itself.
	let browserAuthenticated = false;
	if (present.uaAttestation !== undefined) {
		const check = await checkAttestation(present, location.origin, { origin: browserOrigin, key: trustedBrowserKey() });
		browserAuthenticated = check.ok;
		trace("wallet.attestation", check.ok ? { ok: true, attestation: present.uaAttestation } : { ok: false, reason: check.reason, attestation: present.uaAttestation });
	}
	const approved = (await showConsent(verified, instrument, present.origin, browserAuthenticated)) && (browserAuthenticated || (await showFingerprint(verified, present.origin)));
	if (!approved) {
		// OpenID4VP lets a wallet report the user declining as an access_denied
		// error response; by default this wallet cancels the ceremony instead.
		if (cancelReply() === "access_denied") {
			const data = { error: "access_denied" };
			trace("wallet.response", data);
			return reply({ type: "result", outcome: "credential", data });
		}
		trace("wallet.cancelled");
		return reply({ type: "result", outcome: "cancelled" });
	}
	trace("wallet.approved", { instrument: instrumentName(instrument), authenticatedBy: browserAuthenticated ? "browser" : "wallet", browserName: PLATFORMS[platform].browser });
	let response: string;
	try {
		response = await buildResponse(verified, await heldPromise, present.origin);
	} catch (e) {
		return reply({ type: "result", outcome: "error", error: { name: "NotAllowedError", message: `The wallet could not present the credential: ${(e as Error).message}` } });
	}
	trace("wallet.response", { response });
	reply({ type: "result", outcome: "credential", data: { response } });
}

const CLAIM_LABELS: Record<Instrument["kind"], Record<string, string>> = {
	card: { bank: "Bank name", funding_type: "Debit or credit", last4: "Last 4 digits of the card number", art: "Card design" },
	bank: { bank: "Bank name", account_type: "Account type", last4: "Last 4 digits of the account number", art: "Account design" },
};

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
	const shared = request.claims.map((path) => path[0]!);
	const keptBack = splitSdJwt(held.credential).disclosures.map((d) => decodeDisclosure(d).name).filter((name) => !shared.includes(name));
	trace("wallet.presented", { presentation, keptBack });
	const payload = { vp_token: { [request.queryId]: [presentation] } };
	const key = await importJWK(request.encryptionKey, "ECDH-ES");
	return new CompactEncrypt(new TextEncoder().encode(JSON.stringify(payload)))
		.setProtectedHeader({ alg: "ECDH-ES", enc: request.encryptionEnc, ...(request.encryptionKey.kid ? { kid: request.encryptionKey.kid } : {}) })
		.encrypt(key);
}

// --- Screens ---

const money = (a: Amount) => new Intl.NumberFormat(undefined, { style: "currency", currency: a.currency }).format(Number(a.value));

/** Shows one system sheet, replacing the previous one. Focus goes to the sheet, as on a touch screen; Tab reaches the buttons. */
function sheet(content: string, className = ""): HTMLElement {
	const root = document.getElementById("root")!;
	root.innerHTML = `<div class="backdrop"><div class="dialog ${className}" role="dialog" aria-modal="true" aria-labelledby="wallet-title" tabindex="-1">
		<header><span class="app-icon" aria-hidden="true">${escapeHtml(wallet.name[0]!)}</span><span id="wallet-title">${escapeHtml(wallet.name)}</span></header>${content}</div></div>`;
	const el = root.querySelector<HTMLElement>(".dialog")!;
	el.focus();
	return el;
}

function escapeHtml(text: string): string {
	return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

const FINGERPRINT_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
	<path d="M5.5 9.5a7 7 0 0 1 13 0"/><path d="M7 19.5c-1-1.6-1.5-3.4-1.5-5.5a6.5 6.5 0 0 1 13 0v.5"/>
	<path d="M10 20.5c-.9-1.8-1.3-3.8-1.3-6a3.3 3.3 0 0 1 6.6 0c0 1.5.1 3 .7 4.5"/><path d="M12 14.5c0 2.3.6 4.4 1.8 6.3"/>
	<path d="M6.5 5.5a9 9 0 0 1 11 0"/></g></svg>`;
const CHECK_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="m6 12.5 4 4 8-9"/></svg>`;

function choice(el: HTMLElement, onConfirm?: () => void): Promise<boolean> {
	return new Promise((resolve) => {
		el.querySelector('[data-action="cancel"]')?.addEventListener("click", () => resolve(false));
		el.addEventListener("keydown", (e) => e.key === "Escape" && resolve(false));
		el.querySelector('[data-action="confirm"]')?.addEventListener("click", () => (onConfirm ? onConfirm() : resolve(true)));
		if (onConfirm) el.addEventListener("dcpm:verified", () => resolve(true));
	});
}

/** The approval sheet. Unless the browser already authenticated the user, the fingerprint prompt follows. */
function showConsent(request: VerifiedRequest, instrument: Instrument, origin: string, browserAuthenticated: boolean): Promise<boolean> {
	const shares = request.claims.map(([c]) => `<li>${escapeHtml(CLAIM_LABELS[instrument.kind][c!] ?? c!)}</li>`).join("");
	const el = sheet(`
		<p class="lead">Pay <strong>${escapeHtml(request.merchantHost)}</strong></p>
		<p class="amount">${escapeHtml(money(request.amount))}</p>
		<div class="card">${instrumentArtSvg(artOf(instrument))}<span>${escapeHtml(instrumentName(instrument))}</span></div>
		<div class="shares"><p>Shared with ${escapeHtml(new URL(origin).host)}:</p><ul>${shares}</ul></div>
		${browserAuthenticated ? `<p class="verified-by">${CHECK_ICON}<span>You verified it's you in ${escapeHtml(PLATFORMS[platform].browser)} when you tapped Pay.</span></p>` : ""}
		<footer>
			<button class="secondary" data-action="cancel">Cancel</button>
			<button class="primary" data-action="confirm">Continue</button>
		</footer>`);
	return choice(el);
}

/** Stands in for the platform's biometric prompt. Tapping the icon is touching the sensor. */
function showFingerprint(request: VerifiedRequest, origin: string): Promise<boolean> {
	const el = sheet(`
		<h2 class="prompt-title">Verify it's you</h2>
		<p class="prompt-subtitle">Confirm paying ${escapeHtml(money(request.amount))} to ${escapeHtml(new URL(origin).host)}</p>
		<button class="fingerprint" data-action="confirm" aria-label="Touch the fingerprint sensor">${FINGERPRINT_ICON}</button>
		<p class="auth" role="status" aria-live="polite">Touch the fingerprint sensor</p>
		<footer class="prompt-footer"><button class="text" data-action="cancel">Cancel</button></footer>`, "prompt");
	const sensor = el.querySelector<HTMLButtonElement>(".fingerprint")!;
	const status = el.querySelector<HTMLElement>(".auth")!;
	return choice(el, () => {
		if (sensor.disabled) return;
		sensor.disabled = true;
		sensor.classList.add("reading");
		status.textContent = "Checking…";
		setTimeout(() => {
			sensor.classList.replace("reading", "ok");
			sensor.innerHTML = CHECK_ICON;
			status.textContent = "Verified";
			status.classList.add("ok");
			setTimeout(() => el.dispatchEvent(new Event("dcpm:verified")), 500);
		}, 700);
	});
}

function showRejected(reason: string): Promise<void> {
	const el = sheet(`
		<p class="lead">This payment request can't be trusted</p>
		<p class="reason">${escapeHtml(reason)}</p>
		<footer><button class="primary" data-action="confirm">Close</button></footer>`);
	return choice(el).then(() => undefined);
}
