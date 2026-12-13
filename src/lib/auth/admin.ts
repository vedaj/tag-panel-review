/** Account management for server code, replacing Supabase's auth.admin. */
import { env } from "cloudflare:workers";
import { hashPassword } from "./password";

const fail = (message: string) => ({ data: { user: null }, error: new Error(message) });

export const authAdmin = {
	async createUser(input: {
		email: string;
		password: string;
		email_confirm?: boolean;
		user_metadata?: { name?: string };
	}) {
		const email = input.email.trim().toLowerCase();
		if (!email) return fail("Email is required");
		if (input.password.length < 8) return fail("Password must be at least 8 characters");
		const exists = await env.DB.prepare('SELECT 1 FROM "user" WHERE email = ?').bind(email).first();
		if (exists) return fail("A user with this email address has already been registered");

		const id = crypto.randomUUID();
		const name = input.user_metadata?.name?.trim() || email.split("@")[0];
		const at = new Date().toISOString();
		await env.DB.batch([
			env.DB.prepare(
				'INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, ?, ?)',
			).bind(id, name, email, at, at),
			env.DB.prepare(
				"INSERT INTO \"account\" (id, userId, accountId, providerId, password, createdAt, updatedAt) VALUES (?, ?, ?, 'credential', ?, ?, ?)",
			).bind(crypto.randomUUID(), id, id, await hashPassword(input.password), at, at),
			env.DB.prepare("INSERT INTO profiles (id, name, email) VALUES (?, ?, ?)").bind(
				id,
				name,
				email,
			),
		]);
		return { data: { user: { id } }, error: null };
	},

	/** Sets a new password and signs the user out everywhere. */
	async updateUserById(id: string, { password }: { password: string }) {
		if (password.length < 8) return fail("Password must be at least 8 characters");
		const account = await env.DB.prepare(
			"SELECT 1 FROM \"account\" WHERE userId = ? AND providerId = 'credential'",
		)
			.bind(id)
			.first();
		if (!account) return fail("User not found");
		await env.DB.batch([
			env.DB.prepare(
				"UPDATE \"account\" SET password = ?, updatedAt = ? WHERE userId = ? AND providerId = 'credential'",
			).bind(await hashPassword(password), new Date().toISOString(), id),
			env.DB.prepare('DELETE FROM "session" WHERE userId = ?').bind(id),
		]);
		return { data: { user: { id } }, error: null };
	},

	/** Cascades to sessions, the profile, grades and feedback. */
	async deleteUser(id: string) {
		await env.DB.prepare('DELETE FROM "user" WHERE id = ?').bind(id).run();
		return { data: {}, error: null };
	},

	async listUsers(_options?: { perPage?: number }) {
		const { results } = await env.DB.prepare(
			'SELECT id, name, email, createdAt, lastSignInAt FROM "user"',
		).all<{
			id: string;
			name: string;
			email: string;
			createdAt: string;
			lastSignInAt: string | null;
		}>();
		return {
			data: {
				users: results.map((u) => ({
					id: u.id,
					email: u.email,
					created_at: u.createdAt,
					last_sign_in_at: u.lastSignInAt,
					user_metadata: { name: u.name },
				})),
			},
			error: null,
		};
	},
};
