/** The access rules that Postgres row-level security used to enforce. */
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import { Query, type Result } from "@/lib/db/builder";
import { execute, type Caller, type SqlDb, type SqlStatement } from "@/lib/db/engine";
import type { Actor } from "@/lib/db/policy";
import { changeRole } from "@/lib/db/roles-rpc";

const schema = readFileSync(new URL("../migrations/0001_schema.sql", import.meta.url), "utf8");

function testDb() {
	const sqlite = new DatabaseSync(":memory:");
	sqlite.exec("PRAGMA foreign_keys = ON");
	sqlite.exec(schema);
	const statement = (sql: string, params: unknown[] = []): SqlStatement & { run(): void } => ({
		bind: (...values) => statement(sql, values),
		all: async <T>() => ({ results: sqlite.prepare(sql).all(...(params as never[])) as T[] }),
		run: () => void sqlite.prepare(sql).run(...(params as never[])),
	});
	const db: SqlDb = {
		prepare: (sql) => statement(sql),
		async batch(statements) {
			sqlite.exec("BEGIN");
			try {
				for (const s of statements) (s as ReturnType<typeof statement>).run();
				sqlite.exec("COMMIT");
			} catch (e) {
				sqlite.exec("ROLLBACK");
				throw e;
			}
		},
	};
	return { db, sqlite };
}

const actor = (userId: string, roles: Actor["roles"] = []): Actor => ({ userId, roles });
const inst = actor("inst", [{ role: "institution_admin", program: null, tag_id: null }]);
const tagAdmin = actor("ta", [{ role: "tag_admin", program: "btech", tag_id: "T1" }]);
const otherTagAdmin = actor("ta2", [{ role: "tag_admin", program: "btech", tag_id: "T2" }]);
const guide = actor("guide");
const panel = actor("panel");
const outsider = actor("outsider");

let db: SqlDb;
const as = (caller: Caller, table: string) => new Query(table, (spec) => execute(db, caller, spec));
const rows = async (query: PromiseLike<Result>) => {
	const { data, error } = await query;
	expect(error).toBeNull();
	return data;
};

beforeEach(async () => {
	const t = testDb();
	db = t.db;
	t.sqlite.exec(`
		INSERT INTO tags (id, name, short_name) VALUES ('T1','Data','DS'), ('T2','Systems','SY');
		INSERT INTO "user" (id, name, email, createdAt, updatedAt)
		SELECT value, value, value || '@x.in', '', '' FROM json_each('["inst","ta","ta2","guide","panel","outsider"]');
		INSERT INTO profiles (id, name, email, tag_id)
		SELECT id, name, email, CASE WHEN id = 'ta2' THEN 'T2' ELSE 'T1' END FROM "user";
		INSERT INTO user_roles (id, user_id, role) VALUES ('r1','inst','institution_admin');
		INSERT INTO user_roles (id, user_id, role, program, tag_id) VALUES
			('r2','ta','tag_admin','btech','T1'), ('r3','ta2','tag_admin','btech','T2');
		INSERT INTO reviews (id, name, program) VALUES ('R1','Review 1','btech'), ('M1','Review 1','mtech');
		INSERT INTO groups (id, name, tag_id, guide1_id) VALUES ('G1','1','T1','guide'), ('G2','2','T2',NULL);
		INSERT INTO students (id, name, roll_number, group_id) VALUES ('S1','A','1','G1'), ('S2','B','2','G2');
		INSERT INTO panel_assignments (id, faculty_id, group_id) VALUES ('P1','panel','G1');
		INSERT INTO criteria (id, title, review_id, tag_id) VALUES ('C1','Design','R1','T1');
		INSERT INTO grades (id, faculty_id, student_id, criteria_id, review_id, marks)
		VALUES ('gr1','panel','S1','C1','R1',5);
	`);
});

const grade = (faculty: string, marks: number) => ({
	review_id: "R1",
	faculty_id: faculty,
	student_id: "S1",
	criteria_id: "C1",
	sub_criteria_id: null,
	marks,
});
const gradeKey = "review_id,faculty_id,student_id,criteria_id,sub_criteria_id";

describe("grades", () => {
	it("are visible to their author and admins only", async () => {
		expect(await rows(as(panel, "grades").select())).toHaveLength(1);
		expect(await rows(as(inst, "grades").select())).toHaveLength(1);
		expect(await rows(as(outsider, "grades").select())).toHaveLength(0);
	});

	it("cannot be written under someone else's name, even by an admin", async () => {
		for (const who of [outsider, inst]) {
			const { error } = await as(who, "grades").upsert(grade("panel", 9), { onConflict: gradeKey });
			expect(error?.message).toMatch(/permission/);
		}
		await as(outsider, "grades").delete().eq("id", "gr1");
		expect(await rows(as(null, "grades").select("marks"))).toEqual([{ marks: 5 }]);
	});

	it("are updated, not duplicated, when there are no sub-criteria", async () => {
		await rows(as(panel, "grades").upsert(grade("panel", 7), { onConflict: gradeKey }));
		await rows(as(panel, "grades").upsert([grade("panel", 8)], { onConflict: gradeKey }));
		expect(await rows(as(panel, "grades").select("marks"))).toEqual([{ marks: 8 }]);
	});

	it("are all rolled back if one row of a save fails", async () => {
		const bad = { ...grade("panel", 1), criteria_id: "missing" };
		const { error } = await as(panel, "grades").upsert([grade("panel", 9), bad], {
			onConflict: gradeKey,
		});
		expect(error).not.toBeNull();
		expect(await rows(as(panel, "grades").select("marks"))).toEqual([{ marks: 5 }]);
	});
});

describe("groups", () => {
	const title = async (id: string) =>
		await rows(as(null, "groups").select("project_type, project_title").eq("id", id).single());

	it("lets a panel member change only the project type", async () => {
		await rows(as(panel, "groups").update({ project_type: "research" }).eq("id", "G1"));
		await as(panel, "groups").update({ project_title: "mine" }).eq("id", "G1");
		expect(await title("G1")).toEqual({ project_type: "research", project_title: "" });
	});

	it("ignores updates from people with no connection to the group", async () => {
		await as(outsider, "groups").update({ project_type: "software" }).eq("id", "G1");
		await as(guide, "groups").update({ project_type: "software" }).eq("id", "G1");
		await as(otherTagAdmin, "groups").update({ project_title: "x" }).eq("id", "G1");
		expect(await title("G1")).toEqual({ project_type: "", project_title: "" });
	});

	it("keeps a TAG admin inside their TAG and program", async () => {
		const mine = { name: "3", tag_id: "T1", program: "btech" };
		await rows(as(tagAdmin, "groups").insert(mine));
		for (const row of [
			{ ...mine, tag_id: "T2" },
			{ ...mine, program: "mtech" },
		]) {
			expect((await as(tagAdmin, "groups").insert(row)).error).not.toBeNull();
		}
		const { error } = await as(tagAdmin, "panel_assignments").insert({
			faculty_id: "panel",
			group_id: "G2",
		});
		expect(error).not.toBeNull();
	});
});

describe("guide approval", () => {
	const approval = { group_id: "G1", review_id: "R1", guide_approval_status: "approved" };

	it("is limited to the guide and admins", async () => {
		for (const who of [panel, outsider, otherTagAdmin]) {
			const { error } = await as(who, "group_review_status").upsert(approval, {
				onConflict: "group_id,review_id",
			});
			expect(error).not.toBeNull();
		}
		await rows(
			as(guide, "group_review_status").upsert(approval, { onConflict: "group_id,review_id" }),
		);
	});
});

describe("tables only the server writes", () => {
	it("refuses profiles and roles from a signed-in user", async () => {
		await as(inst, "profiles").update({ tag_id: "T2" }).eq("id", "panel");
		const { error } = await as(inst, "user_roles").insert({
			user_id: "panel",
			role: "institution_admin",
		});
		expect(error).not.toBeNull();
		expect(await rows(as(null, "profiles").select("tag_id").eq("id", "panel"))).toEqual([
			{ tag_id: "T1" },
		]);
	});

	it("does not expose the sign-in tables", async () => {
		for (const table of ["user", "account", "session"]) {
			expect((await as(inst, table).select()).error?.message).toMatch(/Unknown table/);
		}
		expect((await as(inst, "profiles").select("*, account(*)")).error).not.toBeNull();
		expect((await as(inst, "tags").select().eq('id" OR 1=1 --', "x")).error).not.toBeNull();
	});
});

describe("embeds", () => {
	it("returns related rows and filters on them", async () => {
		const group = await rows(
			as(panel, "groups")
				.select("name, students(name), guide1_profile:guide1_id(email)")
				.eq("id", "G1")
				.single(),
		);
		expect(group).toEqual({
			name: "1",
			students: [{ name: "A" }],
			guide1_profile: { email: "guide@x.in" },
		});
		const found = await rows(
			as(panel, "students").select("name, group:groups!inner(tag_id)").eq("group.tag_id", "T2"),
		);
		expect(found).toEqual([{ name: "B", group: { tag_id: "T2" } }]);
	});
});

describe("data rules", () => {
	it("allows one student per M.Tech project", async () => {
		await rows(as(inst, "groups").insert({ id: "M", name: "roll", program: "mtech" }));
		const add = (roll: string) =>
			as(inst, "students").upsert(
				{ name: roll, roll_number: roll, group_id: "M" },
				{ onConflict: "roll_number" },
			);
		await rows(add("9"));
		await rows(add("9"));
		expect((await add("10")).error?.message).toMatch(/one student/);
	});

	it("ends TAG-admin roles when someone moves TAG", async () => {
		await rows(as(null, "profiles").update({ tag_id: "T2" }).eq("id", "ta"));
		expect(await rows(as(null, "user_roles").select().eq("user_id", "ta"))).toHaveLength(0);
	});
});

describe("granting roles", () => {
	const make = (who: Actor, grant: boolean, target: string) =>
		changeRole(db, who, grant, { target, r: "tag_admin", p: "btech" });

	it("follows who may grant what", async () => {
		expect((await make(panel, true, "guide")).error).not.toBeNull();
		expect((await make(otherTagAdmin, true, "guide")).error).not.toBeNull();
		expect((await make(tagAdmin, true, "guide")).error).toBeNull();
		expect(
			(await changeRole(db, tagAdmin, true, { target: "guide", r: "institution_admin" })).error,
		).not.toBeNull();
	});

	it("keeps the last TAG admin and institution admin", async () => {
		expect((await make(tagAdmin, false, "ta")).error?.message).toMatch(/last TAG admin/);
		expect(
			(await changeRole(db, inst, false, { target: "inst", r: "institution_admin" })).error
				?.message,
		).toMatch(/last institution admin/);
	});
});
