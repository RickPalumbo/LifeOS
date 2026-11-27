"use client";

import { Droplet, Flame, Lock, Utensils, Zap } from "lucide-react";
import type { NutritionBalance, NutritionPlan } from "@/types/lifeos";
import { formatTimeHHMM } from "@/lib/time";

interface NutritionFuelCardProps {
  nutritionBalance: NutritionBalance;
  nutritionPlan: NutritionPlan;
  digestiveLockUntil: string | null;
}

interface MacroBarProps {
  label: string;
  consumed: number;
  target: number;
  remaining: number;
  unit: string;
  barClassName: string;
  textClassName: string;
}

function clampPercent(consumed: number, target: number): number {
  if (target <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((consumed / target) * 100)));
}

function MacroProgressBar({
  label,
  consumed,
  target,
  remaining,
  unit,
  barClassName,
  textClassName,
}: MacroBarProps) {
  const pct = clampPercent(consumed, target);

  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="font-semibold text-zinc-200">{label}</span>
        <div className="flex items-center gap-2 font-mono tabular-nums">
          <span className="text-zinc-100">
            {Math.round(consumed)}
            <span className="text-zinc-500">
              /{Math.round(target)} {unit}
            </span>
          </span>
          <span
            className={`rounded-md bg-zinc-900 px-1.5 py-0.5 text-[11px] font-medium ${textClassName}`}
          >
            -{Math.round(remaining)} {unit}
          </span>
        </div>
      </div>

      <div className="h-2.5 w-full overflow-hidden rounded-full bg-zinc-900 ring-1 ring-inset ring-zinc-800">
        <div
          className={`h-full rounded-full transition-all duration-500 ease-out ${barClassName}`}
          style={{ width: `${pct}%` }}
          role="progressbar"
          aria-valuenow={Math.round(consumed)}
          aria-valuemin={0}
          aria-valuemax={Math.round(target)}
          aria-label={label}
        />
      </div>
    </div>
  );
}

export function NutritionFuelCard({
  nutritionBalance,
  nutritionPlan,
  digestiveLockUntil,
}: NutritionFuelCardProps) {
  const targetCalories =
    nutritionPlan.adjustedCaloriesKcal > 0
      ? nutritionPlan.adjustedCaloriesKcal
      : nutritionBalance.targetCaloriesKcal;
  const remainingCalories = Math.max(
    0,
    targetCalories - nutritionBalance.consumedCaloriesKcal
  );

  const targetCarbs = Math.max(
    nutritionBalance.targetCarbsG,
    Math.round(nutritionBalance.consumedCarbsG + nutritionPlan.remainingCarbsG)
  );
  const targetProtein = Math.max(
    nutritionBalance.targetProteinG,
    Math.round(
      nutritionBalance.consumedProteinG + nutritionPlan.remainingProteinG
    )
  );

  return (
    <section
      aria-label="Nutrizione e carburante"
      className="rounded-2xl border border-zinc-800/80 bg-[#18181B] p-5 shadow-xl shadow-black/40"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-300">
            <Flame className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <h3 className="text-sm font-bold tracking-tight text-zinc-100">
              Fuel &amp; Recupero Metabolico
            </h3>
            <p className="text-xs text-zinc-400">
              Target adattato al carico di oggi
            </p>
          </div>
        </div>

        {digestiveLockUntil && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 font-mono text-[11px] font-semibold tabular-nums text-amber-300">
            <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
            Blocco digestivo fino alle {formatTimeHHMM(digestiveLockUntil)}
          </span>
        )}
      </div>

      {/* Animated Progress Bars */}
      <div className="mt-4 space-y-3.5">
        <MacroProgressBar
          label="Calorie"
          consumed={nutritionBalance.consumedCaloriesKcal}
          target={targetCalories}
          remaining={remainingCalories}
          unit="kcal"
          barClassName="bg-gradient-to-r from-emerald-500 to-emerald-400"
          textClassName="text-emerald-300"
        />

        <MacroProgressBar
          label="Carboidrati"
          consumed={nutritionBalance.consumedCarbsG}
          target={targetCarbs}
          remaining={nutritionPlan.remainingCarbsG}
          unit="g"
          barClassName="bg-gradient-to-r from-amber-500 to-amber-400"
          textClassName="text-amber-300"
        />

        <MacroProgressBar
          label="Proteine"
          consumed={nutritionBalance.consumedProteinG}
          target={targetProtein}
          remaining={nutritionPlan.remainingProteinG}
          unit="g"
          barClassName="bg-gradient-to-r from-sky-500 to-sky-400"
          textClassName="text-sky-300"
        />
      </div>

      {/* Remaining Fat & Hydration Strip */}
      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800/80 bg-zinc-950/60 px-3 py-2 text-xs text-zinc-400">
        <span className="font-mono tabular-nums">
          Grassi residui:{" "}
          <strong className="text-zinc-200">
            {Math.round(nutritionPlan.remainingFatG)} g
          </strong>{" "}
          <span className="text-zinc-500">
            (target {Math.round(nutritionBalance.targetFatG)} g)
          </span>
        </span>
        <span className="inline-flex items-center gap-1 font-mono tabular-nums text-sky-300">
          <Droplet className="h-3.5 w-3.5" aria-hidden="true" />
          {nutritionBalance.waterMl} ml
        </span>
      </div>

      {/* Two Highlighted Callout Boxes */}
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/8 p-3.5">
          <div className="flex items-center gap-1.5 text-xs font-bold tracking-wide text-emerald-300 uppercase">
            <Zap className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Pre-Run Fueling</span>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-zinc-200">
            {nutritionPlan.preRunFueling}
          </p>
        </div>

        <div className="rounded-xl border border-amber-500/25 bg-amber-500/8 p-3.5">
          <div className="flex items-center gap-1.5 text-xs font-bold tracking-wide text-amber-300 uppercase">
            <Utensils className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Prossimo Pasto</span>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-zinc-200">
            {nutritionPlan.nextMealAdvice}
          </p>
        </div>
      </div>
    </section>
  );
}
