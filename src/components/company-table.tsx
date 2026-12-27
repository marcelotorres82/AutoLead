"use client";

import Link from "next/link";
import { QualificationPanel } from "@/components/qualification-panel";
import { MobileSheet } from "@/components/mobile-sheet";
import { useEffect, useMemo, useState } from "react";
import {
  Bookmark,
  Check,
  Download,
  ExternalLink,
  FileJson,
  Linkedin,
  Pause,
  RotateCcw,
  Trash2,
  UserSearch,
} from "lucide-react";
import { toast } from "sonner";
import { useDemoStore } from "@/components/demo-store";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  companyStatuses,
  solutions,
  verticalNames,
  verticalTaxonomy,
  type CompanyStatus,
  type Vertical,
} from "@/lib/domain";
import { scoreLabel } from "@/lib/evidence-intelligence";
import {
  parseProductFitFilter,
  productFitStatuses,
} from "@/lib/company-product-fit";
import {
  companyFiltersToSearchParams,
  defaultCompanyFilters,
  filterCompanies,
  isCompanyEligible,
  parseCompanyFilters,
  parseCompanySort,
  sortCompanies,
  type CompanyFilters,
  type CompanySort,
} from "@/lib/company-filters";
import { akamaiProducts } from "@/lib/product-fit";
import {
  buildCompaniesCsv,
  buildCompaniesJson,
  csvExportFilename,
  jsonExportFilename,
} from "@/lib/company-export";
import { safeExternalHref } from "@/lib/utils";

type SavedPreset = {
  name: string;
  filters: {
    query: string;
    vertical: string;
    subsegment: string;
    solution: string;
    status: string;
    state: string;
    qualification: string;
    minIcp: number;
    minOpp: number;
    minConf: number;
    sortBy: string;
    productFit?: string;
  };
};

const PRESETS_KEY = "atlas-company-filter-presets-v1";

export function CompanyTable() {
  const { companies, personas, demoMode, updateStatus, enqueueLeadResearch } =
    useDemoStore();
  const [query, setQuery] = useState("");
  const [vertical, setVertical] = useState("Todas");
  const [subsegment, setSubsegment] = useState("Todas");
  const [solution, setSolution] = useState("Todas");
  const [status, setStatus] = useState("Todos");
  const [stateFilter, setStateFilter] = useState("Todos");
  const [qualification, setQualification] = useState("all"); // all | READY | REVIEW
  const [productFit, setProductFit] = useState("all"); // all | Produto:STATUS
  const [minIcp, setMinIcp] = useState(0);
  const [minOpp, setMinOpp] = useState(0);
  const [minConf, setMinConf] = useState(0);
  const [sortBy, setSortBy] = useState<CompanySort>("icp");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [leadSearchPending, setLeadSearchPending] = useState(false);
  const [presets, setPresets] = useState<SavedPreset[]>([]);
  const [hydratedUrl, setHydratedUrl] = useState(false);

  // Hydrate filters from URL + localStorage presets once on mount
  useEffect(() => {
    const fromUrl = parseCompanyFilters(
      new URLSearchParams(window.location.search),
    );

    const d = defaultCompanyFilters;
    const timer = window.setTimeout(() => {
      // Só aplica o que veio na URL: não sobrescreve com o padrão uma edição
      // feita antes deste timer.
      if (fromUrl.query !== d.query) setQuery(fromUrl.query);
      if (fromUrl.vertical !== d.vertical) setVertical(fromUrl.vertical);
      if (fromUrl.subsegment !== d.subsegment)
        setSubsegment(fromUrl.subsegment);
      if (fromUrl.solution !== d.solution) setSolution(fromUrl.solution);
      if (fromUrl.status !== d.status) setStatus(fromUrl.status);
      if (fromUrl.state !== d.state) setStateFilter(fromUrl.state);
      if (fromUrl.qualification !== d.qualification)
        setQualification(fromUrl.qualification);
      if (fromUrl.productFit)
        setProductFit(
          `${fromUrl.productFit.product}:${fromUrl.productFit.status}`,
        );
      if (fromUrl.minIcp > 0) setMinIcp(fromUrl.minIcp);
      if (fromUrl.minOpportunity > 0) setMinOpp(fromUrl.minOpportunity);
      if (fromUrl.minConfidence > 0) setMinConf(fromUrl.minConfidence);

      try {
        const raw = localStorage.getItem(PRESETS_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) setPresets(parsed);
        }
      } catch {
        // Ignore corrupt local preset storage
      }
      setHydratedUrl(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const activeProductFit = useMemo(
    () => parseProductFitFilter(productFit),
    [productFit],
  );

  // Filtro único (mesmo módulo das rotas de exportação CSV/JSON).
  const currentFilters = useMemo<CompanyFilters>(
    () => ({
      query,
      vertical,
      subsegment,
      solution,
      status,
      state: stateFilter,
      qualification:
        qualification === "READY" || qualification === "REVIEW"
          ? qualification
          : "all",
      productFit: activeProductFit,
      minIcp,
      minOpportunity: minOpp,
      minConfidence: minConf,
    }),
    [
      query,
      vertical,
      subsegment,
      solution,
      status,
      stateFilter,
      qualification,
      activeProductFit,
      minIcp,
      minOpp,
      minConf,
    ],
  );

  // Sync non-sensitive filters back to URL
  useEffect(() => {
    if (!hydratedUrl) return;
    const qs = companyFiltersToSearchParams(currentFilters).toString();
    const nextUrl = qs
      ? `${window.location.pathname}?${qs}`
      : window.location.pathname;
    window.history.replaceState(null, "", nextUrl);
  }, [hydratedUrl, currentFilters]);

  const availableSubsegments = useMemo(() => {
    if (vertical !== "Todas" && vertical in verticalTaxonomy) {
      return verticalTaxonomy[vertical as Vertical];
    }
    return Object.values(verticalTaxonomy).flat();
  }, [vertical]);

  const availableStates = useMemo(
    () =>
      Array.from(
        new Set(
          companies
            .map((c) => c.state)
            .filter((s) => s && s !== "Não informado"),
        ),
      ).sort(),
    [companies],
  );

  const filtered = useMemo(() => {
    // Fit calculado só para quem passou pelos filtros mais baratos.
    const list = filterCompanies(companies, currentFilters, productFitStatuses);

    return sortCompanies(list, sortBy);
  }, [companies, currentFilters, sortBy]);

  const pageSize = 25;
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const visible = filtered.slice(
    (safePage - 1) * pageSize,
    safePage * pageSize,
  );

  const selectedCompanies = useMemo(
    () => companies.filter((company) => selected.has(company.id)),
    [companies, selected],
  );
  const canResearchLeads =
    selectedCompanies.length > 0 &&
    selectedCompanies.length <= 5 &&
    selectedCompanies.every(
      (company) => company.status === "Aprovada para pesquisar leads",
    );

  // Com seleção, exporta exatamente a seleção; sem seleção, os mesmos
  // filtros da tela (inclusive `qualification`).
  const exportQueryString = useMemo(() => {
    const params = selected.size
      ? new URLSearchParams({ ids: Array.from(selected).join(",") })
      : companyFiltersToSearchParams(currentFilters);
    // Mesma ordenação da tela no arquivo exportado.
    if (sortBy !== "icp") params.set("sort", sortBy);
    return params.toString();
  }, [selected, currentFilters, sortBy]);

  // Modo demonstração: status e personas alterados vivem só no navegador
  // (localStorage), e a rota do servidor exportaria os dados originais.
  // O arquivo é montado aqui, a partir do mesmo estado mostrado na tela.
  const exportLocally = (
    event: React.MouseEvent<HTMLAnchorElement>,
    format: "csv" | "json",
  ) => {
    if (!demoMode) return;
    event.preventDefault();
    const params = new URLSearchParams(exportQueryString);
    const [content, type, filename] =
      format === "csv"
        ? [
            buildCompaniesCsv(companies, params),
            "text/csv;charset=utf-8",
            csvExportFilename(),
          ]
        : [
            JSON.stringify(
              buildCompaniesJson({
                allCompanies: companies,
                personas,
                history: [],
                params,
                mode: "demo",
              }),
            ),
            "application/json",
            jsonExportFilename,
          ];
    const url = URL.createObjectURL(new Blob([content], { type }));
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const change = async (id: string, value: CompanyStatus) => {
    try {
      await updateStatus(id, value);
      toast.success(`Status alterado para ${value}`);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Falha ao atualizar status",
      );
    }
  };

  const resetFilters = () => {
    setQuery("");
    setVertical("Todas");
    setSubsegment("Todas");
    setSolution("Todas");
    setStatus("Todos");
    setStateFilter("Todos");
    setQualification("all");
    setProductFit("all");
    setMinIcp(0);
    setMinOpp(0);
    setMinConf(0);
    setSortBy("icp");
    setPage(1);
  };

  const saveCurrentPreset = () => {
    const name = window.prompt("Nome do filtro salvo:");
    if (!name?.trim()) return;
    const next: SavedPreset[] = [
      {
        name: name.trim().slice(0, 40),
        filters: {
          query,
          vertical,
          subsegment,
          solution,
          status,
          state: stateFilter,
          qualification,
          minIcp,
          minOpp,
          minConf,
          sortBy,
          productFit,
        },
      },
      ...presets.filter((p) => p.name !== name.trim()),
    ].slice(0, 6);
    setPresets(next);
    localStorage.setItem(PRESETS_KEY, JSON.stringify(next));
    toast.success("Filtro salvo localmente");
  };

  const selectClass =
    "h-11 rounded-lg border border-[#d5dfec] bg-white px-3 text-sm text-slate-900 dark:border-[#26364a] dark:bg-[#090e19] dark:text-[#e6edf7]";

  const filterControls = (
    <div className="mb-4 space-y-3 rounded-xl border border-[#d5dfec] bg-white p-4 dark:border-[#26364a] dark:bg-[#111c2e]">
      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
        <Input
          aria-label="Filtrar por nome ou domínio"
          placeholder="Filtrar por nome ou domínio"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setPage(1);
          }}
        />
        <select
          aria-label="Filtrar vertical"
          className={selectClass}
          value={vertical}
          onChange={(e) => {
            setVertical(e.target.value);
            setSubsegment("Todas");
            setPage(1);
          }}
        >
          <option value="Todas">Todas as verticais (9)</option>
          {verticalNames.map((v) => (
            <option key={v} value={v}>
              {v}
            </option>
          ))}
        </select>
        <select
          aria-label="Filtrar subvertical"
          className={selectClass}
          value={subsegment}
          onChange={(e) => {
            setSubsegment(e.target.value);
            setPage(1);
          }}
        >
          <option value="Todas">Todas as subverticais</option>
          {availableSubsegments.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <select
          aria-label="Filtrar solução"
          className={selectClass}
          value={solution}
          onChange={(e) => {
            setSolution(e.target.value);
            setPage(1);
          }}
        >
          <option value="Todas">Todas as soluções</option>
          {solutions.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>

      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
        <select
          aria-label="Filtrar status"
          className={selectClass}
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
        >
          <option value="Todos">Todos os status</option>
          {companyStatuses.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <select
          aria-label="Filtrar elegibilidade ICP"
          className={selectClass}
          value={qualification}
          onChange={(e) => {
            setQualification(e.target.value);
            setPage(1);
          }}
        >
          <option value="all">Todas (elegíveis + revisão)</option>
          <option value="READY">Somente elegíveis (ICP ≥ 50 + gate)</option>
          <option value="REVIEW">
            Fila de revisão (&lt; 50 ou s/ evid. fin.)
          </option>
        </select>
        <select
          aria-label="Filtrar fit por produto Akamai"
          className={selectClass}
          value={productFit}
          onChange={(e) => {
            setProductFit(e.target.value);
            setPage(1);
          }}
        >
          <option value="all">Fit por produto: todos</option>
          {akamaiProducts.map((product) => (
            <optgroup key={product} label={product}>
              <option value={`${product}:CONFIRMED`}>
                {product}: confirmado
              </option>
              <option value={`${product}:OPEN`}>
                {product}: confirmado ou pendente
              </option>
              <option value={`${product}:PENDING_QUALIFICATION`}>
                {product}: pendente de qualificação
              </option>
              <option value={`${product}:INSUFFICIENT`}>
                {product}: insuficiente
              </option>
            </optgroup>
          ))}
        </select>
        <select
          aria-label="Filtrar estado"
          className={selectClass}
          value={stateFilter}
          onChange={(e) => {
            setStateFilter(e.target.value);
            setPage(1);
          }}
        >
          <option value="Todos">Todos os estados (UF)</option>
          {availableStates.map((uf) => (
            <option key={uf} value={uf}>
              {uf}
            </option>
          ))}
        </select>
        <select
          aria-label="Ordenar por"
          className={selectClass}
          value={sortBy}
          onChange={(e) => setSortBy(parseCompanySort(e.target.value))}
        >
          <option value="icp">Ordenar: ICP (maior primeiro)</option>
          <option value="opportunity">Ordenar: Opportunity</option>
          <option value="confidence">Ordenar: Confidence</option>
          <option value="date">Ordenar: Mais recentes</option>
          <option value="name">Ordenar: Nome A–Z</option>
        </select>
        <div className="flex min-w-0 items-center gap-3 text-xs">
          <label className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="truncate">ICP mín: {minIcp}</span>
            <input
              type="range"
              min="0"
              max="100"
              value={minIcp}
              onChange={(e) => {
                setMinIcp(Number(e.target.value));
                setPage(1);
              }}
              className="w-full min-w-0 accent-[#38bdf8]"
            />
          </label>
          <label className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="truncate">Opp mín: {minOpp}</span>
            <input
              type="range"
              min="0"
              max="100"
              value={minOpp}
              onChange={(e) => {
                setMinOpp(Number(e.target.value));
                setPage(1);
              }}
              className="w-full min-w-0 accent-[#38bdf8]"
            />
          </label>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#d5dfec] pt-3 dark:border-[#26364a]">
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={saveCurrentPreset}>
            <Bookmark className="size-3.5" />
            Salvar filtro
          </Button>
          <Button size="sm" variant="ghost" onClick={resetFilters}>
            <RotateCcw className="size-3.5" />
            Limpar
          </Button>
          {presets.map((preset) => (
            <Button
              key={preset.name}
              size="sm"
              variant="outline"
              onClick={() => {
                setQuery(preset.filters.query);
                setVertical(preset.filters.vertical);
                setSubsegment(preset.filters.subsegment);
                setSolution(preset.filters.solution);
                setStatus(preset.filters.status);
                setStateFilter(preset.filters.state);
                setQualification(
                  preset.filters.qualification === "READY" ||
                    preset.filters.qualification === "REVIEW"
                    ? preset.filters.qualification
                    : "all",
                );
                {
                  const fit = parseProductFitFilter(preset.filters.productFit);
                  setProductFit(fit ? `${fit.product}:${fit.status}` : "all");
                }
                setMinIcp(preset.filters.minIcp);
                setMinOpp(preset.filters.minOpp);
                setMinConf(preset.filters.minConf);
                setSortBy(parseCompanySort(preset.filters.sortBy));
                setPage(1);
              }}
            >
              {preset.name}
            </Button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button asChild size="sm" variant="outline">
            <a
              href={`/api/export/csv${exportQueryString ? `?${exportQueryString}` : ""}`}
              onClick={(event) => exportLocally(event, "csv")}
            >
              <Download className="size-4" />
              {selected.size ? `CSV (${selected.size})` : "CSV filtrado"}
            </a>
          </Button>
          <Button asChild size="sm" variant="outline">
            <a
              href={`/api/export/json${exportQueryString ? `?${exportQueryString}` : ""}`}
              onClick={(event) => exportLocally(event, "json")}
            >
              <FileJson className="size-4" />
              JSON
            </a>
          </Button>
          <Button
            size="sm"
            disabled={!canResearchLeads || leadSearchPending}
            title={
              selectedCompanies.length > 5
                ? "Selecione no máximo 5 empresas"
                : selectedCompanies.some(
                      (company) =>
                        company.status !== "Aprovada para pesquisar leads",
                    )
                  ? "Aprove todas as empresas selecionadas antes da pesquisa"
                  : "Pesquisar decisores nas empresas selecionadas"
            }
            onClick={async () => {
              const confirmed = window.confirm(
                `Pesquisar leads em ${selectedCompanies.length} empresa${selectedCompanies.length === 1 ? "" : "s"}? Serão feitas até 5 buscas por empresa, dentro da quota diária.`,
              );
              if (!confirmed) return;
              setLeadSearchPending(true);
              try {
                const runs = await enqueueLeadResearch(
                  selectedCompanies.map((company) => company.id),
                );
                toast.success(
                  `${runs.length} pesquisa${runs.length === 1 ? "" : "s"} de leads iniciada${runs.length === 1 ? "" : "s"}`,
                );
                const notStarted = selectedCompanies.length - runs.length;
                if (notStarted > 0)
                  toast.warning(
                    `${notStarted} não iniciada${notStarted === 1 ? "" : "s"}. Confira a quota diária em Agentes e tente de novo.`,
                  );
                setSelected(new Set());
              } catch (error) {
                toast.error(
                  error instanceof Error
                    ? error.message
                    : "Falha ao iniciar pesquisa de leads",
                );
              } finally {
                setLeadSearchPending(false);
              }
            }}
          >
            <UserSearch className="size-4" />
            Leads
          </Button>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <div className="hidden md:block">{filterControls}</div>
      <div className="mb-4 flex items-center justify-between md:hidden">
        <p className="text-sm font-medium">
          {filtered.length} contas · {selected.size} selecionadas
        </p>
        <MobileSheet
          title="Filtrar empresas"
          trigger={<Button variant="outline">Filtros e ações</Button>}
        >
          {filterControls}
        </MobileSheet>
      </div>

      <div className="overflow-x-auto rounded-xl border border-[#d5dfec] bg-white dark:border-[#26364a] dark:bg-[#111c2e]">
        <div className="grid gap-4 p-3 md:hidden">
          {visible.map((c) => {
            const eligible = isCompanyEligible(c);
            return (
              <article
                key={c.id}
                className="min-w-0 rounded-2xl border border-[#d5dfec] bg-[#f4f7fb] p-4 dark:border-[#26364a] dark:bg-[#090e19]"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <Link
                      href={`/companies/${c.id}`}
                      className="inline-flex min-h-11 items-center break-words text-lg font-bold text-[#0284c7] dark:text-[#38bdf8]"
                    >
                      {c.name}
                    </Link>
                    <p className="break-all text-xs text-slate-600 dark:text-slate-400">
                      {c.domain} · {c.city}/{c.state}
                    </p>
                  </div>
                  <label className="flex min-h-11 min-w-11 items-center justify-center">
                    <span className="sr-only">
                      Selecionar no cartão {c.name}
                    </span>
                    <input
                      type="checkbox"
                      checked={selected.has(c.id)}
                      disabled={!selected.has(c.id) && selected.size >= 100}
                      onChange={(event) =>
                        setSelected((current) => {
                          const next = new Set(current);
                          if (event.target.checked) next.add(c.id);
                          else next.delete(c.id);
                          return next;
                        })
                      }
                    />
                  </label>
                </div>
                <div className="my-3 flex flex-wrap gap-2">
                  <Badge>{c.solution}</Badge>
                  <Badge
                    className={
                      eligible
                        ? "border-emerald-400/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                        : "border-amber-400/40 bg-amber-500/15 text-amber-800 dark:text-amber-300"
                    }
                  >
                    ICP {c.purchaseFitScore ?? "Pendente"} ·{" "}
                    {eligible ? "Elegível" : "Revisão"}
                  </Badge>
                  <Badge>{c.status}</Badge>
                </div>
                <p className="mb-3 text-sm text-slate-700 dark:text-slate-300">
                  {c.description}
                </p>
                <QualificationPanel report={c.qualification} compact />
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    onClick={() => change(c.id, "Pausada")}
                  >
                    Pausar
                  </Button>
                  <Button asChild>
                    <Link href={`/companies/${c.id}`}>Abrir perfil</Link>
                  </Button>
                </div>
              </article>
            );
          })}
        </div>

        <table className="hidden w-full min-w-[1380px] text-left text-sm md:table">
          <thead className="border-b border-[#d5dfec] bg-[#eef3fa] text-xs uppercase whitespace-nowrap text-slate-600 dark:border-[#26364a] dark:bg-[#16243a] dark:text-slate-300">
            <tr>
              <th className="p-4">
                <input
                  type="checkbox"
                  aria-label="Selecionar empresas filtradas"
                  checked={
                    visible.length > 0 &&
                    visible.every((c) => selected.has(c.id))
                  }
                  onChange={(event) =>
                    setSelected((current) => {
                      const next = new Set(current);
                      for (const company of visible) {
                        if (event.target.checked) {
                          if (next.size < 100) next.add(company.id);
                        } else {
                          next.delete(company.id);
                        }
                      }
                      return next;
                    })
                  }
                />
              </th>
              <th className="p-4">Empresa</th>
              <th className="p-4">Vertical / Subvertical</th>
              <th className="p-4">LinkedIn</th>
              <th className="p-4">Solução</th>
              <th className="p-4">ICP (50+)</th>
              <th className="p-4">Opportunity</th>
              <th className="p-4">Confidence</th>
              <th className="p-4">WAAP / API / GC</th>
              <th className="p-4">Status</th>
              <th className="p-4 text-right">Ações rápidas</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((c) => {
              const eligible = isCompanyEligible(c);
              return (
                <tr
                  key={c.id}
                  className="border-b border-[#d5dfec] last:border-0 hover:bg-slate-50 dark:border-[#26364a] dark:hover:bg-[#16243a]/60"
                >
                  <td className="p-4">
                    <input
                      type="checkbox"
                      aria-label={`Selecionar ${c.name}`}
                      checked={selected.has(c.id)}
                      disabled={!selected.has(c.id) && selected.size >= 100}
                      onChange={(event) =>
                        setSelected((current) => {
                          const next = new Set(current);
                          if (event.target.checked) next.add(c.id);
                          else next.delete(c.id);
                          return next;
                        })
                      }
                    />
                  </td>
                  <td className="p-4">
                    <Link
                      href={`/companies/${c.id}`}
                      className="font-semibold hover:text-[#38bdf8]"
                    >
                      {c.name}
                    </Link>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {c.domain} · {c.city}/{c.state}
                    </p>
                  </td>
                  <td className="p-4">
                    <span className="font-medium">{c.vertical}</span>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      {c.subsegment}
                    </p>
                  </td>
                  <td className="p-4">
                    {safeExternalHref(c.linkedinUrl) ? (
                      <a
                        className="inline-flex items-center gap-1 font-medium text-[#0284c7] hover:underline dark:text-[#38bdf8]"
                        href={safeExternalHref(c.linkedinUrl)!}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <Linkedin className="size-4" />
                        Perfil
                      </a>
                    ) : (
                      <span className="text-xs text-slate-400">
                        Não encontrado
                      </span>
                    )}
                  </td>
                  <td className="p-4">
                    <Badge>{c.solution}</Badge>
                  </td>
                  <td className="p-4">
                    <div className="flex flex-col gap-1">
                      <Badge
                        className={
                          eligible
                            ? "w-fit border-emerald-400/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                            : "w-fit border-amber-400/40 bg-amber-500/15 text-amber-800 dark:text-amber-300"
                        }
                      >
                        {c.purchaseFitScore !== null &&
                        c.purchaseFitScore !== undefined
                          ? `${c.purchaseFitScore}/100`
                          : "Pendente"}
                      </Badge>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        {eligible
                          ? "Elegível"
                          : c.hasFinancialEvidence === false
                            ? "Fila revisão (s/ evid. fin.)"
                            : "Fila revisão"}
                      </span>
                    </div>
                  </td>
                  <td className="p-4">
                    <strong>{c.opportunityScore ?? c.score}</strong>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {scoreLabel(c.opportunityScore ?? c.score)}
                    </p>
                  </td>
                  <td className="p-4">
                    <strong>{c.confidenceScore ?? 0}</strong>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {scoreLabel(c.confidenceScore ?? 0)}
                    </p>
                  </td>
                  <td className="p-4 text-xs tabular-nums">
                    {c.waapScore} / {c.apiScore} / {c.guardicoreScore}
                  </td>
                  <td className="p-4">
                    <Badge>{c.status}</Badge>
                  </td>
                  <td className="p-4">
                    <div className="flex justify-end gap-1">
                      <Button
                        title="Aprovar"
                        aria-label={`Aprovar ${c.name}`}
                        size="icon"
                        variant="ghost"
                        onClick={() =>
                          change(c.id, "Aprovada para pesquisar leads")
                        }
                      >
                        <Check className="size-4 text-emerald-500" />
                      </Button>
                      <Button
                        title="Pausar"
                        aria-label={`Pausar ${c.name}`}
                        size="icon"
                        variant="ghost"
                        onClick={() => change(c.id, "Pausada")}
                      >
                        <Pause className="size-4 text-amber-500" />
                      </Button>
                      <Button
                        title="Descartar"
                        aria-label={`Descartar ${c.name}`}
                        size="icon"
                        variant="ghost"
                        onClick={() =>
                          confirm("Confirmar descarte desta empresa?") &&
                          change(c.id, "Descartada")
                        }
                      >
                        <Trash2 className="size-4 text-red-500" />
                      </Button>
                      <Button asChild size="icon" variant="ghost">
                        <Link
                          href={`/companies/${c.id}`}
                          aria-label={`Abrir ${c.name}`}
                        >
                          <ExternalLink className="size-4" />
                        </Link>
                      </Button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>

        {!filtered.length ? (
          <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            Nenhuma empresa corresponde aos filtros. Não há evidência suficiente
            para apresentar uma conta qualificada.
          </div>
        ) : null}

        {filtered.length > pageSize ? (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#d5dfec] p-4 text-sm dark:border-[#26364a]">
            <span className="text-slate-500 dark:text-slate-400">
              {filtered.length} empresas · página {safePage} de {pageCount}
            </span>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={safePage === 1}
                onClick={() => setPage((current) => Math.max(1, current - 1))}
              >
                Anterior
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={safePage === pageCount}
                onClick={() =>
                  setPage((current) => Math.min(pageCount, current + 1))
                }
              >
                Próxima
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </>
  );
}
