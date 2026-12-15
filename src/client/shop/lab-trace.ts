// Lab plumbing, not merchant code: reports the shop page's calls to its server,
// and the server's answers, to the lab inspector. The server adds a `lab` field
// to some answers for the inspector; it is the merchant's own data.
import { trace } from "../trace.ts";

/** fetch() for the shop's JSON API, reporting each call and answer. */
export async function tracedPost(path: string, body: unknown): Promise<Response> {
	if (path === "/api/sign-presentation-request") trace("sign", body);
	if (path === "/api/complete") trace("complete", { orderId: (body as { orderId?: string }).orderId });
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
