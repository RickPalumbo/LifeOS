import type { WorkoutEntry } from "@/types/lifeos";

export interface DailyWorkoutMetrics {
  trainingLoadAu: number;
  distanceKm: number;
}

/**
 * Computes training load (arbitrary units) for a single workout session.
 */
export function computeSingleWorkoutLoad(
  workout: Pick<
    WorkoutEntry,
    "durationMin" | "distanceKm" | "avgHr" | "perceivedExertion"
  >
): number {
  let workoutLoad: number;
  if (workout.perceivedExertion > 0) {
    workoutLoad = workout.durationMin * workout.perceivedExertion;
  } else if (workout.distanceKm > 0 && workout.avgHr > 0) {
    workoutLoad = workout.distanceKm * workout.avgHr * 0.45;
  } else {
    workoutLoad = workout.durationMin * 5;
  }
  return Number(workoutLoad.toFixed(2));
}

/**
 * Computes daily training load (arbitrary units) and total distance (km)
 * from an array of Health Connect workout entries.
 */
export function computeDailyWorkoutMetrics(
  workouts: WorkoutEntry[]
): DailyWorkoutMetrics {
  let totalLoad = 0;
  let totalDistance = 0;

  for (const workout of workouts) {
    totalLoad += computeSingleWorkoutLoad(workout);
    totalDistance += workout.distanceKm;
  }

  return {
    trainingLoadAu: Number(totalLoad.toFixed(2)),
    distanceKm: Number(totalDistance.toFixed(2)),
  };
}
