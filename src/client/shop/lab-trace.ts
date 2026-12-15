// Lab plumbing, not merchant code: reports the shop page's calls to its server,
// and the server's answers, to the lab inspector, and applies the shop's lab
// fault. The server adds a `lab` field to some answers for the inspector; it
// is the merchant's own data.
import { checkoutModeFrom, type CheckoutMode } from "../../shared/checkout.ts";
import { faultFrom, SHOP_CHECKOUT_PARAM, SHOP_FAULT_PARAM, type Fault } from "../../shared/lab-controls.ts";
import { trace } from "../trace.ts";

/** The checkout buttons the lab's scenario asks the shop to show, in the shop's URL. */
export function labCheckout(): CheckoutMode {
	return checkoutModeFrom(new URLSearchParams(location.search).get(SHOP_CHECKOUT_PARAM));
}

/** The fault the lab stage set for the shop, in the shop's URL. */
export function labFault(): Fault {
	return faultFrom(new URLSearchParams(location.search).get(SHOP_FAULT_PARAM)) ?? "none";
}

/** fetch() for the shop's JSON API, reporting each call and answer. */
export async function tracedPost(path: string, body: unknown): Promise<Response> {
	if (path === "/api/sign-presentation-request") trace("sign", body);
	if (path === "/api/complete") trace("complete", { orderId: (body as { orderId?: string }).orderId });
	const fault = labFault();
	// Lab control "Signing times out": the server never answers.
	if (path === "/api/sign-presentation-request" && fault === "timeout") return new Promise<Response>(() => {});
	// Lab control "Signed amount differs": the server is told to sign the wrong amount.
	if (path === "/api/sign-presentation-request" && fault === "amount") body = { ...(body as object), lab: { fault } };
	const response = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	if (path === "/api/sign-presentation-request" || path === "/api/complete") {
		const answer = (await response.clone().json().catch(() => ({}))) as Record<string, unknown>;
		if (path === "/api/sign-presentation-request") trace("signed", { ok: response.ok, status: response.status, answer });
		else {
			const { lab, ...rest } = answer as { lab?: { presentation?: string }; checks?: unknown; disclosed?: unknown };
			if (lab?.presentation) trace("server.verified", { presentation: lab.presentation, checks: rest.checks, disclosed: rest.disclosed });
			trace("server.result", { ok: response.ok, status: response.status, answer: rest });
		}
	}
	return response;
}

/** Drops the inspector's field, so the merchant console shows the API as a merchant would. */
export function withoutLab<T>(answer: T): T {
	if (typeof answer !== "object" || answer === null) return answer;
	const { lab: _lab, ...rest } = answer as Record<string, unknown>;
	return rest as T;
}
