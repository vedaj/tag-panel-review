import { describe, expect, it } from "vitest";
import { PROGRAM_COOKIE } from "@/lib/programs";
import { ACTING_COOKIE } from "@/lib/roles";

// vinext refuses to set a cookie whose name is not an RFC 6265 token (no ":")
describe("cookie names", () => {
	it("are valid", () => {
		for (const name of [PROGRAM_COOKIE, ACTING_COOKIE]) {
			expect(name).toMatch(/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/);
		}
	});
});
