// The custom domains' DNS is at GoDaddy, and only a Pages project can be
// reached by a CNAME from there. This passes every request on to the app Worker
// through the APP service binding.

// Old addresses that redirect to the current one
const MOVED = { "ds.csamrita.org": "reviewarc.csamrita.org" };

export default {
	fetch(request, env) {
		const url = new URL(request.url);
		const target = MOVED[url.hostname];
		if (!target) return env.APP.fetch(request);
		url.hostname = target;
		return Response.redirect(url.toString(), 308);
	},
};
