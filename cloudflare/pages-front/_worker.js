// The custom domain's DNS is at GoDaddy, and only a Pages project can be
// reached by a CNAME from there. This passes every request on to the app Worker
// through the APP service binding.
export default {
	fetch: (request, env) => env.APP.fetch(request),
};
