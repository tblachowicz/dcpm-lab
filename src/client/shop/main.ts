// The merchant page. The checkout code follows the spec's own examples, so it
// reads as a reference integration of the digital-credential-payment method.
import { installPolyfill } from "../browser/polyfill.ts";
import { CARD_DISCOUNT, CART, CHECKOUT_BUTTONS, cartFor, credentialQueryFor, type Amount, type CheckoutButton } from "../../shared/checkout.ts";
import { originFor } from "../../shared/sites.ts";
import { labCheckout, labFault, tracedPost, withoutLab } from "./lab-trace.ts";
import "./shop.css";

// Lab plumbing, not merchant code: the shop runs in the emulated phone's browser tab.
if (window.parent === window) location.replace(`${originFor("lab", location.origin)}/`);

// Stands in for browser support of DCPM; see src/client/browser/polyfill.ts.
installPolyfill();

// Lab control "Merchant declines": the shop's fraud check fires on every checkout.
const fraudDetected = labFault() === "decline";

const log = document.getElementById("log")!;
const result = document.getElementById("result")!;
const buttons = document.getElementById("buttons")!;
// Which checkout buttons the shop shows is set by the lab's scenario.
const checkout = CHECKOUT_BUTTONS[labCheckout()];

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
	// A plain JSON POST; the lab's wrapper also reports it to the inspector.
	return tracedPost(path, body);
}

async function buy({ offer, pricing }: CheckoutButton): Promise<void> {
	result.textContent = "";
	result.className = "";
	setBusy(true);

	// Create the order alongside show(), which must run inside the click.
	const orderPromise = postJson("/api/orders", { offer, pricing }).then((r) => r.json() as Promise<{ orderId: string }>);

	// One Credential Query per kind of instrument this button accepts.
	const credentialQuery = credentialQueryFor(offer);
	const request = new PaymentRequest(
		[{ supportedMethods: "digital-credential-payment", data: { credentialQuery } }],
		{ total: CART.total, displayItems: CART.items },
	);
	note("new PaymentRequest", { supportedMethods: "digital-credential-payment", credentialQuery });

	let currentInstrumentHandle: string | null = null;

	request.onpaymentmethodchange = (event: PaymentMethodChangeEvent) => {
		const details = event.methodDetails as { type: string; instrumentHandle: string; metadata?: unknown };
		note("paymentmethodchange", details);
		// Capture the handle: it binds the authorization to this selection.
		currentInstrumentHandle = details.instrumentHandle;
		// methodDetails.type is the id of the merchant's own Credential Query
		// that the instrument matched. With card-discount pricing, cards are cheaper.
		const cart = cartFor(details.type, pricing);
		event.updateWith({ total: cart.total, displayItems: cart.items });
	};

	(request as unknown as { onpaymentauthorize: (event: PaymentAuthorizeEventLike) => void }).onpaymentauthorize = (event) => {
		note("paymentauthorize", { total: event.total });
		if (fraudDetected) {
			// decline() must be called synchronously during dispatch.
			// Use it when the merchant already knows it cannot proceed.
			event.decline("Unable to process payment. Please try again.");
			note("decline()", { reason: "Unable to process payment. Please try again." });
			return;
		}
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
		const outcome = withoutLab(await completion.json()) as { amount?: Amount };
		note("server: /api/complete", outcome);
		await response.complete(completion.ok ? "success" : "fail");
		showResult(completion.ok, completion.ok && outcome.amount ? `Paid ${format(outcome.amount)}. Thank you!` : "Payment could not be completed.");
	} catch (error) {
		const e = error as Error;
		note(`show() rejected: ${e.name}`, { message: e.message });
		showResult(false, e.name === "AbortError" ? "Checkout cancelled." : `Payment failed (${e.name}).`);
	} finally {
		setBusy(false);
	}
}

function setBusy(busy: boolean): void {
	for (const button of buttons.querySelectorAll("button")) button.disabled = busy;
}

for (const [index, option] of checkout.entries()) {
	const button = document.createElement("button");
	button.className = index === 0 ? "buy" : "buy secondary";
	button.textContent = option.label;
	button.dataset.offer = option.offer;
	button.addEventListener("click", () => void buy(option));
	buttons.append(button);
}
// The merchant's pricing: with card-discount, paying by card saves $2.00.
if (checkout.some((b) => b.pricing === "card-discount")) {
	const saving = { ...CARD_DISCOUNT.amount, value: CARD_DISCOUNT.amount.value.replace("-", "") };
	document.getElementById("offer-note")!.textContent = `Pay by card and save ${format(saving)}.`;
}

interface PaymentAuthorizeEventLike extends Event {
	readonly total: { currency: string; value: string };
	respondWith(signedRequest: Promise<unknown>, options: { instrumentHandle: string }): void;
	decline(reason?: string): void;
}

function format({ currency, value }: Amount): string {
	return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(Number(value));
}

function showResult(ok: boolean, text: string): void {
	result.textContent = text;
	result.className = ok ? "ok" : "fail";
}

document.getElementById("price")!.textContent = format(CART.total.amount);
document.getElementById("clear")!.addEventListener("click", () => log.replaceChildren());
