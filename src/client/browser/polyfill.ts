// A PaymentRequest stand-in for the digital-credential-payment method.
//
// In a real browser this is native code and the payment sheet is browser UI.
// Here the shop runs in the emulated phone's tab, a frame of the browser
// stand-in (browser origin), which draws the sheet beside the tab. The merchant
// page cannot read or cover it; this file only relays events to its parent.
import { PAYMENT_METHOD, type Amount } from "../../shared/checkout.ts";
import type {
	DigitalCredentialMethodDetails,
	OpenSheet,
	PageToSheet,
	SerializedError,
	SheetDetails,
	SheetToPage,
} from "../../shared/protocol.ts";
import { originFor } from "../../shared/sites.ts";
import { trace } from "../trace.ts";
import { checkCredentialQuery } from "./instruments.ts";

interface PaymentMethodData {
	supportedMethods: string;
	data?: { credentialQuery?: unknown };
}

interface PaymentDetailsInit {
	id?: string;
	total: SheetDetails["total"];
	displayItems?: SheetDetails["displayItems"];
}

interface PaymentDetailsUpdate {
	total?: SheetDetails["total"];
	displayItems?: SheetDetails["displayItems"];
	error?: string;
}

const NativePaymentRequest = globalThis.PaymentRequest;

function domError(error: SerializedError): Error {
	return error.name === "TypeError" ? new TypeError(error.message) : new DOMException(error.message, error.name);
}

export class PaymentMethodChangeEvent extends Event {
	readonly methodName: string;
	readonly methodDetails: DigitalCredentialMethodDetails;
	#update: Promise<PaymentDetailsUpdate> | null = null;
	#dispatching = false;

	constructor(methodName: string, methodDetails: DigitalCredentialMethodDetails) {
		super("paymentmethodchange");
		this.methodName = methodName;
		this.methodDetails = methodDetails;
	}

	updateWith(detailsPromise: PaymentDetailsUpdate | Promise<PaymentDetailsUpdate>): void {
		if (!this.#dispatching || this.#update) throw new DOMException("updateWith() must be called once, during dispatch.", "InvalidStateError");
		this.#update = Promise.resolve(detailsPromise);
	}

	/** @internal */
	static dispatch(target: EventTarget, event: PaymentMethodChangeEvent): Promise<PaymentDetailsUpdate> | null {
		event.#dispatching = true;
		target.dispatchEvent(event);
		event.#dispatching = false;
		return event.#update;
	}
}

type AuthorizeOutcome = { kind: "respond"; promise: Promise<unknown>; instrumentHandle: string } | { kind: "decline"; reason: string } | null;

export class PaymentAuthorizeEvent extends Event {
	readonly total: Readonly<Amount>;
	#dispatching = false;
	#outcome: AuthorizeOutcome = null;

	constructor(total: Amount) {
		super("paymentauthorize");
		this.total = Object.freeze({ ...total });
	}

	respondWith(signedRequest: Promise<unknown>, options: { instrumentHandle: string }): void {
		this.#checkCallable();
		this.#outcome = { kind: "respond", promise: Promise.resolve(signedRequest), instrumentHandle: String(options?.instrumentHandle) };
	}

	decline(reason = ""): void {
		this.#checkCallable();
		this.#outcome = { kind: "decline", reason };
	}

	#checkCallable(): void {
		// Stands in for the spec's isTrusted and dispatch-flag checks.
		if (!this.#dispatching) throw new DOMException("Call respondWith() or decline() synchronously during dispatch.", "InvalidStateError");
		if (this.#outcome) throw new DOMException("respondWith() or decline() was already called.", "InvalidStateError");
	}

	/** @internal */
	static dispatch(target: EventTarget, event: PaymentAuthorizeEvent): AuthorizeOutcome {
		event.#dispatching = true;
		target.dispatchEvent(event);
		event.#dispatching = false;
		return event.#outcome;
	}
}

type CompleteFn = (result: "success" | "fail" | "unknown") => Promise<void>;

export class PaymentResponse {
	readonly requestId: string;
	readonly methodName: string;
	readonly details: { protocol: string; data: unknown };
	readonly shippingAddress = null;
	readonly shippingOption = null;
	readonly payerName = null;
	readonly payerEmail = null;
	readonly payerPhone = null;
	#complete: CompleteFn;
	#completed = false;

	constructor(requestId: string, methodName: string, details: PaymentResponse["details"], complete: CompleteFn) {
		this.requestId = requestId;
		this.methodName = methodName;
		this.details = details;
		this.#complete = complete;
	}

	async complete(result: "success" | "fail" | "unknown" = "unknown"): Promise<void> {
		if (this.#completed) throw new DOMException("complete() was already called.", "InvalidStateError");
		this.#completed = true;
		await this.#complete(result);
	}

	async retry(): Promise<void> {
		throw new DOMException("retry() is not implemented in the lab yet.", "NotSupportedError");
	}

	toJSON() {
		return { requestId: this.requestId, methodName: this.methodName, details: this.details };
	}
}

export class DigitalCredentialPaymentRequest extends EventTarget {
	readonly id: string;
	#credentialQuery: unknown;
	#details: SheetDetails;
	#state: "created" | "interactive" | "closed" = "created";
	#port: MessagePort | null = null;
	#settle: { resolve: (r: PaymentResponse) => void; reject: (e: Error) => void } | null = null;
	#closed: (() => void) | null = null;

	onpaymentmethodchange: ((event: PaymentMethodChangeEvent) => void) | null = null;
	onpaymentauthorize: ((event: PaymentAuthorizeEvent) => void) | null = null;

	constructor(methodData: PaymentMethodData[], details: PaymentDetailsInit) {
		super();
		const method = methodData.find((m) => m.supportedMethods === PAYMENT_METHOD);
		if (!method || methodData.length !== 1) {
			throw new TypeError("The lab polyfill handles requests whose only method is digital-credential-payment.");
		}
		const problem = checkCredentialQuery(method.data?.credentialQuery);
		if (problem) throw new TypeError(problem);
		if (!details?.total?.amount) throw new TypeError("details.total is required.");
		this.id = details.id ?? crypto.randomUUID();
		this.#credentialQuery = structuredClone(method.data!.credentialQuery);
		this.#details = { total: details.total, displayItems: details.displayItems ?? [] };
		this.addEventListener("paymentmethodchange", (e) => this.onpaymentmethodchange?.(e as PaymentMethodChangeEvent));
		this.addEventListener("paymentauthorize", (e) => this.onpaymentauthorize?.(e as PaymentAuthorizeEvent));
	}

	/** Spec: depends only on browser support, never on whether the user has a card. */
	async canMakePayment(): Promise<boolean> {
		return true;
	}

	/** The spec is silent on this; answering like canMakePayment() avoids revealing "no card". */
	async hasEnrolledInstrument(): Promise<boolean> {
		return true;
	}

	show(): Promise<PaymentResponse> {
		if (this.#state !== "created") return Promise.reject(new DOMException("show() was already called.", "InvalidStateError"));
		if (!navigator.userActivation?.isActive) {
			return Promise.reject(new DOMException("show() needs a user gesture.", "SecurityError"));
		}
		// Outside the emulated phone there is no browser stand-in to draw the sheet.
		if (window.parent === window) {
			return Promise.reject(new DOMException("Open the shop in the DCPM Lab phone to pay.", "NotSupportedError"));
		}
		this.#state = "interactive";
		trace("pr.created", { credentialQuery: this.#credentialQuery, details: this.#details });
		return new Promise((resolve, reject) => {
			this.#settle = { resolve, reject };
			this.#openSheet();
		});
	}

	async abort(): Promise<void> {
		if (this.#state !== "interactive") throw new DOMException("The request is not showing.", "InvalidStateError");
		this.#send({ type: "abort" });
		this.#fail(new DOMException("The merchant aborted the payment.", "AbortError"));
	}

	#openSheet(): void {
		const channel = new MessageChannel();
		this.#port = channel.port1;
		this.#port.onmessage = (e: MessageEvent<SheetToPage>) => void this.#onMessage(e.data);
		const open: OpenSheet = { type: "dcpm:open-sheet", requestId: this.id, pageTitle: document.title, credentialQuery: this.#credentialQuery, details: this.#details };
		// The target origin keeps the request from reaching anything but the browser stand-in.
		window.parent.postMessage(open, originFor("browser", location.origin), [channel.port2]);
	}

	#send(message: PageToSheet): void {
		this.#port?.postMessage(message);
	}

	async #onMessage(message: SheetToPage): Promise<void> {
		switch (message.type) {
			case "methodchange": {
				const event = new PaymentMethodChangeEvent(message.methodName, message.methodDetails);
				const update = PaymentMethodChangeEvent.dispatch(this, event);
				let details: SheetDetails | null = null;
				if (update) {
					try {
						const u = await update;
						details = { total: u.total ?? this.#details.total, displayItems: u.displayItems ?? this.#details.displayItems, error: u.error };
						this.#details = { total: details.total, displayItems: details.displayItems };
					} catch {
						details = null;
					}
				}
				trace("update", { details });
				this.#send({ type: "update", details });
				break;
			}
			case "authorize": {
				const outcome = PaymentAuthorizeEvent.dispatch(this, new PaymentAuthorizeEvent(message.total));
				if (!outcome) {
					this.#send({ type: "authorize-dispatched", outcome: "none" });
				} else if (outcome.kind === "decline") {
					trace("declined", { reason: outcome.reason });
					this.#send({ type: "authorize-dispatched", outcome: "decline", reason: outcome.reason });
				} else {
					this.#send({ type: "authorize-dispatched", outcome: "respond", instrumentHandle: outcome.instrumentHandle });
					outcome.promise.then(
						(value) => {
							trace("respond", { signedRequest: value, instrumentHandle: outcome.instrumentHandle });
							this.#send({ type: "signed-request", ok: true, value: JSON.parse(JSON.stringify(value)) });
						},
						() => {
							trace("respond", { rejected: true, instrumentHandle: outcome.instrumentHandle });
							this.#send({ type: "signed-request", ok: false });
						},
					);
				}
				break;
			}
			case "accept": {
				const response = new PaymentResponse(this.id, message.methodName, message.details, (result) => {
					trace("completed", { result });
					this.#send({ type: "complete", result });
					return new Promise<void>((resolve) => (this.#closed = resolve));
				});
				this.#state = "closed";
				this.#settle?.resolve(response);
				break;
			}
			case "reject":
				this.#fail(domError(message.error));
				break;
			case "closed":
				this.#teardown();
				this.#closed?.();
				break;
		}
	}

	#fail(error: Error): void {
		this.#state = "closed";
		this.#settle?.reject(error);
		this.#settle = null;
		this.#teardown();
	}

	#teardown(): void {
		this.#port?.close();
		this.#port = null;
	}
}

/**
 * Makes `new PaymentRequest(...)` use the stand-in for digital-credential-payment
 * and the browser's own implementation for anything else.
 */
export function installPolyfill(): void {
	const Polyfilled = function (this: unknown, methodData: PaymentMethodData[], details: PaymentDetailsInit, options?: unknown) {
		if (methodData?.some((m) => m.supportedMethods === PAYMENT_METHOD)) return new DigitalCredentialPaymentRequest(methodData, details);
		return new NativePaymentRequest(methodData as never, details as never, options as never);
	};
	Object.defineProperty(globalThis, "PaymentRequest", { value: Polyfilled, configurable: true, writable: true });
	// Feature detection, as the spec suggests: onpaymentauthorize exists on every PaymentRequest.
	Object.defineProperty(Polyfilled, "prototype", { value: DigitalCredentialPaymentRequest.prototype });
}
