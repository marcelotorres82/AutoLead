import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { productFitForCompany } from "@/lib/company-product-fit";
import type { Company } from "@/lib/domain";
import {
  akamaiProducts,
  GUARDICORE_MIN_SERVERS,
  WORKFORCE_MIN_EMPLOYEES_EXCLUSIVE,
  WORKFORCE_MIN_USERS,
  type ProductFitStatus,
} from "@/lib/product-fit";
import { safeExternalHref } from "@/lib/utils";

const statusLabel: Record<ProductFitStatus, string> = {
  CONFIRMED: "Confirmado",
  PENDING_QUALIFICATION: "Pendente de qualificação",
  INSUFFICIENT: "Insuficiente",
};

const statusClass: Record<ProductFitStatus, string> = {
  CONFIRMED:
    "border-emerald-400/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  PENDING_QUALIFICATION:
    "border-amber-400/40 bg-amber-500/15 text-amber-800 dark:text-amber-300",
  INSUFFICIENT:
    "border-rose-400/40 bg-rose-500/15 text-rose-700 dark:text-rose-300",
};

const rule: Record<(typeof akamaiProducts)[number], string> = {
  WAAP: "Aplicações web relevantes comprovadas",
  "API Security": "APIs relevantes comprovadas",
  Guardicore: `≥ ${GUARDICORE_MIN_SERVERS} servidores comprovados`,
  "Workforce Protector": `> ${WORKFORCE_MIN_EMPLOYEES_EXCLUSIVE} empregados e ≥ ${WORKFORCE_MIN_USERS} usuários comprovados`,
};

export function ProductFitPanel({
  company,
}: {
  company: Pick<
    Company,
    "evidenceDetails" | "purchaseFitScore" | "hasFinancialEvidence"
  >;
}) {
  const report = productFitForCompany(company);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm">Fit por produto Akamai</CardTitle>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Calculado só com fatos verificados e com URL. Dado ausente fica
          pendente, nunca vira zero.
        </p>
      </CardHeader>
      <CardContent className="space-y-3">
        {akamaiProducts.map((product) => {
          const result = report.products[product];
          // Guardicore e Workforce decidem por métricas: mostra a fonte de cada
          // número usado (decisivos primeiro), com URL e data.
          const refs = result.evidence.length
            ? result.evidence
            : [...result.metrics]
                .sort((a, b) => Number(b.decisive) - Number(a.decisive))
                .map((metric) => ({
                  claim: `"${metric.matchedText}" — ${metric.claim}`,
                  sourceUrl: metric.sourceUrl,
                  date: metric.date,
                }));
          return (
            <section
              key={product}
              aria-label={`Fit ${product}`}
              className="space-y-1 rounded-lg border p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="text-sm">{product}</strong>
                <Badge className={statusClass[result.status]}>
                  {statusLabel[result.status]}
                </Badge>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Critério: {rule[product]}
              </p>
              {result.reasons.map((reason) => (
                <p key={reason} className="text-xs">
                  • {reason}
                </p>
              ))}
              {refs.slice(0, 2).map((ref, index) => {
                const href = safeExternalHref(ref.sourceUrl);
                return (
                  <p
                    key={`${index}-${ref.sourceUrl}`}
                    className="text-[11px] text-slate-500 dark:text-slate-400"
                  >
                    {href ? (
                      <a
                        href={href}
                        target="_blank"
                        rel="noreferrer"
                        className="underline"
                      >
                        {ref.claim.slice(0, 110)}
                      </a>
                    ) : (
                      ref.claim.slice(0, 110)
                    )}
                    {ref.date ? ` · ${ref.date.slice(0, 10)}` : null}
                  </p>
                );
              })}
            </section>
          );
        })}
      </CardContent>
    </Card>
  );
}
