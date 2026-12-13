import { bindings, defineConfig, defineWorker } from "cf/config";

// Only `--mode live` is the live site. Vite builds default to "production", so
// that name must not mean it.
export default defineConfig(({ mode }) => {
	const production = mode === "live";
	const name = production ? "tag-panel-review" : "tag-panel-review-staging";

	return {
		worker: defineWorker({
			name,
			entrypoint: "vinext/server/fetch-handler",
			compatibilityDate: "2026-12-13",
			compatibilityFlags: ["nodejs_compat"],
			assets: {
				htmlHandling: "none",
				notFoundHandling: "none",
				runWorkerFirst: ["/*", "!/_next/static/*", "!/*/_next/static/*"],
			},
			env: {
				ASSETS: bindings.assets(),
				// Production's ID is added when its database is created
				DB: bindings.d1(
					production ? { name } : { name, id: "811f6a87-4d0c-470d-a70d-2f92721d7dcb" },
				),
				BETTER_AUTH_SECRET: bindings.secret(),
				APP_URL: bindings.text(
					production ? "https://reviewarc.csamrita.org" : "https://dev-reviewarc.csamrita.org",
				),
			},
		}),
	};
});
