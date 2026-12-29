import { PasswordSchema } from "@coreleaf/schema";
import { describe, expect, it } from "vitest";
import { GENERATED_PASSWORD_LENGTH, generatePassword } from "./generate-password.ts";

describe("generated passwords", () => {
  it("meet the password rules and differ every time", () => {
    const passwords = Array.from({ length: 50 }, () => generatePassword());
    for (const password of passwords) {
      expect(PasswordSchema.safeParse(password).success).toBe(true);
      expect(password).toHaveLength(GENERATED_PASSWORD_LENGTH);
      expect(password).toMatch(/^[a-km-zA-HJ-NP-Z2-9]+$/);
    }
    expect(new Set(passwords).size).toBe(passwords.length);
  });

  it("draws again the bytes that would bias the alphabet", () => {
    // 255 is above the last multiple of the alphabet's size: it is skipped.
    let call = 0;
    const random = (bytes: Uint8Array<ArrayBuffer>) => {
      call += 1;
      return bytes.fill(call === 1 ? 255 : 0);
    };
    expect(generatePassword(4, random)).toBe("aaaa");
    expect(call).toBe(2);
  });
});
