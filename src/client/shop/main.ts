// The merchant page. The checkout code follows the spec's own examples, so it
// reads as a reference integration of the digital-credential-payment method.
import { installPolyfill } from "../browser/polyfill.ts";
import { CART, CREDENTIAL_QUERY } from "../../shared/checkout.ts";
import { originFor } from "../../shared/sites.ts";
import "./shop.css";

// Lab plumbing, not merchant code: the shop runs in the emulated phone's browser tab.
if (window.parent === window) location.replace(`${originFor("lab", location.origin)}/`);

// Stands in for browser support of DCPM; see src/client/browser/polyfill.ts.
installPolyfill();

const log = document.getElementById("log")!;
const result = document.getElementById("result")!;
const buy = document.getElementById("buy") as HTMLButtonElement;
const fallback = document.getElementById("fallback")!;
const cardForm = document.getElementById("card-form") as HTMLFormElement;

/** The merchant console: only what the merchant page itself can observe. */
function note(title: string, detail?: unknown): void {
	const item = document.createElement("li");
	const time = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
	item.innerHTML = `<span class="time">${time}</span> <strong></strong>`;
	item.querySelector("strong")!.textContent = title;
	if (detail !== undefined) {
		const pre = document.createElement("pre");
		pre.textContent = JSON.stringify(detail, null, 2);
		item.append(pre);
	}
	log.prepend(item);
}

async function postJson(path: string, body: unknown): Promise<Response> {
	return fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}

buy.addEventListener("click", async () => {
	result.textContent = "";
	result.className = "";
	fallback.hidden = true;
	buy.disabled = true;

	// Create the order alongside show(), which must run inside the click.
	const orderPromise = postJson("/api/orders", {}).then((r) => r.json() as Promise<{ orderId: string }>);

	const request = new PaymentRequest(
		[{ supportedMethods: "digital-credential-payment", data: { credentialQuery: CREDENTIAL_QUERY } }],
		{ total: CART.total, displayItems: CART.items },
	);
	note("new PaymentRequest", { supportedMethods: "digital-credential-payment", credentialQuery: CREDENTIAL_QUERY });

	let currentInstrumentHandle: string | null = null;

	request.onpaymentmethodchange = (event: PaymentMethodChangeEvent) => {
		const details = event.methodDetails as { type: string; instrumentHandle: string; metadata?: unknown };
		note("paymentmethodchange", details);
		// Capture the handle: it binds the authorization to this selection.
		currentInstrumentHandle = details.instrumentHandle;
		// The price is the same for every card.
		event.updateWith({ total: CART.total, displayItems: CART.items });
	};

	(request as unknown as { onpaymentauthorize: (event: PaymentAuthorizeEventLike) => void }).onpaymentauthorize = (event) => {
		note("paymentauthorize", { total: event.total });
		// The server builds and signs the request from its own order state.
		const signedRequestPromise = orderPromise
			.then(({ orderId }) => postJson("/api/sign-presentation-request", { orderId, amount: event.total.value, currency: event.total.currency }))
			.then((r) => {
				if (!r.ok) throw new Error("Signing failed");
				return r.json();
			})
			.then((signed) => {
				note("signed request from server", signed);
				return signed;
			});
		event.respondWith(signedRequestPromise, { instrumentHandle: currentInstrumentHandle! });
	};

	try {
		const response = await request.show();
		note("show() resolved: PaymentResponse", response.toJSON());
		const { orderId } = await orderPromise;
		const completion = await postJson("/api/complete", { orderId, response: { protocol: response.details.protocol, data: response.details.data } });
		const outcome = await completion.json();
		note("server: /api/complete", outcome);
		await response.complete(completion.ok ? "success" : "fail");
		showResult(completion.ok, completion.ok ? `Paid ${formatTotal()}. Thank you!` : "Payment could not be completed.");
	} catch (error) {
		const e = error as Error;
		note(`show() rejected: ${e.name}`, { message: e.message });
		showResult(false, e.name === "AbortError" ? "Checkout cancelled." : `Payment failed (${e.name}).`);
		// The merchant cannot tell a user who declined from one with no matching
		// card (spec: "No matching instrument behavior"), so it offers everyone
		// another way to pay.
		cardForm.hidden = true;
		document.getElementById("pay-another-way")!.hidden = false;
		fallback.hidden = false;
	} finally {
		buy.disabled = false;
	}
});

interface PaymentAuthorizeEventLike extends Event {
	readonly total: { currency: string; value: string };
	respondWith(signedRequest: Promise<unknown>, options: { instrumentHandle: string }): void;
	decline(reason?: string): void;
}

function formatTotal(): string {
	const { currency, value } = CART.total.amount;
	return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(Number(value));
}

function showResult(ok: boolean, text: string): void {
	result.textContent = text;
	result.className = ok ? "ok" : "fail";
}

document.getElementById("pay-another-way")!.addEventListener("click", () => {
	note("Pay another way: card form");
	document.getElementById("pay-another-way")!.hidden = true;
	cardForm.hidden = false;
	cardForm.scrollIntoView({ block: "start", behavior: "smooth" });
	cardForm.querySelector<HTMLButtonElement>('button[type="submit"]')!.focus({ preventScroll: true });
});

// A stub: a real merchant would send the card to its payment provider.
cardForm.addEventListener("submit", (event) => {
	event.preventDefault();
	note("card form submitted (lab stub: nothing sent)");
	fallback.hidden = true;
	showResult(true, `Paid ${formatTotal()} by card (lab stub: nothing was sent).`);
});

document.getElementById("price")!.textContent = formatTotal();
document.querySelector(".form-total")!.textContent = formatTotal();
document.getElementById("clear")!.addEventListener("click", () => log.replaceChildren());
