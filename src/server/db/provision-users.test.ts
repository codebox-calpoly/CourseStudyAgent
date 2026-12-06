import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClass } from "../classes";
import type { getDb } from "./index";

const client = new PGlite();
const db = drizzle(client);
const existingId = randomUUID();
const migration = readFileSync(
  "supabase/migrations/20261205000000_provision_public_users.sql",
  "utf8",
);

beforeAll(async () => {
  await client.exec(`
    create schema auth;
    create table auth.users (id uuid primary key);
    create table public.users (id uuid primary key references auth.users(id) on delete cascade, created_at timestamptz not null default now());
    create table public.classes (id uuid primary key default gen_random_uuid(), created_at timestamptz not null default now(), course text not null, term text not null, section text not null, professor text not null);
    create type membership_role as enum ('student', 'professor');
    create table public.memberships (id uuid primary key default gen_random_uuid(), created_at timestamptz not null default now(), user_id uuid not null references public.users(id), class_id uuid not null references public.classes(id), role membership_role not null, unique(user_id, class_id));
    create table public.join_codes (id uuid primary key default gen_random_uuid(), created_at timestamptz not null default now(), class_id uuid not null references public.classes(id), code text not null unique, expires_at timestamptz not null);
  `);
  await client.query("insert into auth.users (id) values ($1)", [existingId]);
  await client.exec(migration);
});
afterAll(async () => {
  await client.close();
});

describe("auth user provisioning migration", () => {
  it("backfills existing users and tolerates repeating the backfill", async () => {
    await client.exec(
      "insert into public.users (id) select id from auth.users on conflict (id) do nothing",
    );
    const result = await client.query(
      "select id from public.users where id = $1",
      [existingId],
    );
    expect(result.rows).toEqual([{ id: existingId }]);
  });
  it("creates one public row even when the trigger runs twice", async () => {
    await client.exec(
      "create trigger test_duplicate_provision after insert on auth.users for each row execute function public.handle_new_user()",
    );
    const id = randomUUID();
    try {
      await client.query("insert into auth.users (id) values ($1)", [id]);
      const result = await client.query(
        "select id from public.users where id = $1",
        [id],
      );
      expect(result.rows).toEqual([{ id }]);
    } finally {
      await client.exec("drop trigger test_duplicate_provision on auth.users");
    }
  });
  it("lets a newly created auth user create a class", async () => {
    const id = randomUUID();
    await client.query("insert into auth.users (id) values ($1)", [id]);
    const result = await createClass(
      db as unknown as ReturnType<typeof getDb>,
      id,
      {
        course: "CSC 101",
        term: "Fall 2026",
        section: "01",
        professor: "Professor",
      },
    );
    const memberships = await client.query(
      "select user_id, class_id, role from public.memberships where user_id = $1",
      [id],
    );
    expect(memberships.rows).toEqual([
      { user_id: id, class_id: result.classId, role: "professor" },
    ]);
  });
});
