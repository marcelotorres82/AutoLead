import { redirect } from "next/navigation";
import { connection } from "next/server";
import { AppShell } from "@/components/app-shell";
import { DemoStoreProvider } from "@/components/demo-store";
import { getSession } from "@/lib/auth";
import { listCompanies } from "@/lib/company-repository";
import { demoCompanies } from "@/lib/demo-data";
import { demoMode } from "@/lib/env";
import { listPersonas } from "@/lib/operations-repository";
import type { Persona } from "@/lib/operations-types";
import { listResearchRuns } from "@/lib/research-run-repository";
import type { ResearchRunView } from "@/lib/research-run-repository";

export default async function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  await connection();
  const session = await getSession();
  if (!session) {
    redirect("/login");
  }
  let initialCompanies = demoCompanies;
  let initialResearchRuns: ResearchRunView[] = [];
  let initialPersonas: Persona[] | undefined;
  if (!demoMode) {
    const [companies, runs, personas] = await Promise.all([
      listCompanies(),
      listResearchRuns(30),
      listPersonas(),
    ]);
    initialCompanies = companies;
    initialResearchRuns = runs;
    initialPersonas = personas;
  }
  return (
    <DemoStoreProvider
      initialCompanies={initialCompanies}
      initialResearchRuns={initialResearchRuns}
      initialPersonas={initialPersonas}
      demoMode={demoMode}
    >
      <AppShell
        demoMode={demoMode}
        user={{
          email: session.email,
          name: session.name,
          picture: session.picture,
          provider: session.provider,
        }}
      >
        {children}
      </AppShell>
    </DemoStoreProvider>
  );
}
