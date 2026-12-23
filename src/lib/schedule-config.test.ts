import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { agentNames } from "@/lib/agents/registry";

/**
 * Guardas de configuração de agendamento (issue #4, P1).
 *
 * - Vercel Hobby rejeita no deploy qualquer cron que rode mais de uma vez
 *   por dia (https://vercel.com/docs/cron-jobs/usage-and-pricing).
 * - GitHub Actions só pode rodar dentro da franquia, com limite de
 *   concorrência e de tempo por job.
 */

const root = path.resolve(import.meta.dirname, "../..");

type VercelCron = { path: string; schedule: string };

function readVercelCrons(): VercelCron[] {
  const raw = JSON.parse(readFileSync(path.join(root, "vercel.json"), "utf8"));
  return (raw.crons ?? []) as VercelCron[];
}

/** Um campo de cron é "único" quando é um só inteiro, sem *, lista, faixa ou passo. */
function isSingleValue(field: string) {
  return /^\d+$/.test(field);
}

function runsAtMostOncePerDay(schedule: string) {
  const fields = schedule.trim().split(/\s+/);
  if (fields.length !== 5) return false;
  const [minute, hour] = fields;
  return isSingleValue(minute) && isSingleValue(hour);
}

describe("runsAtMostOncePerDay", () => {
  it.each([
    ["0 9 * * *", true],
    ["0 9 * * 1-5", true],
    ["59 23 1 * *", true],
    ["0 * * * *", false],
    ["*/30 9 * * *", false],
    ["0 9,21 * * *", false],
    ["0 9-10 * * *", false],
    ["0 */2 * * *", false],
    ["0 9 * *", false],
    ["@daily", false],
  ])("%s → %s", (schedule, expected) => {
    expect(runsAtMostOncePerDay(schedule)).toBe(expected);
  });
});

describe("vercel.json (plano Hobby)", () => {
  const crons = readVercelCrons();

  it("tem crons configurados", () => {
    expect(crons.length).toBeGreaterThan(0);
  });

  it("nenhum cron roda mais de uma vez por dia", () => {
    const invalid = crons.filter(
      (cron) => !runsAtMostOncePerDay(cron.schedule),
    );
    expect(invalid).toEqual([]);
  });

  it("todo cron aponta para um agente conhecido do dispatcher", () => {
    const prefix = "/api/cron/atlas-dispatcher/";
    for (const cron of crons) {
      expect(cron.path.startsWith(prefix)).toBe(true);
      const agent = cron.path.slice(prefix.length);
      expect(agentNames).toContain(agent);
    }
  });

  it("cada agente tem no máximo um cron (sem execução duplicada)", () => {
    const paths = crons.map((cron) => cron.path);
    expect(new Set(paths).size).toBe(paths.length);
  });
});

describe("GitHub Actions dentro da franquia", () => {
  const dir = path.join(root, ".github/workflows");
  const workflows = readdirSync(dir)
    .filter((name) => /\.ya?ml$/.test(name))
    .map((name) => ({
      name,
      text: readFileSync(path.join(dir, name), "utf8"),
    }));

  it("encontra os workflows", () => {
    expect(workflows.map((w) => w.name)).toEqual(
      expect.arrayContaining(["ci.yml", "agents-schedule.yml"]),
    );
  });

  it.each(workflows.map((w) => [w.name, w.text]))(
    "%s limita concorrência e tempo de todos os jobs",
    (_name, text) => {
      expect(text).toMatch(/^concurrency:\s*$/m);
      const jobs = text.match(/^ {4}runs-on:/gm) ?? [];
      const timeouts = [
        ...text.matchAll(/^ {4}timeout-minutes:\s*(\d+)\s*$/gm),
      ];
      expect(jobs.length).toBeGreaterThan(0);
      expect(timeouts.length).toBe(jobs.length);
      for (const match of timeouts) {
        expect(Number(match[1])).toBeLessThanOrEqual(30);
      }
    },
  );

  it("agents-schedule só dispara agentes conhecidos", () => {
    const text = workflows.find((w) => w.name === "agents-schedule.yml")!.text;
    const options = text.match(/options:\s*\[([^\]]*)\]/);
    expect(options).not.toBeNull();
    const listed = options![1].split(",").map((s) => s.trim());
    expect(listed.length).toBeGreaterThan(0);
    for (const agent of listed) expect(agentNames).toContain(agent);
  });
});
