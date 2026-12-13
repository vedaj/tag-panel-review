import { env } from "cloudflare:workers";
import { betterAuth } from "better-auth";
import { nextCookies } from "better-auth/next-js";
import { headers } from "next/headers";
import { hashPassword, verifyPassword } from "./password";

const MONTH_SECONDS = 60 * 60 * 24 * 30;
const LOCAL = /^http:\/\/localhost(:\d+)?$/;

function createAuth() {
	return betterAuth({
		database: env.DB,
		secret: env.BETTER_AUTH_SECRET,
		baseURL: process.env.NODE_ENV === "development" ? undefined : env.APP_URL,
		trustedOrigins: (request) => {
			const origin = request?.headers.get("origin");
			return process.env.NODE_ENV === "development" && origin && LOCAL.test(origin)
				? [origin]
				: [env.APP_URL];
		},
		// Accounts are only created by admins (see auth/admin.ts)
		emailAndPassword: {
			enabled: true,
			disableSignUp: true,
			password: { hash: hashPassword, verify: verifyPassword },
		},
		session: { expiresIn: MONTH_SECONDS, updateAge: 60 * 60 * 24 },
		rateLimit: { enabled: true, storage: "database" },
		advanced: { ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] } },
		databaseHooks: {
			session: {
				create: {
					after: async (session) => {
						await env.DB.prepare('UPDATE "user" SET lastSignInAt = ? WHERE id = ?')
							.bind(new Date().toISOString(), session.userId)
							.run();
					},
				},
			},
		},
		plugins: [nextCookies()],
	});
}

let instance: ReturnType<typeof createAuth> | undefined;
export const getAuth = () => (instance ??= createAuth());

/** The signed-in user, or null. */
export async function getSessionUser() {
	const session = await getAuth().api.getSession({ headers: await headers() });
	return session ? { id: session.user.id, email: session.user.email } : null;
}
