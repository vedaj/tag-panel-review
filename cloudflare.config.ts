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
			// A page makes many D1 queries one after another. Run next to the
			// database rather than next to the visitor, so each one takes a few ms
			// instead of ~100 ms. D1 chose the locations: production in Osaka,
			// staging in Hong Kong. If a database moves, update these.
			placement: { region: production ? "aws:ap-northeast-3" : "aws:ap-east-1" },
			observability: { enabled: true },
			assets: {
				htmlHandling: "none",
				notFoundHandling: "none",
				runWorkerFirst: ["/*", "!/_next/static/*", "!/*/_next/static/*"],
			},
			env: {
				ASSETS: bindings.assets(),
				DB: bindings.d1({
					name,
					id: production
						? "cafcd3d8-d9fb-431d-9e37-78e7d8278cad"
						: "811f6a87-4d0c-470d-a70d-2f92721d7dcb",
				}),
				BETTER_AUTH_SECRET: bindings.secret(),
				APP_URL: bindings.text(
					production ? "https://reviewarc.csamrita.org" : "https://dev-reviewarc.csamrita.org",
				),
			},
		}),
	};
});
