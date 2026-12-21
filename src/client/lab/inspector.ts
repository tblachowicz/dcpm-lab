// The lab inspector (DESIGN.md, "Inspector"): lab tooling on the stage, not
// part of the merchant. Each party reports its own steps with postMessage; the
// inspector files a step only if the sender's origin owns the step's lane, so
// no page can speak for another party. It draws a four-lane sequence diagram
// and, for the selected step, what the merchant learns, what stays in the
// browser and in the wallet, and the decoded payloads.
import { decodeProtectedHeader } from "jose";
import { base64url } from "jose";
import { decodeDisclosure, splitSdJwt } from "../../shared/sd-jwt.ts";
import { originFor, siteForHost } from "../../shared/sites.ts";
import { LANES, type Lane, type StepId, type TraceMessage } from "../../shared/trace.ts";
import { WALLETS, type WalletSite } from "../../shared/wallets.ts";
import "./inspector.css";

// Payloads are whatever the parties sent; the catalogue reads them loosely.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Data = Record<string, any>;

interface Payload {
	label: string;
	value: unknown;
}

interface Step {
	from: Lane;
	to?: Lane;
	/** Short label on the diagram. */
	label: (d: Data) => string;
	/** What happens, in a sentence or two, with the spec section it follows. */
	explain: string;
	merchant?: (d: Data) => string[];
	browser?: (d: Data) => string[];
	wallet?: (d: Data) => string[];
	payloads?: (d: Data) => Payload[];
}

const LANE_NAMES: Record<Lane, string> = { server: "Shop server", shop: "Shop page", browser: "Browser", wallet: "Wallet" };

const money = (a?: { currency: string; value: string }) =>
	a ? new Intl.NumberFormat(undefined, { style: "currency", currency: a.currency }).format(Number(a.value)) : "?";

function decodeSegment(segment: string): unknown {
	return JSON.parse(new TextDecoder().decode(base64url.decode(segment)));
}

function jws(label: string, token: unknown): Payload[] {
	if (typeof token !== "string") return [];
	const [header, payload] = token.split(".");
	try {
		return [
			{ label: `${label}: header`, value: decodeSegment(header!) },
			{ label: `${label}: payload`, value: decodeSegment(payload!) },
		];
	} catch {
		return [{ label, value: token }];
	}
}

/** Issuer JWT, the disclosures presented, and the key binding JWT. */
function sdJwt(presentation: unknown): Payload[] {
	if (typeof presentation !== "string") return [];
	try {
		const { issuerJwt, disclosures, kbJwt } = splitSdJwt(presentation);
		return [
			...jws("Issuer-signed JWT (SD-JWT VC)", issuerJwt),
			{ label: "Disclosures presented [salt, claim, value]", value: disclosures.map((d) => Object.values(decodeDisclosure(d))) },
			...jws("Key binding JWT", kbJwt),
		];
	} catch {
		return [{ label: "Presentation", value: presentation }];
	}
}

function requestObject(signedRequest: Data | undefined): Payload[] {
	const token = signedRequest?.data?.request;
	const decoded = jws("Request object (JWS)", token);
	const payload = decoded[1]?.value as Data | undefined;
	const transactionData = Array.isArray(payload?.transaction_data) ? (payload.transaction_data as string[]) : [];
	return [
		...decoded,
		...transactionData.map((t, i) => {
			try {
				return { label: `transaction_data[${i}], decoded`, value: decodeSegment(t) };
			} catch {
				return { label: `transaction_data[${i}]`, value: t };
			}
		}),
	];
}

function jweHeader(token: unknown): Payload[] {
	if (typeof token !== "string") return [];
	try {
		return [
			{ label: "JWE protected header", value: decodeProtectedHeader(token) },
			{ label: "JWE (compact)", value: `${token.slice(0, 120)}… (${token.length} characters)` },
		];
	} catch {
		return [{ label: "Response", value: token }];
	}
}

const STEPS: Record<StepId, Step> = {
	"pr.created": {
		from: "shop",
		to: "browser",
		label: () => "new PaymentRequest, show()",
		explain: "The merchant page asks for a payment with the digital-credential-payment method, passing its credentialQuery (a DCQL query) and the total.",
		merchant: () => ["Its own credentialQuery and total"],
		browser: () => ["The merchant's origin, as the browser sees it"],
		payloads: (d) => [
			{ label: "credentialQuery", value: d.credentialQuery },
			{ label: "details", value: d.details },
		],
	},
	"sheet.opened": {
		from: "browser",
		label: (d) => `Sheet opens: ${d.instruments?.length ?? 0} matching instrument${d.instruments?.length === 1 ? "" : "s"}`,
		explain:
			"The browser matches the query against instrument records the wallets synchronized earlier; it calls no wallet (spec: \"Metadata interface synchronization\"). The sheet opens even when nothing matches (spec: \"No matching instrument behavior\").",
		merchant: () => ["Nothing: not whether any card matched, nor how many"],
		browser: (d) =>
			d.instruments?.length ? (d.instruments as Data[]).map((i) => `${i.displayName} (${i.wallet})`) : ["No matching card"],
		wallet: () => ["Not contacted"],
	},
	methodchange: {
		from: "browser",
		to: "shop",
		label: () => "paymentmethodchange",
		explain:
			"The user chose an instrument, or there is only one and the browser selected it when the sheet opened. The merchant gets the id of the credential query it matched (\"card\" or \"bank\"), a fresh instrumentHandle and coarse metadata (funding type for a card, accountType for a bank account), so it can update the price (spec: \"Instrument selection\").",
		merchant: (d) => [
			`type: ${d.methodDetails?.type}`,
			`instrumentHandle: ${d.methodDetails?.instrumentHandle} (new for every selection)`,
			`metadata: ${JSON.stringify(d.methodDetails?.metadata ?? {})}`,
		],
		browser: (d) => [`Which instrument: ${d.instrument}`, `Which wallet: ${d.wallet}`, `The wallet's instrument id: ${d.instrumentId}`, "Its art and last four digits"],
		payloads: (d) => [{ label: "methodDetails", value: d.methodDetails }],
	},
	update: {
		from: "shop",
		to: "browser",
		label: (d) => `updateWith(${money(d.details?.total?.amount)})`,
		explain: "The merchant confirms or changes the total for the selected instrument; in scenario 5 a card gets a $2.00 Card Discount.",
		payloads: (d) => [{ label: "details", value: d.details }],
	},
	"ua.authenticated": {
		from: "browser",
		label: () => "Verifies the user at Pay",
		explain:
			"Spec option, mechanism not defined (lab control \"Browser verifies at Pay\"): the browser collects the user's fingerprint at the Pay affordance, before it fires paymentauthorize, and will attest this to the wallet. The spec allows it (\"Credential manager requirements\"), but its open issue \"User-agent authentication attestation\" notes that no mechanism exists; the attestation format here is the lab's own.",
		merchant: () => ["Nothing: authentication never reaches the page"],
		browser: () => ["The fingerprint check, which never leaves the phone"],
	},
	"ua.cancelled": {
		from: "browser",
		label: () => "User cancels the fingerprint prompt",
		explain: "The user dismissed the browser's fingerprint prompt. No paymentauthorize event fires; the sheet stays ready.",
		merchant: () => ["Nothing"],
	},
	returned: {
		from: "browser",
		label: (d) => `Back to READY: ${d.message}`,
		explain:
			"The sheet shows a message and re-enables Pay; show() stays pending (spec: \"return to ready with a message\"). This follows a decline(), a rejected or timed-out respondWith() promise, or a cancelled wallet ceremony, including an OpenID4VP access_denied answer.",
		merchant: () => ["Nothing new: show() stays pending, and the page cannot tell which of these happened unless it caused it"],
		browser: (d) => [`Shown to the user: ${d.message}`],
	},
	authorize: {
		from: "browser",
		to: "shop",
		label: (d) => `paymentauthorize (${money(d.total)})`,
		explain: "The user tapped Pay. The merchant now builds and signs the final request for this total (spec: \"Handling authorization\").",
		merchant: (d) => [`The total the user saw: ${money(d.total)}`],
		payloads: (d) => [{ label: "total", value: d.total }],
	},
	sign: {
		from: "shop",
		to: "server",
		label: () => "POST sign-presentation-request",
		explain: "The page asks its server to sign a request for the order. The server builds it from its own order state, so the page cannot get arbitrary requests signed.",
		payloads: (d) => [{ label: "Request body", value: d }],
	},
	signed: {
		from: "server",
		to: "shop",
		label: (d) => (d.ok ? "Signed request (JWS)" : `Error ${d.status}`),
		explain:
			"An OpenID4VP request object signed with the merchant's key, with its certificate in x5c. It carries a fresh nonce, expected_origins, the DCQL query, the payment as transaction_data (FIDO DPC Transaction Context: amount, payee and a new transaction_id), and a one-time public key to encrypt the response to.",
		merchant: () => ["Everything in it: the merchant wrote it"],
		payloads: (d) => (d.ok ? requestObject(d.answer?.data ? d.answer : undefined) : [{ label: "Answer", value: d.answer }]),
	},
	respond: {
		from: "shop",
		to: "browser",
		label: (d) => (d.rejected ? "respondWith() promise rejected" : "respondWith(signed request)"),
		explain: "The page hands the signed request to the browser, with the instrumentHandle of the selection it priced.",
		payloads: (d) => [{ label: "instrumentHandle", value: d.instrumentHandle }, ...requestObject(d.signedRequest)],
	},
	declined: {
		from: "shop",
		to: "browser",
		label: () => "decline()",
		explain: "The merchant declines the payment; the sheet returns to READY with the merchant's reason.",
		payloads: (d) => [{ label: "reason", value: d.reason }],
	},
	validated: {
		from: "browser",
		label: (d) => (d.ok ? "Checks the signed request" : `Request fails checks: ${d.error?.name}`),
		explain:
			"The browser reads the request payload without verifying the signature (the wallet does that). It checks the protocol, that the instrumentHandle matches the selection, that the signed amount equals the total shown, and that dcql_query equals the page's credentialQuery (spec: \"Signed request validation\").",
		browser: (d) => (d.ok ? ["Protocol supported", "instrumentHandle matches the selected card", "Amount equals the total shown", "dcql_query equals credentialQuery"] : [`${d.error?.name}: ${d.error?.message}`]),
	},
	invoke: {
		from: "browser",
		to: "wallet",
		label: (d) => `Request to ${d.wallet}`,
		explain:
			"The browser calls only the wallet that holds the chosen card, passing the merchant's request unchanged, the origin of the page that made it, and the total it showed.",
		merchant: () => ["Not which wallet was asked"],
		wallet: (d) => [
			`Origin, as the browser saw it: ${d.origin}`,
			`Total shown in the sheet: ${money(d.total)}`,
			`Which of its instruments: ${d.instrumentId}`,
			...(d.uaAttestation ? ["The browser's attestation that it verified the user"] : []),
		],
		payloads: (d) => jws("Browser's authentication attestation", d.uaAttestation),
	},
	"wallet.attestation": {
		from: "wallet",
		label: (d) => (d.ok ? "Accepts the browser's attestation" : "Rejects the attestation, verifies itself"),
		// Spec option, mechanism not defined.
		explain:
			"Spec option, mechanism not defined. The wallet may skip its own authentication only if the attestation comes from a browser it trusts and is bound to the current request; otherwise it must authenticate the user itself (spec: \"Credential manager requirements\"). Here it checks the browser's signature, the request hash, origin, card, amount and age.",
		wallet: (d) => (d.ok ? ["Signed by the browser it trusts", "Bound to this request, origin, card and amount", "Recent"] : [String(d.reason)]),
		payloads: (d) => jws("Attestation", d.attestation),
	},
	"wallet.verified": {
		from: "wallet",
		label: () => "Verifies the request",
		explain:
			"The wallet checks the signature against a merchant it trusts, that client_id matches the certificate, that the browser-reported origin is in expected_origins, freshness, and that the signed amount equals the total the browser showed (spec: \"Credential manager requirements\").",
		wallet: (d) => [`Merchant: ${d.merchantHost} (${d.clientId})`, `Amount: ${money(d.amount)}`, `Claims asked for: ${(d.claims ?? []).join(", ")}`],
	},
	"wallet.rejected": {
		from: "wallet",
		label: () => "Rejects the request",
		explain: "The request failed the wallet's checks; the wallet shows why and answers with an error.",
		wallet: (d) => [String(d.reason)],
	},
	"wallet.approved": {
		from: "wallet",
		label: (d) => (d.authenticatedBy === "browser" ? "User approves (verified by the browser)" : "User approves, fingerprint"),
		explain:
			"The wallet showed the merchant, the amount and the card, and the user confirmed. Its ceremony remains the authoritative consent moment for what is released, whoever authenticated the user.",
		wallet: (d) => [`Instrument: ${d.instrument}`, d.authenticatedBy === "browser" ? `User verified by: ${d.browserName}, at Pay` : "User verified by: the wallet's fingerprint prompt"],
	},
	"wallet.presented": {
		from: "wallet",
		label: () => "Builds the presentation",
		explain:
			"An SD-JWT VC disclosing only the requested claims, plus a key binding JWT signed with the device key over the nonce, the origin (aud), the presented SD-JWT (sd_hash) and the amount (transaction_data_hashes).",
		wallet: (d) => [`Claims kept back: ${(d.keptBack ?? []).join(", ") || "none"}`, "The device's private key (non-extractable)", "The full credential"],
		payloads: (d) => sdJwt(d.presentation),
	},
	"wallet.response": {
		from: "wallet",
		to: "browser",
		label: (d) => (d.error ? `Error response: ${d.error}` : "Encrypted response (JWE)"),
		explain:
			"The presentation is encrypted to the merchant's one-time key (ECDH-ES, A128GCM). An OpenID4VP wallet reports an error, such as access_denied when the user declines, as a successful response with an error code instead.",
		browser: (d) => (d.error ? [`The error code ${d.error}, which it never passes to the merchant`] : ["Only ciphertext: the browser cannot read the card claims"]),
		payloads: (d) => (d.error ? [{ label: "Response", value: d }] : jweHeader(d.response)),
	},
	"wallet.cancelled": {
		from: "wallet",
		to: "browser",
		label: () => "User cancelled in the wallet",
		explain: "The user cancelled the wallet's approval.",
	},
	accept: {
		from: "browser",
		to: "shop",
		label: () => "show() resolves: PaymentResponse",
		explain: "The browser passes the wallet's answer to the page unchanged.",
		merchant: () => ["details: { protocol, data: { response } }", "The response is still encrypted: only the server's key opens it"],
		payloads: (d) => [{ label: "details.protocol", value: d.details?.protocol }, ...jweHeader(d.details?.data?.response)],
	},
	rejected: {
		from: "browser",
		to: "shop",
		label: (d) => `show() rejects: ${d.error?.name}`,
		explain:
			"The sheet closes and show() rejects. A user with no matching card who cancels gets the same AbortError as a user who cancels (spec: \"No matching instrument behavior\"). A single instrument is selected by the browser itself, so that merchant has already had its paymentmethodchange.",
		merchant: (d) => [`${d.error?.name}: ${d.error?.message}`],
	},
	complete: {
		from: "shop",
		to: "server",
		label: () => "POST complete",
		explain: "The page sends the encrypted response to its server.",
		payloads: (d) => [{ label: "Request body (response omitted)", value: d }],
	},
	"server.verified": {
		from: "server",
		label: () => "Decrypts and verifies",
		explain:
			"The server decrypts with the attempt's private key, then checks the issuer signature, the disclosures, the key binding signature, nonce, aud, freshness, sd_hash and the amount hash.",
		merchant: (d) => [
			...Object.entries((d.disclosed ?? {}) as Data).map(([k, v]) => `${k}: ${String(v)}`),
			`Checks: ${Object.entries((d.checks ?? {}) as Data).filter(([, ok]) => ok).length} of ${Object.keys(d.checks ?? {}).length} pass`,
		],
		payloads: (d) => [...sdJwt(d.presentation), { label: "Checks", value: d.checks }],
	},
	"server.result": {
		from: "server",
		to: "shop",
		label: (d) => (d.ok ? "Paid" : `Error: ${d.answer?.error ?? d.status}`),
		explain: "The server's answer to the page.",
		payloads: (d) => [{ label: "Answer", value: d.answer }],
	},
	completed: {
		from: "shop",
		to: "browser",
		label: (d) => `complete("${d.result}")`,
		explain: "The page tells the browser how the payment ended; the sheet closes.",
	},
};

/** The lanes an origin may report for: the shop page also relays its own server. */
function lanesFor(origin: string): { lanes: Lane[]; wallet?: WalletSite } | null {
	let site;
	try {
		site = siteForHost(new URL(origin).hostname);
	} catch {
		return null;
	}
	if (!site || originFor(site, location.origin) !== origin) return null;
	if (site === "shop") return { lanes: ["shop", "server"] };
	if (site === "browser") return { lanes: ["browser"] };
	if (site === "yellow-wallet" || site === "orange-wallet") return { lanes: ["wallet"], wallet: site };
	return null;
}

interface Entry {
	step: Step;
	id: StepId;
	data: Data;
	wallet?: WalletSite;
	at: number;
}

export interface Inspector {
	clear(): void;
}

export function startInspector(root: HTMLElement): Inspector {
	root.innerHTML = `
		<header>
			<div><h2>Inspector</h2><p class="note">Lab tooling, not part of the merchant</p></div>
			<button type="button" class="clear">Clear</button>
		</header>
		<div class="lanes">${LANES.map((l) => `<span data-lane="${l}">${LANE_NAMES[l]}</span>`).join("")}</div>
		<ol class="diagram" aria-label="Sequence of steps"></ol>
		<section class="details" aria-live="polite"></section>`;
	const diagram = root.querySelector<HTMLOListElement>(".diagram")!;
	const details = root.querySelector<HTMLElement>(".details")!;
	const walletLane = root.querySelector<HTMLElement>('[data-lane="wallet"]')!;
	let entries: Entry[] = [];
	let selected = -1;
	let following = true;

	function clear(): void {
		entries = [];
		selected = -1;
		following = true;
		walletLane.textContent = LANE_NAMES.wallet;
		walletLane.style.removeProperty("--wallet");
		render();
	}

	function select(index: number): void {
		selected = index;
		following = index === entries.length - 1;
		render();
	}

	function row(entry: Entry, index: number): HTMLLIElement {
		const li = document.createElement("li");
		li.className = `row${index === selected ? " selected" : ""}`;
		li.dataset.step = entry.id;
		li.dataset.from = entry.step.from;
		if (entry.step.to) li.dataset.to = entry.step.to;
		li.tabIndex = 0;
		li.setAttribute("role", "button");
		li.setAttribute("aria-pressed", String(index === selected));
		if (entry.wallet) li.style.setProperty("--wallet", WALLETS[entry.wallet].color);
		const from = LANES.indexOf(entry.step.from);
		const label = entry.step.label(entry.data);
		const mark = document.createElement("div");
		const text = document.createElement("span");
		text.className = "label";
		text.textContent = label;
		if (entry.step.to) {
			const to = LANES.indexOf(entry.step.to);
			const left = Math.min(from, to);
			mark.className = `arrow ${to > from ? "right" : "left"}`;
			mark.style.left = `${(left + 0.5) * 25}%`;
			mark.style.width = `${Math.abs(to - from) * 25}%`;
			text.style.left = `${(left + 0.5) * 25}%`;
			text.style.width = `${Math.abs(to - from) * 25}%`;
		} else {
			mark.className = `self lane-${entry.step.from}`;
			mark.style.left = `${(from + 0.5) * 25}%`;
			text.classList.add("self-label", `lane-${entry.step.from}`);
			text.style.left = `${(from + 0.5) * 25}%`;
		}
		li.title = label;
		li.append(mark, text);
		li.addEventListener("click", () => select(index));
		li.addEventListener("keydown", (e) => {
			if (e.key === "Enter" || e.key === " ") {
				e.preventDefault();
				select(index);
			}
		});
		return li;
	}

	function list(title: string, items: string[] | undefined, kind: string): string {
		if (!items?.length) return "";
		return `<div class="seen ${kind}"><h4>${title}</h4><ul>${items.map((i) => `<li>${escapeHtml(i)}</li>`).join("")}</ul></div>`;
	}

	function renderDetails(): void {
		const entry = entries[selected];
		if (!entry) {
			details.innerHTML = `<p class="empty">Start a checkout on the phone. Each step appears here as it happens; select one to see what each party learns.</p>`;
			return;
		}
		const { step, data } = entry;
		const route = step.to ? `${LANE_NAMES[step.from]} → ${LANE_NAMES[step.to]}` : LANE_NAMES[step.from];
		const payloads = step.payloads?.(data) ?? [];
		details.innerHTML = `
			<h3>${escapeHtml(step.label(data))}</h3>
			<p class="route">${route}${entry.wallet ? ` (${WALLETS[entry.wallet].name})` : ""}</p>
			<p>${escapeHtml(step.explain)}</p>
			<div class="visibility">
				${list("Merchant learns", step.merchant?.(data), "merchant")}
				${list("Stays in the browser", step.browser?.(data), "browser")}
				${list("Stays in the wallet", step.wallet?.(data), "wallet")}
			</div>
			${payloads.map((p) => `<details open><summary>${escapeHtml(p.label)}</summary><pre></pre></details>`).join("")}`;
		details.querySelectorAll("pre").forEach((pre, i) => {
			const value = payloads[i]!.value;
			pre.textContent = typeof value === "string" ? value : JSON.stringify(value, null, 2);
		});
	}

	function render(): void {
		if (following) selected = entries.length - 1;
		diagram.replaceChildren(...entries.map(row));
		renderDetails();
		if (following) diagram.lastElementChild?.scrollIntoView({ block: "nearest" });
	}

	window.addEventListener("message", (event: MessageEvent<TraceMessage>) => {
		if (event.data?.type !== "dcpm:trace") return;
		const step = STEPS[event.data.step];
		const sender = lanesFor(event.origin);
		// A step is filed only under a lane its sender owns.
		if (!step || !sender || !sender.lanes.includes(step.from)) return;
		// Each checkout starts a fresh trace.
		if (event.data.step === "pr.created") clear();
		if (sender.wallet) {
			walletLane.textContent = WALLETS[sender.wallet].name;
			walletLane.style.setProperty("--wallet", WALLETS[sender.wallet].color);
		}
		const data = (typeof event.data.data === "object" && event.data.data !== null ? event.data.data : {}) as Data;
		entries.push({ step, id: event.data.step, data, wallet: sender.wallet, at: Date.now() });
		render();
	});

	root.querySelector(".clear")!.addEventListener("click", clear);
	render();
	return { clear };
}

function escapeHtml(text: string): string {
	return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
