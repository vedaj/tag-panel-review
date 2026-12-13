"use server";

import { randomUUID } from "node:crypto";
import { createServerSupabaseClient } from "@/lib/supabase-server";
import { createAdminSupabaseClient } from "@/lib/supabase-admin";
import { getAccess } from "@/lib/access";
import type { FacultyRow } from "@/lib/excel";

export interface FacultyImportResult {
	created: number;
	errors: string[];
}

/**
 * Creates accounts for the rows of a faculty sheet, in the caller's TAG.
 * Runs on the server so that it works with public sign-up turned off.
 * Errors are returned, not thrown: production hides thrown messages.
 */
export async function importFaculty(rows: FacultyRow[]): Promise<FacultyImportResult> {
	const supabase = await createServerSupabaseClient();
	const access = await getAccess(supabase);
	if (!access?.isInstitutionAdmin) {
		return { created: 0, errors: ["Only institution admins can add faculty"] };
	}

	const admin = createAdminSupabaseClient();
	const errors: string[] = [];
	let created = 0;

	for (const row of rows) {
		const email = String(row.email ?? "")
			.trim()
			.toLowerCase();
		if (!email) continue;
		const name = String(row.name ?? "").trim() || email.split("@")[0];
		const fail = (message: string) => errors.push(`Faculty "${email}": ${message}`);

		const { data: existing, error: findErr } = await admin
			.from("profiles")
			.select("id, tag_id")
			.eq("email", email)
			.maybeSingle();
		if (findErr) {
			fail(findErr.message);
			continue;
		}

		let userId: string;
		if (existing) {
			userId = existing.id;
			// Never move someone between TAGs from a spreadsheet
			if (existing.tag_id && existing.tag_id !== access.tagId) {
				fail("already in another TAG, so left unchanged");
				continue;
			}
			if (!existing.tag_id && access.tagId) {
				const { error } = await admin
					.from("profiles")
					.update({ tag_id: access.tagId })
					.eq("id", userId);
				if (error) {
					fail(error.message);
					continue;
				}
			}
		} else {
			const { data, error } = await admin.auth.admin.createUser({
				email,
				// Nobody is told this password; an admin sets one from the Users screen
				password: `${randomUUID()}Aa1!`,
				email_confirm: true,
				user_metadata: { name },
			});
			if (error) {
				fail(error.message);
				continue;
			}
			userId = data.user.id;
			const { error: profileErr } = await admin
				.from("profiles")
				.upsert({ id: userId, name, email, tag_id: access.tagId });
			if (profileErr) {
				fail(profileErr.message);
				continue;
			}
			created++;
		}

		// role = admin makes them TAG admin of this TAG in the active program
		if (
			String(row.role ?? "")
				.trim()
				.toLowerCase() === "admin"
		) {
			// The caller's session, so the database checks they may grant it
			const { error } = await supabase.rpc("grant_role", {
				target: userId,
				r: "tag_admin",
				p: access.program,
			});
			if (error) fail(`not made TAG admin: ${error.message}`);
		}
	}

	return { created, errors };
}
