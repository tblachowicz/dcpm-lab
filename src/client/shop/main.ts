// The merchant page. The checkout code follows the spec's own examples, so it
// reads as a reference integration of the digital-credential-payment method.
import { installPolyfill } from "../browser/polyfill.ts";
import { CART, CREDENTIAL_QUERY } from "../../shared/checkout.ts";
import { originFor } from "../../shared/sites.ts";
import { labFault, tracedPost, withoutLab } from "./lab-trace.ts";
import "./shop.css";

// Lab plumbing, not merchant code: the shop runs in the emulated phone's browser tab.
if (window.parent === window) location.replace(`${originFor("lab", location.origin)}/`);

// Stands in for browser support of DCPM; see src/client/browser/polyfill.ts.
installPolyfill();

// Lab control "Merchant declines": the shop's fraud check fires on every checkout.
const fraudDetected = labFault() === "decline";

const log = document.getElementById("log")!;
const result = document.getElementById("result")!;
const buy = document.getElementById("buy") as HTMLButtonElement;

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

buy.addEventListener("click", async () => {
	result.textContent = "";
	result.className = "";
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
		const outcome = withoutLab(await completion.json());
		note("server: /api/complete", outcome);
		await response.complete(completion.ok ? "success" : "fail");
		showResult(completion.ok, completion.ok ? `Paid ${formatTotal()}. Thank you!` : "Payment could not be completed.");
	} catch (error) {
		const e = error as Error;
		note(`show() rejected: ${e.name}`, { message: e.message });
		showResult(false, e.name === "AbortError" ? "Checkout cancelled." : `Payment failed (${e.name}).`);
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

document.getElementById("price")!.textContent = formatTotal();
document.getElementById("clear")!.addEventListener("click", () => log.replaceChildren());
