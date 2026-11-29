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
  badgeClassName: string;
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
  badgeClassName,
}: MacroBarProps) {
  const pct = clampPercent(consumed, target);

  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="font-semibold text-[#141414]">{label}</span>
        <div className="flex items-center gap-2 font-mono tabular-nums">
          <span className="font-semibold text-[#141414]">
            {Math.round(consumed)}
            <span className="font-normal text-[#76767E]">
              /{Math.round(target)} {unit}
            </span>
          </span>
          <span
            className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${badgeClassName}`}
          >
            -{Math.round(remaining)} {unit}
          </span>
        </div>
      </div>

      <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#EFEFEA]">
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
      className="rounded-[28px] border border-black/[0.06] bg-white p-5 shadow-[0_8px_28px_rgba(20,20,20,0.04)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#F4D8BA] text-[#5C3D21]">
            <Flame className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <h3 className="text-sm font-bold tracking-tight text-[#141414]">
              Fuel &amp; Recupero Metabolico
            </h3>
            <p className="text-xs text-[#66666E]">
              Target adattato al carico di oggi
            </p>
          </div>
        </div>

        {digestiveLockUntil && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FDF1E6] px-3 py-1 font-mono text-[11px] font-bold tabular-nums text-[#9A4D10]">
            <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
            Blocco fino alle {formatTimeHHMM(digestiveLockUntil)}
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
          barClassName="bg-[#3E9D67]"
          badgeClassName="bg-[#CBEAD3] text-[#14532D]"
        />

        <MacroProgressBar
          label="Carboidrati"
          consumed={nutritionBalance.consumedCarbsG}
          target={targetCarbs}
          remaining={nutritionPlan.remainingCarbsG}
          unit="g"
          barClassName="bg-[#D9822B]"
          badgeClassName="bg-[#F4D8BA] text-[#5C3D21]"
        />

        <MacroProgressBar
          label="Proteine"
          consumed={nutritionBalance.consumedProteinG}
          target={targetProtein}
          remaining={nutritionPlan.remainingProteinG}
          unit="g"
          barClassName="bg-[#3B82C4]"
          badgeClassName="bg-[#CBE5F5] text-[#1E3A5F]"
        />
      </div>

      {/* Remaining Fat & Hydration Strip */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-[18px] bg-[#F5F5F0] px-3.5 py-2.5 text-xs text-[#55555C]">
        <span className="font-mono tabular-nums">
          Grassi residui:{" "}
          <strong className="text-[#141414]">
            {Math.round(nutritionPlan.remainingFatG)} g
          </strong>{" "}
          <span className="text-[#787880]">
            (target {Math.round(nutritionBalance.targetFatG)} g)
          </span>
        </span>
        <span className="inline-flex items-center gap-1 font-mono font-bold tabular-nums text-[#1E3A5F]">
          <Droplet className="h-3.5 w-3.5" aria-hidden="true" />
          {nutritionBalance.waterMl} ml
        </span>
      </div>

      {/* Two Pastel Callout Boxes */}
      <div className="mt-3.5 grid gap-3 sm:grid-cols-2">
        <div className="rounded-[20px] bg-[#CBEAD3] p-3.5">
          <div className="flex items-center gap-1.5 text-[11px] font-bold tracking-wide text-[#14532D] uppercase">
            <Zap className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Pre-Run Fueling</span>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-[#1E3A2A]">
            {nutritionPlan.preRunFueling}
          </p>
        </div>

        <div className="rounded-[20px] bg-[#F4D8BA] p-3.5">
          <div className="flex items-center gap-1.5 text-[11px] font-bold tracking-wide text-[#5C3D21] uppercase">
            <Utensils className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Prossimo Pasto</span>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-[#422B17]">
            {nutritionPlan.nextMealAdvice}
          </p>
        </div>
      </div>
    </section>
  );
}
