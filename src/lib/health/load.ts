import type { WorkoutEntry } from "@/types/lifeos";

export interface DailyWorkoutMetrics {
  trainingLoadAu: number;
  distanceKm: number;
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
    let workoutLoad: number;
    if (workout.perceivedExertion > 0) {
      workoutLoad = workout.durationMin * workout.perceivedExertion;
    } else if (workout.distanceKm > 0 && workout.avgHr > 0) {
      workoutLoad = Number(
        (workout.distanceKm * workout.avgHr * 0.45).toFixed(2)
      );
    } else {
      workoutLoad = workout.durationMin * 5;
    }

    totalLoad += workoutLoad;
    totalDistance += workout.distanceKm;
  }

  return {
    trainingLoadAu: Number(totalLoad.toFixed(2)),
    distanceKm: Number(totalDistance.toFixed(2)),
  };
}
