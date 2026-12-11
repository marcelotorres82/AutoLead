import { describe, expect, it } from "vitest";
import { isLeakSiteTrackerDomain } from "@/lib/leak-site-sources";

describe("leak-site-sources", () => {
  it("reconhece rastreadores de sites de vazamento e subdomínios", () => {
    expect(isLeakSiteTrackerDomain("ransomware.live")).toBe(true);
    expect(isLeakSiteTrackerDomain("www.ransomware.live")).toBe(true);
    expect(isLeakSiteTrackerDomain("api.ransomlook.io")).toBe(true);
    expect(isLeakSiteTrackerDomain("HACKMANAC.COM")).toBe(true);
  });

  it("não confunde imprensa, governo ou domínios parecidos", () => {
    expect(isLeakSiteTrackerDomain("g1.globo.com")).toBe(false);
    expect(isLeakSiteTrackerDomain("gov.br")).toBe(false);
    expect(isLeakSiteTrackerDomain("notransomware.live")).toBe(false);
    expect(isLeakSiteTrackerDomain("ransomware.live.example.com")).toBe(false);
    expect(isLeakSiteTrackerDomain("")).toBe(false);
    expect(isLeakSiteTrackerDomain(null)).toBe(false);
  });
});
