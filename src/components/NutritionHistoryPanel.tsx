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
      className="rounded-[28px] border border-black/[0.06] bg-white p-5 shadow-[0_8px_28px_rgba(20,20,20,0.04)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#F4D8BA] text-[#5C3D21]">
            <Utensils className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <h3 className="text-sm font-bold tracking-tight text-[#141414]">
              Diario Pasti &amp; Idratazione
            </h3>
            <p className="text-xs text-[#66666E]">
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
            className="inline-flex items-center gap-1 rounded-full bg-[#CBE5F5] px-3 py-1.5 text-xs font-bold text-[#1E3A5F] transition hover:bg-[#B8DAEE] disabled:opacity-50"
          >
            <Droplet className="h-3.5 w-3.5" aria-hidden="true" />
            <span>+250ml</span>
          </button>

          <button
            type="button"
            onClick={() => setShowForm((v) => !v)}
            className="inline-flex items-center gap-1 rounded-full bg-[#111111] px-3.5 py-1.5 text-xs font-bold text-white transition hover:bg-[#2A2A2E]"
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
          className="mt-4 space-y-3 rounded-[20px] bg-[#F5F5F0] p-4"
        >
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <label className="space-y-1 text-xs">
              <span className="font-semibold text-[#55555C]">Calorie (kcal)</span>
              <input
                type="number"
                min="0"
                max="15000"
                value={caloriesKcal}
                onChange={(e) => setCaloriesKcal(e.target.value)}
                required
                className="w-full rounded-xl border border-black/10 bg-white px-2.5 py-2 font-mono text-xs text-[#141414] outline-none focus:border-[#111111]"
              />
            </label>

            <label className="space-y-1 text-xs">
              <span className="font-semibold text-[#55555C]">Carboidrati (g)</span>
              <input
                type="number"
                step="0.5"
                min="0"
                max="2000"
                value={carbsG}
                onChange={(e) => setCarbsG(e.target.value)}
                required
                className="w-full rounded-xl border border-black/10 bg-white px-2.5 py-2 font-mono text-xs text-[#141414] outline-none focus:border-[#111111]"
              />
            </label>

            <label className="space-y-1 text-xs">
              <span className="font-semibold text-[#55555C]">Proteine (g)</span>
              <input
                type="number"
                step="0.5"
                min="0"
                max="1000"
                value={proteinG}
                onChange={(e) => setProteinG(e.target.value)}
                required
                className="w-full rounded-xl border border-black/10 bg-white px-2.5 py-2 font-mono text-xs text-[#141414] outline-none focus:border-[#111111]"
              />
            </label>

            <label className="space-y-1 text-xs">
              <span className="font-semibold text-[#55555C]">Grassi (g)</span>
              <input
                type="number"
                step="0.5"
                min="0"
                max="1000"
                value={fatG}
                onChange={(e) => setFatG(e.target.value)}
                required
                className="w-full rounded-xl border border-black/10 bg-white px-2.5 py-2 font-mono text-xs text-[#141414] outline-none focus:border-[#111111]"
              />
            </label>

            <label className="space-y-1 text-xs">
              <span className="font-semibold text-[#55555C]">Acqua (ml)</span>
              <input
                type="number"
                min="0"
                max="20000"
                value={waterMl}
                onChange={(e) => setWaterMl(e.target.value)}
                required
                className="w-full rounded-xl border border-black/10 bg-white px-2.5 py-2 font-mono text-xs text-[#141414] outline-none focus:border-[#111111]"
              />
            </label>
          </div>

          <label className="flex items-center gap-2 text-xs text-[#45454C]">
            <input
              type="checkbox"
              checked={updateLastMeal}
              onChange={(e) => setUpdateLastMeal(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-[#111111]"
            />
            <span>Attiva blocco digestivo 90 minuti da adesso</span>
          </label>

          <button
            type="submit"
            disabled={isSaving}
            className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#111111] px-4 py-2.5 text-xs font-bold text-white transition hover:bg-[#2A2A2E] disabled:opacity-60"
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
        <div className="mt-4 rounded-[20px] bg-[#F5F5F0] p-4 text-center text-xs text-[#66666E]">
          Nessun log nutrizionale registrato.
        </div>
      ) : (
        <div className="mt-4 overflow-x-auto rounded-[20px] bg-[#F5F5F0]">
          <table className="w-full text-left font-mono text-[11px] tabular-nums">
            <thead className="border-b border-black/[0.06] text-[#66666E]">
              <tr>
                <th className="px-3.5 py-2.5 font-semibold">Data</th>
                <th className="px-2 py-2.5 font-semibold">Kcal</th>
                <th className="px-2 py-2.5 font-semibold">C/P/F (g)</th>
                <th className="px-3.5 py-2.5 text-right font-semibold">Acqua</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.05] text-[#141414]">
              {recentLogs.map((log) => (
                <tr key={log.date}>
                  <td className="px-3.5 py-2 text-[#55555C]">
                    {formatShortDate(log.date)}
                  </td>
                  <td className="px-2 py-2 font-bold text-[#14532D]">
                    {log.calories_kcal}
                  </td>
                  <td className="px-2 py-2">
                    {Math.round(log.carbs_g)}/{Math.round(log.protein_g)}/
                    {Math.round(log.fat_g)}
                  </td>
                  <td className="px-3.5 py-2 text-right font-semibold text-[#1E3A5F]">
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
