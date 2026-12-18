import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "./schema";

const createDb = () => {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is required");
  return drizzle(postgres(url), {
    schema,
  });
};

let db: ReturnType<typeof createDb> | undefined;

/** Return the shared database client, creating it only when first needed. */
export function getDb() {
  db ??= createDb();
  return db;
}
