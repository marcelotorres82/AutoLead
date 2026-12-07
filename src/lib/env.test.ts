import { describe, expect, it } from "vitest";
import { resolveDatabaseUrl } from "./env";

describe("resolveDatabaseUrl", () => {
  it("uses the Atlas Preview URL when configured", () => {
    expect(
      resolveDatabaseUrl(
        " postgresql://atlas-preview.example/db ",
        "postgresql://production.example/db",
      ),
    ).toBe("postgresql://atlas-preview.example/db");
  });

  it("falls back to the existing database URL", () => {
    expect(
      resolveDatabaseUrl(undefined, "postgresql://existing.example/db"),
    ).toBe("postgresql://existing.example/db");
  });

  it("returns undefined when neither URL is configured", () => {
    expect(resolveDatabaseUrl()).toBeUndefined();
  });
});
