// The payment sheet of the browser stand-in. It implements the DCPM sub-states
// of a PaymentRequest (spec: "State diagram") and the "authorize a digital
// credential payment" steps, and invokes the chosen wallet. The phone page
// (phone.ts) draws it over the tab, as browser UI the page cannot reach.
import { cardArtSvg } from "../../shared/card-art.ts";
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
import type { Platform } from "../../shared/platforms.ts";
import { originFor } from "../../shared/sites.ts";
import { WALLET_SITES, WALLETS, type InstrumentRecord, type WalletSite } from "../../shared/wallets.ts";
import { matchingQueryId, matchingRecords, metadataFor } from "./instruments.ts";
import { validateSignedRequest } from "./validate.ts";

/** Spec: finite, at most 30 seconds, not observable by the merchant. */
const AUTHORIZE_TIMEOUT_MS = 30_000;

type State = "ACTIVE" | "AWAITING_PRICE_UPDATE" | "READY" | "AUTHORIZING" | "AUTHENTICATING" | "PROCESSING" | "DONE" | "CLOSED";

interface Session {
	port: MessagePort;
	merchantOrigin: string;
	credentialQuery: unknown;
	details: SheetDetails;
	instruments: InstrumentRecord[];
	selected: { handle: string; instrument: InstrumentRecord } | null;
	state: State;
	message: { text: string; kind: "info" | "error" } | null;
}

/** Where the phone page lets the sheet draw, and which messages come from its tab. */
export interface SheetHost {
	platform: Platform;
	/** Layer over the tab for the sheet. */
	root: HTMLElement;
	/** Layer over the whole screen for the wallet's system prompt. */
	systemLayer: HTMLElement;
	/** True if the message was sent by the page in the tab. */
	fromTab: (event: MessageEvent) => boolean;
	/** Opens a credential manager's app, for a user who leaves the sheet to add a card. */
	openWallet: (wallet: WalletSite) => void;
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
		credentialQuery: event.data.credentialQuery,
		details: event.data.details,
		instruments: matchingRecords(event.data.credentialQuery),
		selected: null,
		state: "ACTIVE",
		message: null,
	};
	port.onmessage = (e: MessageEvent<PageToSheet>) => onPageMessage(e.data);
	render();
	host.root.querySelector<HTMLElement>(".sheet")?.focus();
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
	send({
		type: "methodchange",
		methodName: PAYMENT_METHOD,
		methodDetails: {
			type: matchingQueryId(instrument, s.credentialQuery)!,
			instrumentHandle: handle,
			...(metadata ? { metadata } : {}),
		},
	});
	const update = await next("update");
	if (update === "timeout" || s.selected?.handle !== handle) return;
	if (update.details) s.details = update.details;
	setState("READY", update.details?.error ? { text: update.details.error, kind: "error" } : null);
}

const returnToReady = (text: string) => setState("READY", { text, kind: "error" });

function fail(error: SerializedError): void {
	send({ type: "reject", error });
	close();
}

/** Spec: "authorize a digital credential payment". */
async function authorize(): Promise<void> {
	const s = session;
	if (!s || s.state !== "READY" || !s.selected) return;
	const total: Amount = { ...s.details.total.amount };
	setState("AUTHORIZING");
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
	if (!validation.ok) return fail(validation.error);

	setState("AUTHENTICATING");
	const result = await invokeWallet({
		type: "dcpm:present",
		request: signedRequest,
		origin: s.merchantOrigin,
		total,
		instrumentId: selection.instrument.instrumentId,
	}, selection.instrument);
	if (session !== s) return;

	if (result.outcome === "cancelled") return returnToReady(`Payment cancelled in ${WALLETS[selection.instrument.wallet].name}. Choose Pay to try again.`);
	if (result.outcome === "error") return fail(result.error);
	const error = (result.data as { error?: unknown }).error;
	if (error === "access_denied") return returnToReady(`Payment cancelled in ${WALLETS[selection.instrument.wallet].name}. Choose Pay to try again.`);
	if (error !== undefined) return fail({ name: "OperationError", message: "The wallet could not complete the payment." });

	setState("PROCESSING");
	send({ type: "accept", methodName: PAYMENT_METHOD, details: { protocol: signedRequest.protocol, data: result.data } });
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

/** Every cancellation, including leaving to add a card, rejects show() identically (spec: "No matching instrument behavior"). */
const CANCELLED: SerializedError = { name: "AbortError", message: "The user cancelled the payment." };

function cancel(): void {
	if (!session || ["AUTHENTICATING", "PROCESSING", "DONE"].includes(session.state)) return;
	fail(CANCELLED);
}

/** The user follows the empty sheet's guidance: the sheet closes as cancelled, then the wallet opens. */
function leaveToAddCard(wallet: WalletSite): void {
	if (!session || session.instruments.length > 0) return;
	fail(CANCELLED);
	host.openWallet(wallet);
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
const artUrl = (r: InstrumentRecord) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(cardArtSvg(r.art.network, r.art.last4))}`;

function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & Record<string, unknown> = {}, ...children: (Node | string | null)[]): HTMLElementTagNameMap[K] {
	const el = document.createElement(tag);
	for (const [key, value] of Object.entries(props)) {
		if (key.startsWith("aria-") || key === "role" || key.startsWith("data-")) el.setAttribute(key, String(value));
		else (el as unknown as Record<string, unknown>)[key] = value;
	}
	el.append(...children.filter((c): c is Node | string => c !== null));
	return el;
}

const LOCK_ICON = `<svg viewBox="0 0 24 24" width="14" height="14"><path fill="currentColor" d="M7 10V8a5 5 0 0 1 10 0v2h1a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1zm2 0h6V8a3 3 0 0 0-6 0z"/></svg>`;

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

	const instruments = s.instruments.length
		? h(
				"fieldset",
				{ className: "instruments", disabled: busy },
				h("legend", {}, "Pay with"),
				...s.instruments.map((r) =>
					h(
						"label",
						{ className: "instrument" },
						h("input", {
							type: "radio",
							name: "instrument",
							checked: s.selected?.instrument === r,
							onchange: () => void selectInstrument(r),
							"data-key": `instrument-${r.wallet}-${r.instrumentId}`,
						}),
						h("img", { src: artUrl(r), alt: "", width: 52, height: 33 }),
						h("span", { className: "names" }, h("span", { className: "name" }, r.displayName), h("span", { className: "wallet" }, WALLETS[r.wallet].name)),
					),
				),
			)
		: h(
				"section",
				{ className: "empty" },
				h("h2", {}, "No cards available"),
				h("p", {}, `${new URL(s.merchantOrigin).host} accepts payment cards held in a digital wallet. None of the wallets on this phone has a matching card.`),
				h("p", {}, "To add one, open a wallet, then start checkout again."),
				h(
					"div",
					{ className: "add-card" },
					...WALLET_SITES.map((w) => h("button", { "data-key": `add-${w}`, className: "tonal", onclick: () => leaveToAddCard(w) }, `Open ${WALLETS[w].name}`)),
				),
			);

	const status = h(
		"div",
		{ className: `status ${s.message?.kind ?? ""}`, role: s.message?.kind === "error" ? "alert" : "status", "aria-live": "polite" },
		s.message?.text ?? STATUS[s.state] ?? (s.instruments.length && !s.selected ? "Choose a card to continue." : ""),
	);
	if (busy && s.state !== "DONE") status.prepend(h("span", { className: "spinner", "aria-hidden": "true" }));

	const sheet = h(
		"div",
		{ className: "sheet", role: "dialog", "aria-modal": "true", "aria-labelledby": "sheet-title", tabIndex: -1 },
		h("div", { className: "handle", "aria-hidden": "true" }),
		h(
			"header",
			{},
			h("div", {}, h("h1", { id: "sheet-title" }, "Payment"), h("div", { className: "origin" }, h("span", { className: "lock", "aria-hidden": "true", innerHTML: LOCK_ICON }), new URL(s.merchantOrigin).host)),
			h("button", { "data-key": "close", className: "close", "aria-label": "Cancel payment", onclick: cancel, disabled: ["AUTHENTICATING", "PROCESSING", "DONE"].includes(s.state) }, "×"),
		),
		summary,
		instruments,
		status,
		h(
			"footer",
			{},
			h("button", { "data-key": "cancel", className: "secondary", onclick: cancel, disabled: ["AUTHENTICATING", "PROCESSING", "DONE"].includes(s.state) }, "Cancel"),
			// With no card to choose, the user can only cancel; there is nothing to pay with.
			s.instruments.length ? h("button", { "data-key": "pay", className: "primary", onclick: () => void authorize(), disabled: s.state !== "READY" }, "Pay") : null,
		),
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

