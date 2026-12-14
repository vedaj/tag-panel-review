// Writes SQL that creates a test institution: node scripts/seed.mjs > seed.sql
// The password comes from SEED_PASSWORD. Never run this against production.
import bcrypt from "bcryptjs";

const password = process.env.SEED_PASSWORD;
if (!password) throw new Error("Set SEED_PASSWORD");
const hash = bcrypt.hashSync(password, 10);
const at = new Date().toISOString();
const q = (v) => (v === null ? "NULL" : `'${String(v).replaceAll("'", "''")}'`);
const insert = (table, row) =>
	console.log(
		`INSERT OR IGNORE INTO ${table} (${Object.keys(row).join(", ")}) VALUES (${Object.values(row).map(q).join(", ")});`,
	);

insert("tags", { id: "tag-cse", name: "Computer Science and Engineering", short_name: "CSE" });

const people = [
	["u-admin", "admin@amrita.edu", "Institution Admin"],
	["u-tagadmin", "tagadmin@amrita.edu", "CSE TAG Admin"],
	["u-guide", "guide@amrita.edu", "Guide Faculty"],
	["u-panel", "panel@amrita.edu", "Panel Faculty"],
];
for (const [id, email, name] of people) {
	insert('"user"', { id, name, email, emailVerified: 1, createdAt: at, updatedAt: at });
	insert('"account"', {
		id: `acc-${id}`,
		userId: id,
		accountId: id,
		providerId: "credential",
		password: hash,
		createdAt: at,
		updatedAt: at,
	});
	insert("profiles", { id, name, email, tag_id: "tag-cse" });
}
insert("user_roles", { id: "r-inst", user_id: "u-admin", role: "institution_admin" });
insert("user_roles", {
	id: "r-tag",
	user_id: "u-tagadmin",
	role: "tag_admin",
	program: "btech",
	tag_id: "tag-cse",
});

insert("reviews", { id: "rev-1", name: "Review 1", order_index: 0, program: "btech" });
insert("tag_reviews", {
	id: "tr-1",
	tag_id: "tag-cse",
	review_id: "rev-1",
	status: "active",
	activated_at: at,
});
for (const [type, title] of [
	["panel", "Design"],
	["guide", "Progress"],
]) {
	insert("criteria", {
		id: `c-${type}`,
		title,
		max_marks: 10,
		review_type: type,
		review_id: "rev-1",
	});
}
for (const n of [1, 2]) {
	insert("groups", {
		id: `g-${n}`,
		name: `Group ${n}`,
		project_title: `Sample project ${n}`,
		tag_id: "tag-cse",
		guide1_id: "u-guide",
		program: "btech",
	});
	insert("panel_assignments", { id: `pa-${n}`, faculty_id: "u-panel", group_id: `g-${n}` });
	for (const m of [1, 2]) {
		insert("students", {
			id: `s-${n}${m}`,
			name: `Student ${n}${m}`,
			roll_number: `CB.EN.U4CSE${n}${m}`,
			group_id: `g-${n}`,
		});
	}
}
