"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import {
  BarChart3,
  Bot,
  Building2,
  CalendarSearch,
  ChevronLeft,
  ChevronRight,
  Clock3,
  DatabaseBackup,
  FileSearch,
  GitPullRequest,
  LogOut,
  Menu,
  Moon,
  Radar,
  Search,
  Settings,
  ShieldAlert,
  Sun,
  Tags,
  Users,
} from "lucide-react";
import { useState } from "react";
import { MobileSheet } from "@/components/mobile-sheet";
import { useDemoStore } from "@/components/demo-store";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { countsTowardGoal, dateInSaoPaulo } from "@/lib/domain";
import { cn } from "@/lib/utils";

const navGroups = [
  {
    label: "Comando",
    items: [
      { href: "/dashboard", label: "Visão geral", icon: BarChart3 },
      { href: "/companies", label: "Radar / Empresas", icon: Building2 },
      { href: "/cyber-intel", label: "Cyber Intel", icon: ShieldAlert },
      { href: "/rfp", label: "RFP Intelligence", icon: FileSearch },
    ],
  },
  {
    label: "Multiagente",
    items: [
      { href: "/agents", label: "Agentes", icon: Bot },
      { href: "/engineering", label: "Engenharia", icon: GitPullRequest },
      { href: "/research", label: "Pesquisa manual", icon: CalendarSearch },
    ],
  },
  {
    label: "Operação Comercial",
    items: [
      { href: "/daily-queue", label: "Fila diária", icon: Users },
      { href: "/personas", label: "Personas", icon: Users },
      { href: "/crm-outbox", label: "Fila CRM", icon: Building2 },
      { href: "/verticals", label: "Verticais", icon: Tags },
      { href: "/validation", label: "Validação jurídica", icon: Search },
    ],
  },
  {
    label: "Sistema",
    items: [
      { href: "/history", label: "Histórico", icon: Clock3 },
      { href: "/backups", label: "Backups", icon: DatabaseBackup },
      { href: "/settings", label: "Configurações", icon: Settings },
    ],
  },
];

const allNavItems = navGroups.flatMap((group) => group.items);

export type ShellUser = {
  email: string;
  name?: string;
  picture?: string;
  provider?: string;
};

export function AppShell({
  children,
  demoMode,
  user,
}: {
  children: React.ReactNode;
  demoMode: boolean;
  user?: ShellUser;
}) {
  const path = usePathname();
  const router = useRouter();
  const { companies } = useDemoStore();
  const { resolvedTheme, setTheme } = useTheme();
  const [open, setOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [globalQuery, setGlobalQuery] = useState("");
  const today = dateInSaoPaulo();
  const reviewedToday = Math.min(
    30,
    companies.filter(
      (company) =>
        countsTowardGoal(company.status) && company.reviewedAt === today,
    ).length,
  );

  const sidebar = (
    <aside
      aria-label="Navegação principal"
      className={cn(
        "flex h-full flex-col border-r border-[#26364a] bg-[#0b1322] text-slate-200 transition-all duration-200",
        collapsed ? "w-[76px]" : "w-64",
      )}
    >
      <div className="flex h-20 items-center justify-between gap-2 border-b border-[#26364a]/80 px-4">
        <Link
          href="/dashboard"
          className="flex min-w-0 items-center gap-3 rounded-lg focus-visible:outline-none"
        >
          <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-[#38bdf8]/30 bg-[#38bdf8]/15 text-[#38bdf8]">
            <Radar className="size-5" />
          </span>
          {!collapsed ? (
            <div className="min-w-0">
              <p className="truncate text-sm font-bold tracking-tight text-white">
                Atlas Command Center
              </p>
              <p className="truncate text-[11px] text-slate-400">
                AutoLead · Inteligência v2
              </p>
            </div>
          ) : null}
        </Link>
        <button
          type="button"
          aria-label={collapsed ? "Expandir barra lateral" : "Recolher barra lateral"}
          onClick={() => setCollapsed((v) => !v)}
          className="hidden size-8 shrink-0 place-items-center rounded-lg border border-[#26364a] text-slate-300 hover:bg-[#16243a] lg:grid"
        >
          {collapsed ? (
            <ChevronRight className="size-4" />
          ) : (
            <ChevronLeft className="size-4" />
          )}
        </button>
      </div>

      <nav className="flex-1 space-y-4 overflow-y-auto px-3 py-4">
        {navGroups.map((group) => (
          <div key={group.label}>
            {!collapsed ? (
              <p className="mb-1.5 px-2 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                {group.label}
              </p>
            ) : null}
            <div className="space-y-1">
              {group.items.map(({ href, label, icon: Icon }) => {
                const active =
                  path === href || (href !== "/" && path.startsWith(`${href}/`));
                return (
                  <Link
                    key={href}
                    href={href}
                    title={collapsed ? label : undefined}
                    onClick={() => setOpen(false)}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                      collapsed ? "justify-center px-2" : "",
                      active
                        ? "border border-[#38bdf8]/30 bg-[#38bdf8]/15 text-[#38bdf8]"
                        : "border border-transparent text-slate-300 hover:bg-[#16243a] hover:text-white",
                    )}
                  >
                    <Icon className="size-4 shrink-0" />
                    {!collapsed ? <span className="truncate">{label}</span> : null}
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {!collapsed ? (
        demoMode ? (
          <div className="m-3 rounded-xl border border-amber-400/30 bg-amber-500/10 p-3 text-xs">
            <p className="font-semibold text-amber-300">Modo demonstração</p>
            <p className="mt-1 text-slate-300">
              Dados fictícios locais. Integrações reais desativadas.
            </p>
          </div>
        ) : (
          <div className="m-3 rounded-xl border border-emerald-400/30 bg-emerald-500/10 p-3 text-xs">
            <p className="font-semibold text-emerald-300">Operação ativa</p>
            <p className="mt-1 text-slate-300">
              Atlas Multiagente · Exa, Gemini, Neon e Telegram.
            </p>
          </div>
        )
      ) : null}
    </aside>
  );

  return (
    <div className="min-h-screen bg-[#f4f7fb] text-[#0b1324] dark:bg-[#090e19] dark:text-[#e6edf7]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-[#38bdf8] focus:px-4 focus:py-2 focus:text-[#090e19]"
      >
        Pular para o conteúdo
      </a>

      <div className="fixed inset-y-0 left-0 z-30 hidden lg:block">
        {sidebar}
      </div>

      <div
        className={cn(
          "min-w-0 transition-all duration-200",
          collapsed ? "lg:pl-[76px]" : "lg:pl-64",
        )}
      >
        <header className="sticky top-0 z-20 flex h-20 items-center gap-3 border-b border-[#d5dfec] bg-white/90 px-4 backdrop-blur dark:border-[#26364a] dark:bg-[#090e19]/90 md:px-7">
          <MobileSheet
            open={open}
            onOpenChange={setOpen}
            title="Atlas Command Center"
            trigger={
              <Button
                variant="ghost"
                size="icon"
                className="lg:hidden"
                aria-label="Abrir menu"
              >
                <Menu className="size-5" />
              </Button>
            }
          >
            <nav className="grid gap-1">
              {allNavItems.map(({ href, label, icon: Icon }) => (
                <Link
                  key={href}
                  href={href}
                  onClick={() => setOpen(false)}
                  aria-current={path.startsWith(href) ? "page" : undefined}
                  className={cn(
                    "flex min-h-11 items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium",
                    path.startsWith(href)
                      ? "bg-[#38bdf8]/15 text-[#0284c7] dark:text-[#38bdf8]"
                      : "hover:bg-slate-100 dark:hover:bg-[#16243a]",
                  )}
                >
                  <Icon className="size-5 shrink-0" />
                  {label}
                </Link>
              ))}
            </nav>
          </MobileSheet>

          <form
            className="relative min-w-0 max-w-md flex-1"
            onSubmit={(event) => {
              event.preventDefault();
              const trimmed = globalQuery.trim();
              router.push(
                trimmed
                  ? `/companies?q=${encodeURIComponent(trimmed)}`
                  : "/companies",
              );
            }}
          >
            <Search className="pointer-events-none absolute left-3 top-3.5 size-4 text-slate-400" />
            <Input
              className="pl-9"
              placeholder="Pesquisar empresas, domínios ou verticais…"
              aria-label="Pesquisa global"
              value={globalQuery}
              onChange={(event) => setGlobalQuery(event.target.value)}
            />
          </form>

          <div className="hidden items-center gap-2 rounded-lg border border-[#d5dfec] bg-[#eef3fa] px-3 py-1.5 text-xs dark:border-[#26364a] dark:bg-[#111c2e] xl:flex">
            <span
              className={cn(
                "size-2 rounded-full",
                demoMode ? "bg-amber-400" : "bg-emerald-400",
              )}
              aria-hidden="true"
            />
            <span className="font-medium">
              {demoMode ? "Demo local" : "Produção / Neon"}
            </span>
          </div>

          <div className="hidden text-right text-xs sm:block">
            <p className="font-semibold">Meta diária</p>
            <p className="text-slate-500 dark:text-slate-400">
              {reviewedToday} de 30 revisadas
            </p>
          </div>

          {user ? (
            <div
              className="hidden items-center gap-2 rounded-lg border border-[#d5dfec] px-2.5 py-1.5 text-xs dark:border-[#26364a] dark:bg-[#111c2e] md:flex"
              title={user.email}
            >
              <div className="max-w-[160px] truncate text-right">
                <p className="truncate font-medium">
                  {user.name || user.email}
                </p>
                {user.name ? (
                  <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                    {user.email}
                  </p>
                ) : null}
              </div>
            </div>
          ) : null}

          <Button
            variant="ghost"
            size="icon"
            aria-label="Alternar tema"
            title={
              resolvedTheme === "dark"
                ? "Mudar para tema claro"
                : "Mudar para tema escuro"
            }
            onClick={() =>
              setTheme(resolvedTheme === "dark" ? "light" : "dark")
            }
          >
            {resolvedTheme === "dark" ? (
              <Sun className="size-5 text-amber-300" />
            ) : (
              <Moon className="size-5 text-slate-700" />
            )}
          </Button>

          <Button
            variant="ghost"
            size="icon"
            aria-label="Sair"
            onClick={async () => {
              await fetch("/api/auth/logout", { method: "POST" });
              router.push("/login");
              router.refresh();
            }}
          >
            <LogOut className="size-5" />
          </Button>
        </header>

        <nav
          aria-label="Navegação rápida"
          className="mobile-nav fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-[#d5dfec] bg-white/95 px-1 pt-2 backdrop-blur dark:border-[#26364a] dark:bg-[#090e19]/95 lg:hidden"
        >
          {[
            { href: "/dashboard", label: "Início", icon: BarChart3 },
            { href: "/companies", label: "Empresas", icon: Building2 },
            { href: "/cyber-intel", label: "Cyber", icon: ShieldAlert },
            { href: "/rfp", label: "RFPs", icon: FileSearch },
            { href: "/agents", label: "Agentes", icon: Bot },
          ].map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              aria-current={path.startsWith(href) ? "page" : undefined}
              className={cn(
                "flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl text-[11px] font-semibold",
                path.startsWith(href)
                  ? "bg-[#38bdf8]/15 text-[#0284c7] dark:text-[#38bdf8]"
                  : "text-slate-600 dark:text-slate-400",
              )}
            >
              <Icon className="size-4" />
              {label}
            </Link>
          ))}
        </nav>

        <main id="main-content" className="min-w-0 p-4 pb-28 md:p-7 lg:pb-8">
          {children}
        </main>
      </div>
    </div>
  );
}
