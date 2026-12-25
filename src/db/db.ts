import { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";

const dbName = process.env.DATABASE_NAME || "sqlite.db";
const isTestRunner =
	process.env.NODE_ENV === "test" ||
	/\.(test|spec)\.[cm]?[jt]sx?$/.test(Bun.main ?? "");
if (isTestRunner && !dbName.toLowerCase().includes("test")) {
	throw new Error(
		`Refusing to run tests against non-test database "${dbName}". Use a *test* DATABASE_NAME.`,
	);
}

const sqlite = new Database(dbName);
export const db = drizzle(sqlite);

db.run("PRAGMA foreign_keys = ON");
