// The payment sheet of the browser stand-in. It implements the DCPM sub-states
// of a PaymentRequest (spec: "State diagram") and the "authorize a digital
// credential payment" steps, and invokes the chosen wallet. The phone page
// (phone.ts) draws it over the tab, as browser UI the page cannot reach.
import { instrumentArtSvg } from "../../shared/card-art.ts";
import { PAYMENT_METHOD, type Amount } from "../../shared/checkout.ts";
import type {
	DigitalCredentialSignedRequest,
	OpenSheet,
	PageToSheet,
	PresentRequest,
	SerializedError,
	SheetDetails,
	SheetToPage,
	WalletToBrowser,
} from "../../shared/protocol.ts";
import type { AuthMode } from "../../shared/lab-controls.ts";
import { PLATFORMS, type Platform } from "../../shared/platforms.ts";
import { attest } from "./attestation.ts";
import { originFor } from "../../shared/sites.ts";
import { WALLETS, type InstrumentRecord } from "../../shared/wallets.ts";
import { svgDataUrl, walletIconSvg } from "../../shared/wallet-icons.ts";
import { matchingQueryId, matchingRecords, metadataFor } from "./instruments.ts";
import { trace } from "../trace.ts";
import { validateSignedRequest } from "./validate.ts";

/** Spec: finite, at most 30 seconds, not observable by the merchant. */
const AUTHORIZE_TIMEOUT_MS = 30_000;

type State = "ACTIVE" | "AWAITING_PRICE_UPDATE" | "READY" | "AUTHORIZING" | "AUTHENTICATING" | "PROCESSING" | "DONE" | "CLOSED";

interface Session {
	port: MessagePort;
	merchantOrigin: string;
	/** What the sheet calls the merchant: its page's title, or its host if it has none. */
	merchantName: string;
	credentialQuery: unknown;
	details: SheetDetails;
	instruments: InstrumentRecord[];
	selected: { handle: string; instrument: InstrumentRecord } | null;
	state: State;
	message: { text: string; kind: "info" | "error" } | null;
	/** True while the browser's own fingerprint prompt is up (lab control "Browser verifies at Pay"). */
	verifying: boolean;
}

/** Where the phone page lets the sheet draw, and which messages come from its tab. */
export interface SheetHost {
	platform: Platform;
	/** Who authenticates the user: the wallet, or the browser at Pay (a lab control). */
	auth: AuthMode;
	/** Layer over the tab for the sheet. */
	root: HTMLElement;
	/** Layer over the whole screen for the wallet's system prompt. */
	systemLayer: HTMLElement;
	/** True if the message was sent by the page in the tab. */
	fromTab: (event: MessageEvent) => boolean;
}

let host: SheetHost;
let session: Session | null = null;
const waiters = new Map<string, (message: PageToSheet) => void>();

// --- Messaging with the merchant page ---

export function startSheet(sheetHost: SheetHost): void {
	host = sheetHost;
	window.addEventListener("message", onOpen);
	document.addEventListener("keydown", (e) => {
		if (e.key === "Escape") cancel();
	});
}

function onOpen(event: MessageEvent<OpenSheet>): void {
	if (session || !host.fromTab(event) || event.data?.type !== "dcpm:open-sheet" || !event.ports[0]) return;
	// The merchant's origin comes from the browser, not from anything the page says.
	const port = event.ports[0];
	session = {
		port,
		merchantOrigin: event.origin,
		merchantName: String(event.data.pageTitle ?? "").trim().slice(0, 60) || new URL(event.origin).host,
		credentialQuery: event.data.credentialQuery,
		details: event.data.details,
		instruments: matchingRecords(event.data.credentialQuery),
		selected: null,
		state: "ACTIVE",
		message: null,
		verifying: false,
	};
	port.onmessage = (e: MessageEvent<PageToSheet>) => onPageMessage(e.data);
	trace("sheet.opened", {
		merchantOrigin: session.merchantOrigin,
		instruments: session.instruments.map((r) => ({ displayName: r.displayName, wallet: WALLETS[r.wallet].name })),
	});
	render();
	host.root.querySelector<HTMLElement>(".sheet")?.focus();
	// With one instrument there is nothing to choose: the browser selects it, so
	// the merchant still gets its paymentmethodchange and instrumentHandle.
	if (session.instruments.length === 1) void selectInstrument(session.instruments[0]!);
}

function send(message: SheetToPage): void {
	session?.port.postMessage(message);
}

function onPageMessage(message: PageToSheet): void {
	if (message.type === "abort") return close();
	if (message.type === "complete") return finish(message.result);
	const waiter = waiters.get(message.type);
	if (waiter) {
		waiters.delete(message.type);
		waiter(message);
	}
}

function next<T extends PageToSheet["type"]>(type: T, timeoutMs?: number): Promise<Extract<PageToSheet, { type: T }> | "timeout"> {
	return new Promise((resolve) => {
		waiters.set(type, resolve as (m: PageToSheet) => void);
		if (timeoutMs) {
			setTimeout(() => {
				if (waiters.get(type) === (resolve as unknown)) {
					waiters.delete(type);
					resolve("timeout");
				}
			}, timeoutMs);
		}
	});
}

// --- State transitions ---

function setState(state: State, message: Session["message"] = null): void {
	if (!session) return;
	session.state = state;
	session.message = message;
	render();
}

async function selectInstrument(instrument: InstrumentRecord): Promise<void> {
	const s = session;
	if (!s || !["ACTIVE", "READY"].includes(s.state)) return;
	// Spec: "Instrument selection". A fresh handle for every selection.
	const handle = crypto.randomUUID();
	s.selected = { handle, instrument };
	setState("AWAITING_PRICE_UPDATE");
	const metadata = metadataFor(instrument);
	const methodDetails = {
		type: matchingQueryId(instrument, s.credentialQuery)!,
		instrumentHandle: handle,
		...(metadata ? { metadata } : {}),
	};
	trace("methodchange", { methodDetails, instrument: instrument.displayName, wallet: WALLETS[instrument.wallet].name, instrumentId: instrument.instrumentId });
	send({ type: "methodchange", methodName: PAYMENT_METHOD, methodDetails });
	const update = await next("update");
	if (update === "timeout" || s.selected?.handle !== handle) return;
	if (update.details) s.details = update.details;
	setState("READY", update.details?.error ? { text: update.details.error, kind: "error" } : null);
}

/** Spec: "return to ready with a message". */
function returnToReady(text: string): void {
	trace("returned", { message: text });
	setState("READY", { text, kind: "error" });
}

function fail(error: SerializedError): void {
	trace("rejected", { error });
	send({ type: "reject", error });
	close();
}

/** Spec: "authorize a digital credential payment". */
async function authorize(): Promise<void> {
	const s = session;
	if (!s || s.state !== "READY" || !s.selected || s.verifying) return;
	const total: Amount = { ...s.details.total.amount };

	// Spec: the browser may collect the user's authentication at Pay and attest
	// it to the wallet. The prompt comes first; cancelling it leaves the sheet ready.
	let authTime: number | undefined;
	if (host.auth === "browser") {
		s.verifying = true;
		const verified = await verifyUser(total, s.merchantName);
		s.verifying = false;
		if (session !== s) return;
		if (!verified) {
			trace("ua.cancelled");
			return;
		}
		authTime = Math.floor(Date.now() / 1000);
		trace("ua.authenticated", { total });
	}
	setState("AUTHORIZING");
	trace("authorize", { total });
	send({ type: "authorize", total });

	const dispatched = await next("authorize-dispatched");
	if (dispatched === "timeout") return;
	if (dispatched.outcome === "decline") return returnToReady(dispatched.reason || "The merchant could not accept this payment.");
	if (dispatched.outcome === "none") {
		return fail({ name: "InvalidStateError", message: "The merchant did not respond to paymentauthorize." });
	}
	const selection = s.selected;
	if (dispatched.instrumentHandle !== selection.handle) {
		return fail({ name: "SecurityError", message: "The instrumentHandle does not match the selected card." });
	}

	const settled = await next("signed-request", AUTHORIZE_TIMEOUT_MS);
	if (settled === "timeout") return returnToReady("The merchant took too long to respond. Try again.");
	if (!settled.ok) return returnToReady("Something went wrong with this payment. Try again.");

	const signedRequest = settled.value as DigitalCredentialSignedRequest;
	if (typeof signedRequest?.protocol !== "string" || typeof signedRequest.data !== "object" || signedRequest.data === null) {
		return fail({ name: "TypeError", message: "The merchant's response is not a signed request." });
	}
	const validation = validateSignedRequest(signedRequest, s.credentialQuery, total);
	trace("validated", { ok: validation.ok, error: validation.ok ? undefined : validation.error, protocol: signedRequest.protocol, total });
	if (!validation.ok) return fail(validation.error);

	setState("AUTHENTICATING");
	const present: PresentRequest = {
		type: "dcpm:present",
		request: signedRequest,
		origin: s.merchantOrigin,
		total,
		instrumentId: selection.instrument.instrumentId,
	};
	if (authTime !== undefined && typeof signedRequest.data.request === "string") {
		present.uaAttestation = await attest({
			wallet: originFor(selection.instrument.wallet, location.origin),
			requestJws: signedRequest.data.request,
			origin: present.origin,
			amount: total,
			instrument: present.instrumentId,
			authTime,
		}).catch(() => undefined);
		if (session !== s) return;
	}
	trace("invoke", {
		wallet: WALLETS[selection.instrument.wallet].name,
		origin: present.origin,
		total,
		instrumentId: present.instrumentId,
		uaAttestation: present.uaAttestation,
	});
	const result = await invokeWallet(present, selection.instrument);
	if (session !== s) return;

	if (result.outcome === "cancelled") return returnToReady(`Payment cancelled in ${WALLETS[selection.instrument.wallet].name}. Choose Pay to try again.`);
	if (result.outcome === "error") return fail(result.error);
	const error = (result.data as { error?: unknown }).error;
	if (error === "access_denied") return returnToReady(`Payment cancelled in ${WALLETS[selection.instrument.wallet].name}. Choose Pay to try again.`);
	if (error !== undefined) return fail({ name: "OperationError", message: "The wallet could not complete the payment." });

	setState("PROCESSING");
	const details = { protocol: signedRequest.protocol, data: result.data };
	trace("accept", { methodName: PAYMENT_METHOD, details });
	send({ type: "accept", methodName: PAYMENT_METHOD, details });
}

/** Stands in for the Digital Credentials API call, constrained to the chosen instrument. */
function invokeWallet(present: PresentRequest, instrument: InstrumentRecord): Promise<Extract<WalletToBrowser, { type: "result" }>> {
	const walletOrigin = originFor(instrument.wallet, location.origin);
	const frame = document.createElement("iframe");
	frame.className = "wallet-frame";
	frame.title = `${WALLETS[instrument.wallet].name} (credential manager)`;
	frame.src = `${walletOrigin}/present/?platform=${host.platform}`;
	return new Promise((resolve) => {
		frame.addEventListener(
			"load",
			() => {
				const channel = new MessageChannel();
				channel.port1.onmessage = (e: MessageEvent<WalletToBrowser>) => {
					channel.port1.close();
					frame.remove();
					resolve(e.data);
				};
				frame.contentWindow!.postMessage(present, walletOrigin, [channel.port2]);
				frame.focus();
			},
			{ once: true },
		);
		host.systemLayer.append(frame);
	});
}

function cancel(): void {
	if (!session || session.verifying || ["AUTHENTICATING", "PROCESSING", "DONE"].includes(session.state)) return;
	fail({ name: "AbortError", message: "The user cancelled the payment." });
}

const FINGERPRINT_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
	<path d="M5.5 9.5a7 7 0 0 1 13 0"/><path d="M7 19.5c-1-1.6-1.5-3.4-1.5-5.5a6.5 6.5 0 0 1 13 0v.5"/>
	<path d="M10 20.5c-.9-1.8-1.3-3.8-1.3-6a3.3 3.3 0 0 1 6.6 0c0 1.5.1 3 .7 4.5"/><path d="M12 14.5c0 2.3.6 4.4 1.8 6.3"/>
	<path d="M6.5 5.5a9 9 0 0 1 11 0"/></g></svg>`;
const CHECK_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="m6 12.5 4 4 8-9"/></svg>`;
const BROWSER_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.8"/><path fill="none" stroke="currentColor" stroke-width="1.5" d="M3 12h18M12 3c2.5 2.6 3.7 5.6 3.7 9S14.5 18.4 12 21c-2.5-2.6-3.7-5.6-3.7-9S9.5 5.6 12 3z"/></svg>`;

/**
 * The browser's fingerprint prompt at Pay, drawn as the platform's biometric
 * prompt over the whole screen. Tapping the icon is touching the sensor.
 */
function verifyUser(total: Amount, merchantName: string): Promise<boolean> {
	const browserName = PLATFORMS[host.platform].browser;
	const backdrop = h("div", { className: "biometric-backdrop" });
	backdrop.innerHTML = `<div class="biometric" role="dialog" aria-modal="true" aria-labelledby="biometric-title" tabindex="-1">
		<header><span class="app-icon">${BROWSER_ICON}</span><span>${browserName}</span></header>
		<h2 id="biometric-title">Verify it's you</h2>
		<p class="subtitle"></p>
		<button class="fingerprint" data-action="confirm" aria-label="Touch the fingerprint sensor">${FINGERPRINT_ICON}</button>
		<p class="auth" role="status" aria-live="polite">Touch the fingerprint sensor</p>
		<footer><button class="text" data-action="cancel">Cancel</button></footer>
	</div>`;
	backdrop.querySelector(".subtitle")!.textContent = `Confirm paying ${money(total)} to ${merchantName}`;
	host.systemLayer.append(backdrop);
	const dialog = backdrop.querySelector<HTMLElement>(".biometric")!;
	const sensor = backdrop.querySelector<HTMLButtonElement>(".fingerprint")!;
	const status = backdrop.querySelector<HTMLElement>(".auth")!;
	dialog.focus();
	return new Promise((resolve) => {
		const done = (ok: boolean) => {
			backdrop.remove();
			host.root.querySelector<HTMLElement>(".sheet")?.focus();
			resolve(ok);
		};
		backdrop.querySelector('[data-action="cancel"]')!.addEventListener("click", () => done(false));
		dialog.addEventListener("keydown", (e) => {
			if (e.key !== "Escape") return;
			e.stopPropagation();
			done(false);
		});
		sensor.addEventListener("click", () => {
			if (sensor.disabled) return;
			sensor.disabled = true;
			sensor.classList.add("reading");
			status.textContent = "Checking…";
			setTimeout(() => {
				sensor.classList.replace("reading", "ok");
				sensor.innerHTML = CHECK_ICON;
				status.textContent = "Verified";
				status.classList.add("ok");
				setTimeout(() => done(true), 500);
			}, 700);
		});
	});
}

function finish(result: "success" | "fail" | "unknown"): void {
	setState("DONE", result === "fail" ? { text: "The merchant could not complete the payment.", kind: "error" } : null);
	setTimeout(close, result === "fail" ? 2500 : 1200);
}

function close(): void {
	if (!session) return;
	send({ type: "closed" });
	session.port.close();
	session = null;
	render();
}

// --- Rendering ---

const money = (a: Amount) => new Intl.NumberFormat(undefined, { style: "currency", currency: a.currency }).format(Number(a.value));
const artUrl = (r: InstrumentRecord) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(instrumentArtSvg(r.art))}`;

function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & Record<string, unknown> = {}, ...children: (Node | string | null)[]): HTMLElementTagNameMap[K] {
	const el = document.createElement(tag);
	for (const [key, value] of Object.entries(props)) {
		if (key.startsWith("aria-") || key === "role" || key.startsWith("data-")) el.setAttribute(key, String(value));
		else (el as unknown as Record<string, unknown>)[key] = value;
	}
	el.append(...children.filter((c): c is Node | string => c !== null));
	return el;
}

const CLOSE_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M7 7l10 10M17 7 7 17"/></svg>`;

const STATUS: Partial<Record<State, string>> = {
	AWAITING_PRICE_UPDATE: "Checking the price with the merchant…",
	AUTHORIZING: "Contacting the merchant…",
	AUTHENTICATING: "Continue in your wallet…",
	PROCESSING: "Processing payment…",
	DONE: "Payment complete",
};

function render(): void {
	const root = host.root;
	const s = session;
	if (!s) {
		root.replaceChildren();
		return;
	}
	const busy = ["AWAITING_PRICE_UPDATE", "AUTHORIZING", "AUTHENTICATING", "PROCESSING", "DONE"].includes(s.state);

	const summary = h(
		"section",
		{ className: "summary", "aria-label": "Order summary" },
		...s.details.displayItems.map((item) => h("div", { className: "line" }, h("span", {}, item.label), h("span", {}, money(item.amount)))),
		h("div", { className: "line total", "aria-live": "polite" }, h("span", {}, s.details.total.label), h("strong", {}, money(s.details.total.amount))),
	);

	// What one instrument shows, whether it can be chosen or is the only one.
	const describe = (r: InstrumentRecord) => [
		h("img", { className: "art", src: artUrl(r), alt: "", width: 52, height: 33 }),
		h(
			"span",
			{ className: "names" },
			h("span", { className: "name" }, r.displayName),
			h("span", { className: "wallet" }, h("img", { src: svgDataUrl(walletIconSvg(r.wallet)), alt: "", width: 16, height: 16 }), WALLETS[r.wallet].name),
		),
	];
	const key = (r: InstrumentRecord) => `instrument-${r.wallet}-${r.instrumentId}`;
	const [only] = s.instruments;

	const instruments = s.instruments.length
		? h(
				"fieldset",
				{ className: "instruments", disabled: busy },
				h("legend", {}, "Pay with"),
				...(s.instruments.length === 1
					? [h("div", { className: "instrument only", "data-instrument": key(only!) }, ...describe(only!))]
					: s.instruments.map((r) =>
							h(
								"label",
								{ className: "instrument", "data-instrument": key(r) },
								h("input", {
									type: "radio",
									name: "instrument",
									checked: s.selected?.instrument === r,
									onchange: () => void selectInstrument(r),
									"data-key": key(r),
								}),
								...describe(r),
							),
						)),
			)
		: h(
				"section",
				{ className: "empty" },
				// Spec: the sheet still appears, showing no available instruments. Its
				// note suggests explaining why (the merchant accepts payment credentials
				// the user doesn't hold yet) and how to add one to a credential manager.
				h("h2", {}, "No cards available"),
				h("p", {}, `${s.merchantName} accepts payment cards you don't hold yet.`),
				h("p", {}, "To pay this way, add a card to a wallet on this phone, then start checkout again."),
			);

	const status = h(
		"div",
		{ className: `status ${s.message?.kind ?? ""}`, role: s.message?.kind === "error" ? "alert" : "status", "aria-live": "polite" },
		s.message?.text ?? STATUS[s.state] ?? (s.instruments.length && !s.selected ? (s.instruments.every((r) => r.art.kind === "card") ? "Choose a card to continue." : "Choose a card or account to continue.") : ""),
	);
	if (busy && s.state !== "DONE") status.prepend(h("span", { className: "spinner", "aria-hidden": "true" }));

	const sheet = h(
		"div",
		{ className: "sheet", role: "dialog", "aria-modal": "true", "aria-labelledby": "sheet-title", tabIndex: -1 },
		h("div", { className: "handle", "aria-hidden": "true" }),
		h(
			"header",
			{},
			h("div", {}, h("h1", { id: "sheet-title" }, "Payment"), h("div", { className: "merchant" }, s.merchantName)),
			h("button", { "data-key": "cancel", className: "close", "aria-label": "Cancel payment", innerHTML: CLOSE_ICON, onclick: cancel, disabled: ["AUTHENTICATING", "PROCESSING", "DONE"].includes(s.state) }),
		),
		summary,
		instruments,
		status,
		// Spec: with no matching instrument "the user can only cancel".
		s.instruments.length ? h("footer", {}, h("button", { "data-key": "pay", className: "primary", onclick: () => void authorize(), disabled: s.state !== "READY" }, "Pay")) : null,
	);

	const focusKey = document.activeElement?.getAttribute("data-key") ?? null;
	// Animate the sheet in on first render only; later renders replace it in place.
	if (!root.querySelector(".sheet")) sheet.classList.add("entering");
	root.replaceChildren(h("div", { className: "backdrop" }, sheet));
	// Keep keyboard focus stable across re-renders; after an error, land on Pay (spec: "Focus management").
	const target = s.message?.kind === "error" && s.state === "READY" ? "pay" : focusKey;
	const el = target ? sheet.querySelector<HTMLElement>(`[data-key="${target}"]`) : null;
	if (el && !(el as HTMLButtonElement).disabled) el.focus();
	else sheet.focus();
}

