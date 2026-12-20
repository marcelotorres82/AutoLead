import { test, expect } from "@playwright/test";
for (const width of [320, 390, 767]) {
  test(`mobile: cards e filtros acessíveis em ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/companies");
    await expect(page.getByRole("table")).toBeHidden();
    await expect(
      page.getByRole("navigation", { name: "Navegação rápida" }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    const trigger = page.getByRole("button", { name: "Filtros e ações" });
    await trigger.click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page
      .getByRole("dialog")
      .getByLabel("Filtrar por nome ou domínio")
      .fill("Aurora");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(trigger).toBeFocused();
  });
}
test.beforeEach(async ({ page }) => {
  await page.goto("/login");
  await page.waitForLoadState("networkidle");
  await expect(
    page.getByRole("link", { name: "Entrar com Google" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/dashboard/);
});
test("login, proteção de rota e alerta Google OAuth", async ({ browser }) => {
  const unauthContext = await browser.newContext();
  const unauthPage = await unauthContext.newPage();
  await unauthPage.goto("/dashboard");
  await expect(unauthPage).toHaveURL(/\/login/);
  await unauthPage.goto("/login?error=google_unauthorized");
  await expect(
    unauthPage.getByText(/não está autorizada a acessar o AutoLead/),
  ).toBeVisible();
  await unauthContext.close();
});
test("login e dashboard", async ({ page }) => {
  await expect(
    page.getByRole("heading", { name: "Visão geral" }),
  ).toBeVisible();
  await expect(page.getByText("Modo demonstração.")).toBeVisible();
});
test("pesquisa, filtros e status", async ({ page }) => {
  await page.goto("/research");
  await expect(
    page.getByRole("button", { name: "Pesquisar com IA" }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Exportar CSV" })).toBeVisible();
  await page
    .getByLabel("Pesquisar novas empresas com IA")
    .fill("Pesquise empresas de e-commerce com até 1.000 funcionários");
  await page.getByRole("button", { name: "Pesquisar com IA" }).click();
  await expect(page.getByText("Pesquisa demo concluída")).toBeVisible();
  await page.getByPlaceholder("Filtrar por nome ou domínio").fill("Aurora");
  await expect(
    page.getByRole("table").getByText(/Aurora Mercado Digital/),
  ).toBeVisible();
  await page.getByLabel(/Aprovar Aurora/).click();
  await expect(
    page.getByRole("cell", { name: "Aprovada para pesquisar leads" }),
  ).toBeVisible();
});
test("cadastro persona", async ({ page }) => {
  await page.goto("/personas");
  await page.getByRole("button", { name: "Cadastrar persona" }).click();
  await page.getByPlaceholder("Nome").fill("Pessoa Teste");
  await page.getByPlaceholder("Cargo").fill("CISO");
  await page.locator('select[name="companyId"]').selectOption({ index: 1 });
  await page.getByRole("button", { name: "Salvar persona" }).click();
  await expect(page.getByText("Pessoa Teste")).toBeVisible();
});
test("pesquisa e revisão de leads sem consumir integrações", async ({
  page,
}) => {
  await page.goto("/companies");
  await page
    .getByLabel("Selecionar Instituto Horizonte Educação (Demonstração)")
    .check();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Leads" }).click();
  await expect(page.getByText("1 pesquisa de leads iniciada")).toBeVisible();

  await page.goto("/personas");
  const candidate = page
    .getByRole("article")
    .filter({ hasText: "Decisor" })
    .first();
  await expect(candidate).toBeVisible();
  await expect(candidate.getByText("Pendente de validação")).toBeVisible();
  await candidate.getByRole("button", { name: "Aprovar" }).click();
  await expect(candidate.getByText("Aprovado")).toBeVisible();
  // O painel de créditos Lusha foi removido de propósito (b91de66):
  // a ferramenta não gera custo nem consome créditos.
  await expect(page.getByText(/créditos restantes/i)).toHaveCount(0);
});
test("exportação autenticada", async ({ request, page }) => {
  const cookies = await page.context().cookies();
  const response = await request.get("/api/export/csv", {
    headers: { cookie: cookies.map((c) => `${c.name}=${c.value}`).join("; ") },
  });
  expect(response.ok()).toBeTruthy();
  expect((await response.body())[0]).toBe(0xef);
});

test("Atlas Command Center: tema dark padrão, novas rotas, filtros ICP e sem overflow em 390/768/1440px", async ({
  page,
}) => {
  // Tema escuro por padrão e alternância para claro
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.getByRole("button", { name: "Alternar tema" }).click();
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  await page.getByRole("button", { name: "Alternar tema" }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);

  // Navegação pelas novas telas operacionais
  await page.goto("/cyber-intel");
  await expect(
    page.getByRole("heading", { name: /Cyber Intel/ }),
  ).toBeVisible();

  await page.goto("/rfp");
  await expect(
    page.getByRole("heading", { name: /RFP Intelligence/ }),
  ).toBeVisible();

  await page.goto("/agents");
  await expect(
    page.getByRole("main").getByRole("heading", { name: /Agentes/ }),
  ).toBeVisible();
  // Escopo em <main>: no streaming do dev o conteúdo aparece por um instante
  // também numa cópia oculta fora de <main>, o que violava o modo estrito.
  await expect(
    page
      .getByRole("main")
      .getByText(
        /Agenda diária preparada; execução automática depende do ambiente/,
      ),
  ).toBeVisible();
  await expect(page.getByText("ATLAS", { exact: true }).first()).toBeVisible();
  await expect(
    page.getByText("SENTINEL", { exact: true }).first(),
  ).toBeVisible();
  await expect(page.getByText("HUNTER", { exact: true }).first()).toBeVisible();

  await page.goto("/engineering");
  await expect(page.getByRole("heading", { name: /Engenharia/ })).toBeVisible();

  // Filtros combináveis e sincronizados na URL + detalhes ICP
  await page.goto("/companies?vertical=Retail&minIcp=50");
  await expect(
    page.getByRole("table").getByText(/Aurora Mercado Digital/),
  ).toBeVisible();
  await expect(
    page.getByRole("table").getByText(/Fundação Verde Amanhã/),
  ).toBeHidden();

  await page.goto("/companies/demo-aurora");
  await expect(
    page.getByRole("main").getByText("ICP (Purchase Fit)"),
  ).toBeVisible();
  await expect(
    page.getByRole("main").getByText("Feedback humano (precisão)"),
  ).toBeVisible();
  // Fit por produto: sem servidores comprovados nos dados de demonstração,
  // Guardicore fica pendente (dado ausente não vira zero nem confirmação).
  await expect(
    page.getByRole("main").getByText("Fit por produto Akamai"),
  ).toBeVisible();
  await expect(
    page
      .getByRole("main")
      .getByRole("region", { name: "Fit Guardicore" })
      .getByText("Pendente de qualificação"),
  ).toBeVisible();
  await page.setViewportSize({ width: 390, height: 900 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(391);
  await page.setViewportSize({ width: 1280, height: 720 });

  // Responsividade sem overflow horizontal em 390, 768 e 1440px
  const shotDir = process.env.CAPTURE_SCREENSHOTS_DIR;
  for (const width of [390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/dashboard");
    await page.waitForLoadState("networkidle");
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth,
    );
    expect(overflow).toBeLessThanOrEqual(width + 1);
    if (shotDir) {
      await page.waitForTimeout(400);
      await page.screenshot({
        path: `${shotDir}/dashboard-${width}px.png`,
        fullPage: true,
      });
    }
  }
  if (shotDir) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/agents");
    await page.waitForLoadState("networkidle");
    await page.screenshot({
      path: `${shotDir}/agents-1440px.png`,
      fullPage: true,
    });
    await page.goto("/companies");
    await page.waitForLoadState("networkidle");
    await page.screenshot({
      path: `${shotDir}/companies-1440px.png`,
      fullPage: true,
    });
  }
});

test("filtro de fit por produto: sem evidência nada é confirmado, pendente aparece", async ({
  page,
}) => {
  // Demonstração não tem fatos verificados de produto: tudo fica pendente.
  await page.goto("/companies?productFit=Guardicore:CONFIRMED");
  const main = page.getByRole("main");
  const filter = main.getByLabel("Filtrar fit por produto Akamai");
  await expect(filter).toHaveValue("Guardicore:CONFIRMED");
  await expect(
    main.getByText("Nenhuma empresa corresponde aos filtros."),
  ).toBeVisible();

  await filter.selectOption("Guardicore:PENDING_QUALIFICATION");
  await expect(
    main.getByRole("table").getByText(/Aurora Mercado Digital/),
  ).toBeVisible();
  await expect(page).toHaveURL(/productFit=Guardicore%3APENDING_QUALIFICATION/);

  // Valor inválido na URL é ignorado (não filtra nada).
  await page.goto("/companies?productFit=Firewall:CONFIRMED");
  // A sincronização pós-hidratação remove o parâmetro inválido da URL.
  await expect(page).not.toHaveURL(/productFit=/);
  await expect(filter).toHaveValue("all");
  await expect(
    main.getByRole("table").getByText(/Aurora Mercado Digital/),
  ).toBeVisible();

  // INSUFFICIENT é uma opção visível (filtro ativo nunca fica oculto).
  await page.goto("/companies?productFit=WAAP:INSUFFICIENT");
  await expect(filter).toHaveValue("WAAP:INSUFFICIENT");
});

test("exportação usa os mesmos filtros da tela, inclusive qualificação", async ({
  page,
  request,
}) => {
  await page.goto("/companies?qualification=REVIEW");
  const main = page.getByRole("main");
  const table = main.getByRole("table");
  // Demonstração: só a Fundação (ICP 34, sem evidência financeira) fica em revisão.
  await expect(table.getByText(/Fundação Verde Amanhã/)).toBeVisible();
  await expect(table.getByText(/Aurora Mercado Digital/)).toHaveCount(0);

  const csvLink = main.getByRole("link", { name: /CSV filtrado/ });
  await expect(csvLink).toHaveAttribute("href", /qualification=REVIEW/);
  const href = await csvLink.getAttribute("href");
  const cookies = await page.context().cookies();
  const response = await request.get(href!, {
    headers: { cookie: cookies.map((c) => `${c.name}=${c.value}`).join("; ") },
  });
  expect(response.ok()).toBeTruthy();
  const csv = await response.text();
  expect(csv).toContain("Fundação Verde Amanhã");
  expect(csv).not.toContain("Aurora Mercado Digital");

  const jsonHref = await main
    .getByRole("link", { name: "JSON" })
    .getAttribute("href");
  expect(jsonHref).toContain("qualification=REVIEW");
  const json = await (
    await request.get(jsonHref!, {
      headers: {
        cookie: cookies.map((c) => `${c.name}=${c.value}`).join("; "),
      },
    })
  ).json();
  // Mesmo número de empresas da tela.
  await expect(table.locator("tbody tr")).toHaveCount(json.companies.length);
  expect(json.companies.map((c: { name: string }) => c.name)).toEqual([
    expect.stringContaining("Fundação Verde Amanhã"),
  ]);
});

test("modo demonstração: exportação parte do estado local da tela", async ({
  page,
}) => {
  await page.goto("/companies");
  const main = page.getByRole("main");
  const table = main.getByRole("table");
  const name = "Fundação Verde Amanhã (Demonstração)";
  await table.getByRole("button", { name: `Pausar ${name}` }).click();
  await expect(page.getByText("Status alterado para Pausada")).toBeVisible();

  const [csvDownload] = await Promise.all([
    page.waitForEvent("download"),
    main.getByRole("link", { name: /CSV filtrado/ }).click(),
  ]);
  expect(csvDownload.suggestedFilename()).toMatch(
    /^prospect-radar-\d{4}-\d{2}-\d{2}\.csv$/,
  );
  const fs = await import("node:fs/promises");
  const csv = await fs.readFile((await csvDownload.path())!, "utf8");
  const row = csv.split("\r\n").find((line) => line.includes(name));
  expect(row).toContain('"Pausada"');

  const [jsonDownload] = await Promise.all([
    page.waitForEvent("download"),
    main.getByRole("link", { name: "JSON" }).click(),
  ]);
  const json = JSON.parse(
    await fs.readFile((await jsonDownload.path())!, "utf8"),
  );
  expect(json.filters).toEqual({ mode: "demo" });
  const exported = json.companies.find(
    (c: { name: string }) => c.name === name,
  );
  expect(exported.status).toBe("Pausada");
  // Mesmo número de empresas da tela.
  await expect(table.locator("tbody tr")).toHaveCount(json.companies.length);
});
