import { compareSync, hashSync } from "bcryptjs";
import { describe, expect, it } from "vitest";
import { emptySchema, insertStatements, transform } from "../scripts/copy-supabase.mjs";

const at = "2026-10-01T10:00:00.123456+00:00";
const grade = (id: string, marks: number, updated_at: string) => ({
	id,
	faculty_id: "u1",
	student_id: "s1",
	criteria_id: "c1",
	sub_criteria_id: null,
	review_id: "r1",
	marks,
	created_at: at,
	updated_at,
});

describe("copying from Supabase", () => {
	const hash = hashSync("secret-password", 10).replace("$2b$", "$2a$");
	const source = {
		users: [
			{ id: "u1", email: "A@x.in", encrypted_password: hash, created_at: at },
			{ id: "u2", email: "b@x.in", encrypted_password: "", created_at: at },
		],
		tags: [{ id: "t1", name: "Data", short_name: "DS", created_at: at }],
		profiles: [{ id: "u1", name: "A", email: "a@x.in", tag_id: "t1", created_at: at }],
		reviews: [{ id: "r1", name: "R", order_index: 0, program: "btech", created_at: at }],
		groups: [{ id: "g1", name: "1", tag_id: "t1", program: "btech" }],
		students: [{ id: "s1", name: "S", roll_number: "1", group_id: "g1" }],
		criteria: [{ id: "c1", title: "C", max_marks: 10, review_id: "r1", legacy_column: 1 }],
		grades: [
			grade("g-old", 3, "2026-10-01T00:00:00+00:00"),
			grade("g-new", 8, "2026-10-02T00:00:00+00:00"),
		],
		user_roles: [{ id: "x", user_id: "u1", role: "tag_admin", program: "btech", tag_id: "t1" }],
	};

	it("loads into the new schema, keeping the latest of duplicate marks", () => {
		const { db, columns } = emptySchema();
		const { rows, notes } = transform(source, columns);
		for (const statement of insertStatements(rows)) db.exec(statement);

		expect(db.prepare("SELECT id, marks FROM grades").all()).toEqual([{ id: "g-new", marks: 8 }]);
		expect(db.prepare("SELECT count(*) AS n FROM profiles").get()).toEqual({ n: 2 });
		expect(rows.account).toHaveLength(1);
		expect(
			compareSync("secret-password", (rows.account as { password: string }[])[0].password),
		).toBe(true);
		expect(notes.join("\n")).toMatch(/dropped 1 older duplicate rows \(1 had a different marks/);
		expect(notes.join("\n")).toMatch(/legacy_column/);
	});
});
