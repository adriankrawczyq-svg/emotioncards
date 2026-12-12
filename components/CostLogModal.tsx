import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Image as ImageIcon,
  Layers,
  Lock,
  MessageSquareText,
  Receipt,
  RefreshCw,
  Users,
  X,
  XCircle,
} from "lucide-react";

const ADMIN_PASSWORD_STORAGE_KEY = "costs_admin_password";

interface TokenUsageSummary {
  promptTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  imageOutputTokens: number;
  totalTokens: number;
}

interface CostLogEntry {
  id: string;
  timestamp: string;
  datePl: string;
  operation: "questions" | "image";
  model: string;
  cardName: string;
  status: "success" | "error";
  httpStatus: number;
  tokens: TokenUsageSummary;
  costUsd: number;
  costPln: number;
  errorMessage?: string;
}

interface CostLogSummary {
  todayDatePl: string;
  currentMonthPl: string;
  dailyLimitPln: number;
  usdToPlnRate: number;
  todayCostPln: number;
  todayCostUsd: number;
  todayCalls: number;
  todaySuccessCount: number;
  todayErrorCount: number;
  monthCostPln: number;
  monthCostUsd: number;
  monthCalls: number;
  monthSuccessCount: number;
  monthErrorCount: number;
  totalCostPln: number;
  totalCostUsd: number;
  totalCalls: number;
  totalSuccessCount: number;
  totalErrorCount: number;
  imageCallsCount: number;
  imageSuccessCount: number;
  imageCostPln: number;
  questionCallsCount: number;
  questionCostPln: number;
  visitsToday: number;
  visitsMonth: number;
  visitsTotal: number;
  startsToday: number;
  startsMonth: number;
  startsTotal: number;
  cardsDrawnToday: number;
  cardsDrawnMonth: number;
  cardsDrawnTotal: number;
}

interface CostLogModalProps {
  isOpen: boolean;
  onClose: () => void;
}

type FilterMode = "all" | "success" | "error";

function formatPln(value: number, decimals = 2): string {
  return `${value.toFixed(decimals).replace(".", ",")} zł`;
}

function formatUsd(value: number): string {
  return `$${value.toFixed(4)}`;
}

function formatTimestampPl(iso: string): string {
  try {
    return new Intl.DateTimeFormat("pl-PL", {
      timeZone: "Europe/Warsaw",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function escapeCsvCell(value: string | number): string {
  const str = String(value ?? "");
  if (/[",\n;]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export const CostLogModal: React.FC<CostLogModalProps> = ({ isOpen, onClose }) => {
  const [summary, setSummary] = useState<CostLogSummary | null>(null);
  const [entries, setEntries] = useState<CostLogEntry[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterMode>("all");
  const [adminPassword, setAdminPassword] = useState<string>("");
  const [passwordInput, setPasswordInput] = useState<string>("");

  const fetchLogs = useCallback(async (passwordToUse: string) => {
    const trimmed = passwordToUse.trim();
    if (!trimmed) return;

    setIsLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/costs?limit=250", {
        headers: {
          "x-admin-password": trimmed,
        },
      });
      let data: { summary?: CostLogSummary; entries?: CostLogEntry[]; error?: string } | null = null;
      try {
        data = await response.json();
      } catch {
        data = null;
      }

      if (response.status === 401) {
        try {
          sessionStorage.removeItem(ADMIN_PASSWORD_STORAGE_KEY);
        } catch {
          // Ignore sessionStorage errors
        }
        setAdminPassword("");
        setSummary(null);
        setEntries([]);
        setError("Złe hasło");
        return;
      }

      if (!response.ok || !data?.summary) {
        throw new Error(data?.error || "Nie udało się pobrać logów kosztów.");
      }

      try {
        sessionStorage.setItem(ADMIN_PASSWORD_STORAGE_KEY, trimmed);
      } catch {
        // Ignore sessionStorage errors
      }
      setAdminPassword(trimmed);
      setSummary(data.summary);
      setEntries(Array.isArray(data.entries) ? data.entries : []);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Błąd połączenia z serwerem.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    let stored = "";
    try {
      stored = sessionStorage.getItem(ADMIN_PASSWORD_STORAGE_KEY) || "";
    } catch {
      stored = "";
    }
    if (stored) {
      setAdminPassword(stored);
      fetchLogs(stored);
    } else {
      setAdminPassword("");
      setSummary(null);
      setEntries([]);
      setError(null);
    }
  }, [isOpen, fetchLogs]);

  const handlePasswordSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordInput.trim() || isLoading) return;
    fetchLogs(passwordInput);
  };

  const handleLock = () => {
    try {
      sessionStorage.removeItem(ADMIN_PASSWORD_STORAGE_KEY);
    } catch {
      // Ignore sessionStorage errors
    }
    setAdminPassword("");
    setPasswordInput("");
    setSummary(null);
    setEntries([]);
    setError(null);
  };

  const filteredEntries = useMemo(() => {
    if (filter === "all") return entries;
    return entries.filter((entry) => entry.status === filter);
  }, [entries, filter]);

  const handleExportCsv = () => {
    if (entries.length === 0) return;
    const headers = [
      "Data_PL",
      "Operacja",
      "Model",
      "Karta",
      "Status",
      "Kod_HTTP",
      "Tokeny_wejscie",
      "Tokeny_wyjscie",
      "Tokeny_myslenie",
      "Tokeny_obraz",
      "Koszt_USD",
      "Koszt_PLN",
      "Komunikat_bledu",
    ];
    const rows = entries.map((e) =>
      [
        formatTimestampPl(e.timestamp),
        e.operation === "image" ? "Obraz karty" : "Pytania AI",
        e.model,
        e.cardName,
        e.status === "success" ? "OK" : "Błąd",
        e.httpStatus,
        e.tokens.promptTokens,
        e.tokens.outputTokens,
        e.tokens.thinkingTokens,
        e.tokens.imageOutputTokens,
        e.costUsd.toFixed(6),
        e.costPln.toFixed(6),
        e.errorMessage || "",
      ]
        .map(escapeCsvCell)
        .join(";")
    );

    const csv = `\uFEFF${headers.join(";")}\n${rows.join("\n")}`;
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `rejestr-kosztow-${summary?.todayDatePl || "log"}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  if (!isOpen) return null;

  const dailyPct = summary
    ? Math.min(100, (summary.todayCostPln / summary.dailyLimitPln) * 100)
    : 0;
  const isNearOrOverLimit = summary
    ? summary.todayCostPln >= summary.dailyLimitPln * 0.8
    : false;
  const isAuthenticated = Boolean(adminPassword && summary);

  return (
    <div
      className="fixed inset-0 z-[80] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[90vh] bg-[#0f1513] border border-[#2a3832] rounded-2xl shadow-2xl flex flex-col overflow-hidden text-stone-200"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 bg-[#141d1a] border-b border-[#2a3832] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-[#1c2622] border border-[#2a3832] text-amber-500">
              <Receipt className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-serif text-lg font-bold text-stone-100">
                Rejestr Kosztów i Zapytań AI
              </h2>
              <p className="text-xs text-stone-400">
                Szczegółowy log wywołań modeli Gemini, tokenów i błędów limitów
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {isAuthenticated && (
              <>
                <button
                  onClick={() => fetchLogs(adminPassword)}
                  disabled={isLoading}
                  className="p-2 rounded-lg bg-[#1c2622] hover:bg-[#2a3832] border border-[#2a3832] text-stone-300 transition-colors disabled:opacity-50"
                  title="Odśwież logi"
                >
                  <RefreshCw className={`w-4 h-4 ${isLoading ? "animate-spin" : ""}`} />
                </button>
                <button
                  onClick={handleExportCsv}
                  disabled={entries.length === 0}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#1c2622] hover:bg-[#2a3832] border border-[#2a3832] text-xs font-medium text-stone-300 transition-colors disabled:opacity-40"
                  title="Pobierz plik CSV"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">CSV</span>
                </button>
                <button
                  onClick={handleLock}
                  className="p-2 rounded-lg bg-[#1c2622] hover:bg-[#2a3832] border border-[#2a3832] text-stone-300 transition-colors"
                  title="Zablokuj dostęp"
                >
                  <Lock className="w-4 h-4" />
                </button>
              </>
            )}
            <button
              onClick={onClose}
              className="p-2 rounded-lg text-stone-400 hover:text-white hover:bg-[#1c2622] transition-colors"
              title="Zamknij"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="p-6 overflow-y-auto space-y-6 flex-1">
          {error && (
            <div className="bg-red-950/60 border border-red-800 text-red-200 p-4 rounded-xl flex items-center gap-3 text-sm">
              <AlertTriangle className="w-5 h-5 text-red-400 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {!isAuthenticated && (
            <form
              onSubmit={handlePasswordSubmit}
              className="max-w-sm mx-auto my-8 bg-[#1c2622] border border-[#2a3832] rounded-2xl p-6 space-y-4"
            >
              <div className="flex items-center gap-2.5 text-stone-100">
                <Lock className="w-5 h-5 text-amber-500" />
                <h3 className="font-serif text-base font-semibold">Dostęp chroniony</h3>
              </div>
              <p className="text-xs text-stone-400 leading-relaxed">
                Podaj hasło administratora, aby odczytać rejestr kosztów i statystyki wejść.
              </p>
              <input
                type="password"
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                placeholder="Hasło administratora"
                autoFocus
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0f1513] border border-[#2a3832] text-sm text-stone-100 placeholder-stone-500 focus:outline-none focus:border-amber-500/70"
              />
              <button
                type="submit"
                disabled={isLoading || !passwordInput.trim()}
                className="w-full py-2.5 px-4 rounded-lg bg-red-900 hover:bg-red-800 disabled:opacity-50 text-stone-100 text-sm font-medium transition-colors"
              >
                {isLoading ? "Sprawdzanie..." : "Odblokuj"}
              </button>
            </form>
          )}

          {isAuthenticated && summary && (
            <>
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="bg-[#1c2622] border border-[#2a3832] rounded-xl p-4 space-y-2">
                  <div className="flex items-center justify-between text-xs text-stone-400">
                    <span>Dzisiaj ({summary.todayDatePl})</span>
                    <span className={isNearOrOverLimit ? "text-red-400 font-semibold" : "text-amber-500"}>
                      Limit {formatPln(summary.dailyLimitPln, 0)}
                    </span>
                  </div>
                  <div className="text-2xl font-serif font-bold text-stone-100">
                    {formatPln(summary.todayCostPln)}
                  </div>
                  <div className="w-full h-1.5 bg-[#0f1513] rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all ${
                        summary.todayCostPln >= summary.dailyLimitPln
                          ? "bg-red-600"
                          : isNearOrOverLimit
                          ? "bg-amber-500"
                          : "bg-emerald-600"
                      }`}
                      style={{ width: `${dailyPct}%` }}
                    />
                  </div>
                  <div className="text-[11px] text-stone-400 flex justify-between">
                    <span>OK: {summary.todaySuccessCount}</span>
                    <span className={summary.todayErrorCount > 0 ? "text-red-400" : ""}>
                      Błędy: {summary.todayErrorCount}
                    </span>
                  </div>
                </div>

                <div className="bg-[#1c2622] border border-[#2a3832] rounded-xl p-4 space-y-2">
                  <div className="flex items-center justify-between text-xs text-stone-400">
                    <span>Ten miesiąc ({summary.currentMonthPl})</span>
                    <span className="text-stone-400">{formatUsd(summary.monthCostUsd)}</span>
                  </div>
                  <div className="text-2xl font-serif font-bold text-stone-100">
                    {formatPln(summary.monthCostPln)}
                  </div>
                  <div className="text-[11px] text-stone-400 flex justify-between pt-2">
                    <span>Wywołania: {summary.monthCalls} (OK: {summary.monthSuccessCount})</span>
                    <span className={summary.monthErrorCount > 0 ? "text-red-400" : ""}>
                      Błędy: {summary.monthErrorCount}
                    </span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="bg-[#1c2622] border border-[#2a3832] rounded-xl p-4 space-y-1.5">
                  <div className="flex items-center gap-1.5 text-xs text-stone-400">
                    <ImageIcon className="w-3.5 h-3.5 text-amber-500" />
                    <span>Obrazy kart</span>
                  </div>
                  <div className="text-xl font-serif font-bold text-stone-100">
                    {formatPln(summary.imageCostPln)}
                  </div>
                  <p className="text-[11px] text-stone-400">
                    Wywołania: {summary.imageCallsCount} • gemini-2.5-flash-image
                  </p>
                </div>

                <div className="bg-[#1c2622] border border-[#2a3832] rounded-xl p-4 space-y-1.5">
                  <div className="flex items-center gap-1.5 text-xs text-stone-400">
                    <MessageSquareText className="w-3.5 h-3.5 text-amber-500" />
                    <span>Pytania AI</span>
                  </div>
                  <div className="text-xl font-serif font-bold text-stone-100">
                    {formatPln(summary.questionCostPln)}
                  </div>
                  <p className="text-[11px] text-stone-400">
                    Wywołania: {summary.questionCallsCount} • gemini-3.5-flash
                  </p>
                </div>

                <div className="bg-[#1c2622] border border-[#2a3832] rounded-xl p-4 space-y-1.5">
                  <div className="text-xs text-stone-400">Łącznie w rejestrze</div>
                  <div className="text-xl font-serif font-bold text-stone-100">
                    {formatPln(summary.totalCostPln)}
                  </div>
                  <p className="text-[11px] text-stone-400">
                    {formatUsd(summary.totalCostUsd)} • {summary.totalCalls} zapytań ({summary.totalErrorCount} błędów)
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="bg-[#1c2622] border border-[#2a3832] rounded-xl p-4 space-y-1.5">
                  <div className="flex items-center gap-1.5 text-xs text-stone-400">
                    <Users className="w-3.5 h-3.5 text-amber-500" />
                    <span>Ile osób weszło</span>
                  </div>
                  <div className="text-xl font-serif font-bold text-stone-100">
                    {summary.visitsTotal} wejść <span className="text-sm font-normal text-stone-400">({summary.startsTotal} zaczęło)</span>
                  </div>
                  <p className="text-[11px] text-stone-400">
                    Dzisiaj: {summary.visitsToday} ({summary.startsToday} zaczęło) • Ten miesiąc: {summary.visitsMonth} ({summary.startsMonth} zaczęło)
                  </p>
                </div>

                <div className="bg-[#1c2622] border border-[#2a3832] rounded-xl p-4 space-y-1.5">
                  <div className="flex items-center gap-1.5 text-xs text-stone-400">
                    <Layers className="w-3.5 h-3.5 text-amber-500" />
                    <span>Wylosowane karty i obrazy</span>
                  </div>
                  <div className="text-xl font-serif font-bold text-stone-100">
                    {summary.cardsDrawnTotal} kart <span className="text-sm font-normal text-stone-400">({summary.imageSuccessCount} obrazów OK)</span>
                  </div>
                  <p className="text-[11px] text-stone-400">
                    Dzisiaj: {summary.cardsDrawnToday} • Ten miesiąc: {summary.cardsDrawnMonth}
                  </p>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              {(["all", "success", "error"] as FilterMode[]).map((mode) => (
                <button
                  key={mode}
                  onClick={() => setFilter(mode)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                    filter === mode
                      ? "bg-red-900/60 border-red-700 text-stone-100"
                      : "bg-[#1c2622] border-[#2a3832] text-stone-400 hover:text-stone-200"
                  }`}
                >
                  {mode === "all"
                    ? `Wszystkie (${entries.length})`
                    : mode === "success"
                    ? `Udane (${entries.filter((e) => e.status === "success").length})`
                    : `Błędy (${entries.filter((e) => e.status === "error").length})`}
                </button>
              ))}
            </div>

            {summary && (
              <span className="text-[11px] text-stone-500">
                Szacunek wg tokenów (kurs 1 USD = {summary.usdToPlnRate.toFixed(2).replace(".", ",")} zł)
              </span>
            )}
          </div>

          {filteredEntries.length === 0 ? (
            <div className="bg-[#1c2622]/50 border border-dashed border-[#2a3832] rounded-xl p-10 text-center text-stone-500 text-sm">
              {isLoading
                ? "Wczytywanie rejestru kosztów..."
                : "Brak zapisanych wpisów w rejestrze. Wylosuj kartę, aby zapisać pierwsze wywołanie."}
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredEntries.map((entry) => (
                <div
                  key={entry.id}
                  className={`p-4 rounded-xl border transition-colors ${
                    entry.status === "error"
                      ? "bg-red-950/25 border-red-900/50"
                      : "bg-[#1c2622] border-[#2a3832]"
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-start gap-3">
                      {entry.status === "success" ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                      ) : (
                        <XCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                      )}
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-serif font-semibold text-stone-100 text-sm">
                            {entry.cardName}
                          </span>
                          <span className="text-[11px] px-2 py-0.5 rounded bg-[#0f1513] border border-[#2a3832] text-amber-400">
                            {entry.operation === "image" ? "Obraz karty" : "Pytania AI"}
                          </span>
                          <span className="text-[11px] text-stone-500 font-mono">
                            {entry.model}
                          </span>
                        </div>
                        <div className="text-xs text-stone-400">
                          {formatTimestampPl(entry.timestamp)}
                          {entry.status === "success" && (
                            <span className="ml-2 text-stone-500">
                              • tokeny: we {entry.tokens.promptTokens} / wy {entry.tokens.outputTokens}
                              {entry.tokens.thinkingTokens > 0
                                ? ` / myśl ${entry.tokens.thinkingTokens}`
                                : ""}
                              {entry.tokens.imageOutputTokens > 0
                                ? ` / obraz ${entry.tokens.imageOutputTokens}`
                                : ""}
                            </span>
                          )}
                        </div>
                        {entry.errorMessage && (
                          <p className="text-xs text-red-300/90 break-words pt-1">
                            HTTP {entry.httpStatus}: {entry.errorMessage}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="sm:text-right shrink-0 pl-7 sm:pl-0">
                      <div className="font-mono text-sm font-semibold text-stone-100">
                        {formatPln(entry.costPln, 4)}
                      </div>
                      <div className="font-mono text-[11px] text-stone-500">
                        {formatUsd(entry.costUsd)}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          <p className="text-[11px] text-stone-500 leading-relaxed border-t border-[#2a3832] pt-4">
            Uwaga: rejestr obejmuje wyłącznie szacunkowe koszty wywołań modeli Gemini API (na podstawie
            metadanych tokenów z odpowiedzi serwera). Rzeczywista faktura w Google Cloud Billing może
            różnić się o kurs waluty oraz ewentualne opłaty za infrastrukturę.
          </p>
          </>
          )}
        </div>
      </div>
    </div>
  );
};
