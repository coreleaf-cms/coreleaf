import { describe, expect, it } from "vitest";
import {
  ChangeOwnPasswordInputSchema,
  CreateEntryInputSchema,
  CreateTermInputSchema,
  CreateUserInputSchema,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  MoveEntryInputSchema,
  PasswordSchema,
  UpdateEntryInputSchema,
  UpdateOwnAccountInputSchema,
  UpdateSingletonInputSchema,
  UpdateTermInputSchema,
  UpdateUserInputSchema,
} from "./inputs.ts";

describe("entry inputs", () => {
  it("normalize publishedAt to UTC", () => {
    const input = CreateEntryInputSchema.parse({ publishedAt: "2026-12-05T10:00:00+02:00" });
    expect(input.publishedAt).toBe("2026-12-05T08:00:00.000Z");
  });

  it("refuse unknown keys and statuses", () => {
    expect(CreateEntryInputSchema.safeParse({ title: "x" }).success).toBe(false);
    expect(CreateEntryInputSchema.safeParse({ status: "live" }).success).toBe(false);
  });

  it("never change the locale on update, and take a positive expectedVersion", () => {
    expect(UpdateEntryInputSchema.safeParse({ locale: "es" }).success).toBe(false);
    expect(UpdateEntryInputSchema.safeParse({ expectedVersion: 0 }).success).toBe(false);
    expect(UpdateEntryInputSchema.parse({ expectedVersion: 3 }).expectedVersion).toBe(3);
  });

  it("change the parent and the position only by a move, which names one sibling", () => {
    const parent = UpdateEntryInputSchema.safeParse({ parent: "p1" });
    expect(parent.success).toBe(false);
    expect(parent.error?.issues[0]?.message).toMatch(/only by moving the entry/);
    expect(UpdateEntryInputSchema.safeParse({ position: 2 }).success).toBe(false);

    expect(MoveEntryInputSchema.parse({ parentId: null, expectedVersion: 1 })).toEqual({
      parentId: null,
      expectedVersion: 1,
    });
    expect(
      MoveEntryInputSchema.safeParse({ parentId: "p", expectedVersion: 1, before: "a", after: "b" })
        .success,
    ).toBe(false);
    expect(MoveEntryInputSchema.safeParse({ parentId: "p" }).success).toBe(false);
  });
});

describe("singleton input", () => {
  it("requires values", () => {
    expect(UpdateSingletonInputSchema.safeParse({ locale: "en" }).success).toBe(false);
    expect(UpdateSingletonInputSchema.parse({ values: { title: null } }).values).toEqual({
      title: null,
    });
  });
});

describe("term inputs", () => {
  it("trim the name and refuse an empty one", () => {
    expect(CreateTermInputSchema.parse({ name: "  News " }).name).toBe("News");
    expect(CreateTermInputSchema.safeParse({ name: "  " }).success).toBe(false);
  });

  it("make every field optional on update", () => {
    expect(UpdateTermInputSchema.parse({})).toEqual({});
  });
});

describe("user inputs", () => {
  const user = { name: "Ana", email: "Ana@Example.com", role: "editor", password: "x".repeat(8) };

  it("lowercase the email", () => {
    expect(CreateUserInputSchema.parse(user).email).toBe("ana@example.com");
    expect(UpdateUserInputSchema.parse({ email: "B@Example.com" }).email).toBe("b@example.com");
  });

  it("let users change only their own name, and their password with the current one", () => {
    expect(UpdateOwnAccountInputSchema.parse({ name: "  Ana  " })).toEqual({ name: "Ana" });
    expect(UpdateOwnAccountInputSchema.safeParse({ name: "Ana", role: "admin" }).success).toBe(
      false,
    );
    const change = { currentPassword: "old one", newPassword: "x".repeat(MIN_PASSWORD_LENGTH) };
    expect(ChangeOwnPasswordInputSchema.parse(change)).toEqual(change);
    expect(ChangeOwnPasswordInputSchema.safeParse({ ...change, currentPassword: "" }).success).toBe(
      false,
    );
    expect(
      ChangeOwnPasswordInputSchema.safeParse({ ...change, newPassword: "short" }).success,
    ).toBe(false);
  });

  it("refuse an unknown role", () => {
    expect(CreateUserInputSchema.safeParse({ ...user, role: "owner" }).success).toBe(false);
  });

  it("keep passwords within Better Auth's limits", () => {
    expect(PasswordSchema.safeParse("x".repeat(MIN_PASSWORD_LENGTH - 1)).success).toBe(false);
    expect(PasswordSchema.safeParse("x".repeat(MIN_PASSWORD_LENGTH)).success).toBe(true);
    expect(PasswordSchema.safeParse("x".repeat(MAX_PASSWORD_LENGTH + 1)).success).toBe(false);
  });
});
