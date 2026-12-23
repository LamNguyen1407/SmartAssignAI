import { AxiosError, AxiosHeaders } from "axios";
import { describe, expect, it } from "vitest";
import { personalDataKinds } from "./personal-data-error";

function badRequest(data: unknown): AxiosError {
  return new AxiosError("Request failed", "ERR_BAD_REQUEST", undefined, undefined, {
    status: 400,
    statusText: "",
    data,
    headers: {},
    config: { headers: new AxiosHeaders() },
  });
}

describe("personalDataKinds (K23)", () => {
  it("returns the kinds of a personal_data_found body", () => {
    const body = { statusCode: 400, code: "personal_data_found", message: "RAW", kinds: ["email"] };
    expect(personalDataKinds(badRequest(body))).toEqual(["email"]);
  });

  it("keeps only the kinds it knows", () => {
    const body = { code: "personal_data_found", kinds: ["phone", "passport", 3, "student_id"] };
    expect(personalDataKinds(badRequest(body))).toEqual(["phone", "student_id"]);
  });

  it("returns null for any other error", () => {
    expect(personalDataKinds(badRequest({ statusCode: 400, message: ["answer too long"] }))).toBeNull();
    expect(personalDataKinds(badRequest({ code: "personal_data_found" }))).toBeNull();
    expect(personalDataKinds(new Error("x"))).toBeNull();
    expect(personalDataKinds(null)).toBeNull();
  });
});
