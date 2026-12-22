// Hands every request to the lab's Worker with its URL unchanged, so the lab
// picks the site by this hostname and each site keeps an origin of its own.
export default {
	fetch(request, env): Promise<Response> {
		return env.LAB.fetch(request);
	},
} satisfies ExportedHandler<{ LAB: Fetcher }>;
