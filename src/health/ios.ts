import {
  isHealthDataAvailable,
  queryCategorySamples,
  queryQuantitySamples,
  queryWorkoutSamples,
  requestAuthorization,
} from '@kingstinct/react-native-healthkit';
import type { HealthMetric, HealthPayload, HealthWorkout } from '../api';
import type { HealthReadOptions } from './index';

const DAYS_TO_READ = 14;

function dateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function sumByDate(samples: readonly { quantity: number; startDate: Date }[]): Map<string, number> {
  const values = new Map<string, number>();
  for (const sample of samples) {
    const key = dateKey(sample.startDate);
    values.set(key, (values.get(key) || 0) + sample.quantity);
  }
  return values;
}

function metricsFor(key: string, values: Map<string, number>): HealthMetric[] {
  return Array.from(values, ([date, value]) => ({ key, value: Number(value.toFixed(3)), date }));
}

export async function readIosHealthData(options: HealthReadOptions = {}): Promise<HealthPayload> {
  if (!isHealthDataAvailable()) throw new Error('Apple Health data is not available on this device.');

  const startDate = new Date(Date.now() - DAYS_TO_READ * 24 * 60 * 60 * 1000);
  const filter = { date: { startDate, endDate: new Date() } };
  const quantityTypes = [
    'HKQuantityTypeIdentifierStepCount',
    'HKQuantityTypeIdentifierDistanceWalkingRunning',
    'HKQuantityTypeIdentifierActiveEnergyBurned',
    'HKQuantityTypeIdentifierBasalEnergyBurned',
    'HKQuantityTypeIdentifierBodyMass',
    'HKQuantityTypeIdentifierBodyFatPercentage',
    'HKQuantityTypeIdentifierRestingHeartRate',
    'HKQuantityTypeIdentifierHeartRate',
    'HKQuantityTypeIdentifierHeartRateVariabilitySDNN',
    'HKQuantityTypeIdentifierOxygenSaturation',
    'HKQuantityTypeIdentifierRespiratoryRate',
  ] as const;
  const categoryTypes = ['HKCategoryTypeIdentifierSleepAnalysis'] as const;
  const workoutType = 'HKWorkoutTypeIdentifier';

  if (options.requestPermissions !== false) {
    await requestAuthorization({
      toRead: [...quantityTypes, ...categoryTypes, workoutType],
    });
  }

  const [
    stepSamples, distanceSamples, activeEnergySamples, basalEnergySamples,
    weightSamples, fatSamples, restingHrSamples, hrSamples, hrvSamples,
    oxygenSamples, respiratorySamples, sleepSamples, workoutSamples,
  ] = await Promise.all([
    queryQuantitySamples('HKQuantityTypeIdentifierStepCount', { ...filter, unit: 'count', limit: 0 }),
    queryQuantitySamples('HKQuantityTypeIdentifierDistanceWalkingRunning', { ...filter, unit: 'm', limit: 0 }),
    queryQuantitySamples('HKQuantityTypeIdentifierActiveEnergyBurned', { ...filter, unit: 'kcal', limit: 0 }),
    queryQuantitySamples('HKQuantityTypeIdentifierBasalEnergyBurned', { ...filter, unit: 'kcal', limit: 0 }),
    queryQuantitySamples('HKQuantityTypeIdentifierBodyMass', { ...filter, unit: 'kg', limit: 0 }),
    queryQuantitySamples('HKQuantityTypeIdentifierBodyFatPercentage', { ...filter, unit: '%', limit: 0 }),
    queryQuantitySamples('HKQuantityTypeIdentifierRestingHeartRate', { ...filter, unit: 'count/min', limit: 0 }),
    queryQuantitySamples('HKQuantityTypeIdentifierHeartRate', { ...filter, unit: 'count/min', limit: 0 }),
    queryQuantitySamples('HKQuantityTypeIdentifierHeartRateVariabilitySDNN', { ...filter, unit: 'ms', limit: 0 }),
    queryQuantitySamples('HKQuantityTypeIdentifierOxygenSaturation', { ...filter, unit: '%', limit: 0 }),
    queryQuantitySamples('HKQuantityTypeIdentifierRespiratoryRate', { ...filter, unit: 'count/min', limit: 0 }),
    queryCategorySamples('HKCategoryTypeIdentifierSleepAnalysis', { ...filter, limit: 0 }),
    queryWorkoutSamples({ filter, limit: 200, ascending: false }),
  ]);

  const metrics: HealthMetric[] = [
    ...metricsFor('steps', sumByDate(stepSamples)),
    ...metricsFor('distance_meters', sumByDate(distanceSamples)),
    ...metricsFor('active_calories', sumByDate(activeEnergySamples)),
  ];

  const basal = sumByDate(basalEnergySamples);
  const active = sumByDate(activeEnergySamples);
  for (const date of new Set([...basal.keys(), ...active.keys()])) {
    metrics.push({ key: 'total_calories', value: Number(((basal.get(date) || 0) + (active.get(date) || 0)).toFixed(3)), date });
  }

  function latestByDate(key: string, samples: readonly { quantity: number; startDate: Date }[], scale = 1): void {
    const latest = new Map<string, { time: number; value: number }>();
    for (const sample of samples) {
      const date = dateKey(sample.startDate);
      const timestamp = sample.startDate.getTime();
      const current = latest.get(date);
      if ( ! current || timestamp > current.time ) latest.set(date, { time: timestamp, value: sample.quantity * scale });
    }
    for (const [date, sample] of latest) metrics.push({ key, value: Number(sample.value.toFixed(3)), date });
  }
  latestByDate('weight_kg', weightSamples);
  latestByDate('body_fat_percent', fatSamples, 100);
  latestByDate('resting_heart_rate', restingHrSamples);
  latestByDate('hrv_ms', hrvSamples);
  latestByDate('oxygen_saturation', oxygenSamples, 100);
  latestByDate('respiratory_rate', respiratorySamples);

  const dailyHeartRates = new Map<string, number[]>();
  for (const sample of hrSamples) {
    const date = dateKey(sample.startDate);
    const values = dailyHeartRates.get(date) || [];
    values.push(sample.quantity);
    dailyHeartRates.set(date, values);
  }
  for (const [date, values] of dailyHeartRates) {
    metrics.push({ key: 'average_heart_rate', value: Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(3)), date });
  }

  const asleepIntervals = new Map<string, Array<[number, number]>>();
  for (const sample of sleepSamples) {
    if ( ! [1, 3, 4, 5, 6].includes(Number(sample.value)) ) continue;
    const start = sample.startDate.getTime();
    const end = sample.endDate.getTime();
    const date = dateKey(sample.endDate);
    const intervals = asleepIntervals.get(date) || [];
    intervals.push([start, end]);
    asleepIntervals.set(date, intervals);
  }
  for (const [date, intervals] of asleepIntervals) {
    const merged: Array<[number, number]> = [];
    intervals.sort((a, b) => a[0] - b[0]).forEach(([start, end]) => {
      const last = merged[merged.length - 1];
      if (last && start <= last[1]) last[1] = Math.max(last[1], end);
      else merged.push([start, end]);
    });
    const minutes = merged.reduce((sum, [start, end]) => sum + end - start, 0) / 60000;
    metrics.push({ key: 'sleep_minutes', value: Number(minutes.toFixed(3)), date });
  }

  const workoutSeconds = new Map<string, number>();
  const workouts: HealthWorkout[] = workoutSamples.map((workout) => {
    const sample = workout.toJSON();
    const duration = Math.max(0, Math.round(workout.duration.quantity));
    const date = dateKey(workout.startDate);
    workoutSeconds.set(date, (workoutSeconds.get(date) || 0) + duration);
    return {
      id: workout.uuid,
      name: String(workout.workoutActivityType),
      started_at: workout.startDate.toISOString(),
      duration,
      calories: sample.totalEnergyBurned?.unit.toLowerCase().includes('kcal') ? sample.totalEnergyBurned.quantity : 0,
      distance: sample.totalDistance?.unit.toLowerCase() === 'm' ? sample.totalDistance.quantity : 0,
    };
  });
  for (const [date, seconds] of workoutSeconds) {
    metrics.push({ key: 'active_minutes', value: Number((seconds / 60).toFixed(3)), date });
  }

  return { metrics, workouts };
}
