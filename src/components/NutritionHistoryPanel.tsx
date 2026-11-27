"use client";

import { useState, type FormEvent } from "react";
import { Droplet, Loader2, Plus, Utensils, X } from "lucide-react";
import type { NutritionLogRow } from "@/types/lifeos";

interface NutritionHistoryPanelProps {
  defaultDate: string;
  todayNutrition: NutritionLogRow | null;
  history: NutritionLogRow[];
  isAddingWater: boolean;
  onQuickAddWater: (ml: number) => void;
  onRefresh: () => Promise<void>;
  onNotify: (type: "success" | "error" | "info", message: string) => void;
}

function formatShortDate(dateStr: string): string {
  const parts = dateStr.split("-");
  return `${parts[2] ?? ""}/${parts[1] ?? ""}`;
}

export function NutritionHistoryPanel({
  defaultDate,
  todayNutrition,
  history,
  isAddingWater,
  onQuickAddWater,
  onRefresh,
  onNotify,
}: NutritionHistoryPanelProps) {
  const [showForm, setShowForm] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const [caloriesKcal, setCaloriesKcal] = useState("450");
  const [carbsG, setCarbsG] = useState("65");
  const [proteinG, setProteinG] = useState("25");
  const [fatG, setFatG] = useState("10");
  const [waterMl, setWaterMl] = useState("300");
  const [updateLastMeal, setUpdateLastMeal] = useState(true);

  const recentLogs = history.slice(0, 7);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setIsSaving(true);
    try {
      const response = await fetch("/api/logs/nutrition", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date: defaultDate,
          mode: "add",
          caloriesKcal: Math.round(Number(caloriesKcal) || 0),
          carbsG: Number(carbsG) || 0,
          proteinG: Number(proteinG) || 0,
          fatG: Number(fatG) || 0,
          waterMl: Math.round(Number(waterMl) || 0),
          updateLastMeal,
        }),
      });
      const body = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(body.error || "Errore registrazione pasto");
      }

      setShowForm(false);
      onNotify("success", "Pasto e idratazione aggiunti al log di oggi.");
      await onRefresh();
    } catch (err) {
      onNotify(
        "error",
        err instanceof Error ? err.message : "Errore registrazione pasto."
      );
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <section
      aria-label="Diario nutrizione e idratazione"
      className="rounded-2xl border border-zinc-800/80 bg-[#18181B] p-5 shadow-xl shadow-black/40"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-300">
            <Utensils className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <h3 className="text-sm font-bold tracking-tight text-zinc-100">
              Diario Pasti &amp; Idratazione
            </h3>
            <p className="text-xs text-zinc-400">
              {todayNutrition
                ? `Oggi: ${todayNutrition.calories_kcal} kcal · ${Math.round(todayNutrition.carbs_g)}C / ${Math.round(todayNutrition.protein_g)}P / ${Math.round(todayNutrition.fat_g)}F`
                : "Nessun pasto registrato oggi"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onQuickAddWater(250)}
            disabled={isAddingWater}
            className="inline-flex items-center gap-1 rounded-xl border border-sky-500/35 bg-sky-500/12 px-2.5 py-1.5 text-xs font-semibold text-sky-300 transition hover:bg-sky-500/20 disabled:opacity-50"
          >
            <Droplet className="h-3.5 w-3.5" aria-hidden="true" />
            <span>+250ml</span>
          </button>

          <button
            type="button"
            onClick={() => setShowForm((v) => !v)}
            className="inline-flex items-center gap-1 rounded-xl border border-amber-500/40 bg-amber-500/12 px-2.5 py-1.5 text-xs font-semibold text-amber-300 transition hover:bg-amber-500/20"
          >
            {showForm ? (
              <>
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Chiudi</span>
              </>
            ) : (
              <>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Pasto</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Add Meal Inline Form */}
      {showForm && (
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="mt-4 space-y-3 rounded-xl border border-amber-500/30 bg-zinc-950/80 p-4"
        >
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <label className="space-y-1 text-xs">
              <span className="text-zinc-400">Calorie (kcal)</span>
              <input
                type="number"
                min="0"
                max="15000"
                value={caloriesKcal}
                onChange={(e) => setCaloriesKcal(e.target.value)}
                required
                className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 font-mono text-xs text-zinc-100 outline-none focus:border-amber-500"
              />
            </label>

            <label className="space-y-1 text-xs">
              <span className="text-zinc-400">Carboidrati (g)</span>
              <input
                type="number"
                step="0.5"
                min="0"
                max="2000"
                value={carbsG}
                onChange={(e) => setCarbsG(e.target.value)}
                required
                className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 font-mono text-xs text-zinc-100 outline-none focus:border-amber-500"
              />
            </label>

            <label className="space-y-1 text-xs">
              <span className="text-zinc-400">Proteine (g)</span>
              <input
                type="number"
                step="0.5"
                min="0"
                max="1000"
                value={proteinG}
                onChange={(e) => setProteinG(e.target.value)}
                required
                className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 font-mono text-xs text-zinc-100 outline-none focus:border-amber-500"
              />
            </label>

            <label className="space-y-1 text-xs">
              <span className="text-zinc-400">Grassi (g)</span>
              <input
                type="number"
                step="0.5"
                min="0"
                max="1000"
                value={fatG}
                onChange={(e) => setFatG(e.target.value)}
                required
                className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 font-mono text-xs text-zinc-100 outline-none focus:border-amber-500"
              />
            </label>

            <label className="space-y-1 text-xs">
              <span className="text-zinc-400">Acqua (ml)</span>
              <input
                type="number"
                min="0"
                max="20000"
                value={waterMl}
                onChange={(e) => setWaterMl(e.target.value)}
                required
                className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 font-mono text-xs text-zinc-100 outline-none focus:border-amber-500"
              />
            </label>
          </div>

          <label className="flex items-center gap-2 text-xs text-zinc-300">
            <input
              type="checkbox"
              checked={updateLastMeal}
              onChange={(e) => setUpdateLastMeal(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-zinc-600 bg-zinc-900 accent-amber-500"
            />
            <span>Attiva blocco digestivo 90 minuti da adesso</span>
          </label>

          <button
            type="submit"
            disabled={isSaving}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-xs font-bold text-zinc-950 transition hover:bg-amber-400 disabled:opacity-60"
          >
            {isSaving && (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            )}
            <span>{isSaving ? "Salvataggio…" : "Aggiungi al Log di Oggi"}</span>
          </button>
        </form>
      )}

      {/* 7-Day Table */}
      {recentLogs.length === 0 ? (
        <div className="mt-4 rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-4 text-center text-xs text-zinc-400">
          Nessun log nutrizionale registrato.
        </div>
      ) : (
        <div className="mt-4 overflow-x-auto rounded-xl border border-zinc-800/80 bg-zinc-950/60">
          <table className="w-full text-left font-mono text-[11px] tabular-nums">
            <thead className="border-b border-zinc-800/80 text-zinc-400">
              <tr>
                <th className="px-3 py-2 font-medium">Data</th>
                <th className="px-2 py-2 font-medium">Kcal</th>
                <th className="px-2 py-2 font-medium">C/P/F (g)</th>
                <th className="px-3 py-2 text-right font-medium">Acqua</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/60 text-zinc-200">
              {recentLogs.map((log) => (
                <tr key={log.date}>
                  <td className="px-3 py-2 text-zinc-400">
                    {formatShortDate(log.date)}
                  </td>
                  <td className="px-2 py-2 font-semibold text-emerald-300">
                    {log.calories_kcal}
                  </td>
                  <td className="px-2 py-2">
                    {Math.round(log.carbs_g)}/{Math.round(log.protein_g)}/
                    {Math.round(log.fat_g)}
                  </td>
                  <td className="px-3 py-2 text-right text-sky-300">
                    {log.water_ml} ml
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
