import assert from "node:assert/strict";
import test from "node:test";

import { getTableColumns } from "drizzle-orm";

import { invitations } from "./shipflow";

// better-auth's organization plugin declares invitation.createdAt as required.
// Since better-auth 1.7 the Drizzle adapter checks the schema object up front and
// fails every /api/auth request ("Drizzle schema mismatch") when it is missing.
test("invitation has the createdAt column that better-auth's organization plugin requires", () => {
  const createdAt = getTableColumns(invitations).createdAt;
  assert.ok(createdAt, "invitations.createdAt is missing");
  assert.equal(createdAt.name, "created_at");
  assert.equal(createdAt.notNull, true);
  assert.equal(createdAt.hasDefault, true);
});
