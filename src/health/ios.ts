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

const METRIC_BOUNDS: Record<string, [number, number]> = {
  steps: [0, 200000],
  distance_meters: [0, 300000],
  active_calories: [0, 15000],
  total_calories: [0, 25000],
  active_minutes: [0, 1440],
  sleep_minutes: [0, 1440],
  weight_kg: [20, 400],
  body_fat_percent: [2, 75],
  resting_heart_rate: [20, 240],
  average_heart_rate: [20, 240],
  hrv_ms: [0, 1000],
  oxygen_saturation: [50, 100],
  respiratory_rate: [1, 100],
};

function toDate(val: any): Date | null {
  if (!val) return null;
  if (val instanceof Date) return isNaN(val.getTime()) ? null : val;
  if (typeof val === 'string' || typeof val === 'number') {
    const d = new Date(val);
    return isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function toTimestamp(val: any): number {
  const d = toDate(val);
  return d ? d.getTime() : 0;
}

function toIsoString(val: any): string {
  const d = toDate(val);
  return d ? d.toISOString() : new Date().toISOString();
}

function dateKey(val: any): string {
  const d = toDate(val);
  if (!d) return '';
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function normalizePercentage(val: number): number {
  if (val <= 0) return 0;
  if (val <= 1.0) return val * 100;
  return val;
}

function sanitizeMetric(key: string, value: number, date: string): HealthMetric | null {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const bounds = METRIC_BOUNDS[key];
  if (!bounds) return null;
  if (typeof value !== 'number' || isNaN(value) || !isFinite(value)) return null;

  if (['steps', 'distance_meters', 'active_calories', 'total_calories', 'active_minutes', 'sleep_minutes', 'hrv_ms'].includes(key)) {
    if (value < bounds[0]) return null;
    const clamped = Math.min(bounds[1], value);
    return { key, value: Number(clamped.toFixed(3)), date };
  }

  if (value < bounds[0] || value > bounds[1]) {
    return null;
  }

  return { key, value: Number(value.toFixed(3)), date };
}

function sumByDate(samples: readonly { quantity: number; startDate: any }[], todayKey: string): Map<string, number> {
  const values = new Map<string, number>();
  for (const sample of samples) {
    let key = dateKey(sample.startDate);
    if (!key) continue;
    if (key > todayKey) key = todayKey;
    values.set(key, (values.get(key) || 0) + sample.quantity);
  }
  return values;
}

export async function readIosHealthData(options: HealthReadOptions = {}): Promise<HealthPayload> {
  if (!isHealthDataAvailable()) throw new Error('Apple Health data is not available on this device.');

  const startDate = new Date(Date.now() - DAYS_TO_READ * 24 * 60 * 60 * 1000);
  const now = new Date();
  const filter = { date: { startDate, endDate: now } };
  const todayKey = dateKey(now);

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
    queryWorkoutSamples({ filter, limit: 100, ascending: false }),
  ]);

  const rawMetrics: { key: string; value: number; date: string }[] = [];

  for (const [date, val] of sumByDate(stepSamples, todayKey)) rawMetrics.push({ key: 'steps', value: val, date });
  for (const [date, val] of sumByDate(distanceSamples, todayKey)) rawMetrics.push({ key: 'distance_meters', value: val, date });
  for (const [date, val] of sumByDate(activeEnergySamples, todayKey)) rawMetrics.push({ key: 'active_calories', value: val, date });

  const basal = sumByDate(basalEnergySamples, todayKey);
  const active = sumByDate(activeEnergySamples, todayKey);
  for (const date of new Set([...basal.keys(), ...active.keys()])) {
    rawMetrics.push({ key: 'total_calories', value: (basal.get(date) || 0) + (active.get(date) || 0), date });
  }

  function latestByDate(key: string, samples: readonly { quantity: number; startDate: any }[], isPercent = false): void {
    const latest = new Map<string, { time: number; value: number }>();
    for (const sample of samples) {
      let date = dateKey(sample.startDate);
      if (!date) continue;
      if (date > todayKey) date = todayKey;
      const timestamp = toTimestamp(sample.startDate);
      const current = latest.get(date);
      const val = isPercent ? normalizePercentage(sample.quantity) : sample.quantity;
      if (!current || timestamp > current.time) latest.set(date, { time: timestamp, value: val });
    }
    for (const [date, sample] of latest) rawMetrics.push({ key, value: sample.value, date });
  }

  latestByDate('weight_kg', weightSamples);
  latestByDate('body_fat_percent', fatSamples, true);
  latestByDate('resting_heart_rate', restingHrSamples);
  latestByDate('hrv_ms', hrvSamples);
  latestByDate('oxygen_saturation', oxygenSamples, true);
  latestByDate('respiratory_rate', respiratorySamples);

  const dailyHeartRates = new Map<string, number[]>();
  for (const sample of hrSamples) {
    if (sample.quantity >= 20 && sample.quantity <= 240) {
      let date = dateKey(sample.startDate);
      if (!date) continue;
      if (date > todayKey) date = todayKey;
      const values = dailyHeartRates.get(date) || [];
      values.push(sample.quantity);
      dailyHeartRates.set(date, values);
    }
  }
  for (const [date, values] of dailyHeartRates) {
    if (values.length > 0) {
      rawMetrics.push({ key: 'average_heart_rate', value: values.reduce((sum, v) => sum + v, 0) / values.length, date });
    }
  }

  const asleepIntervals = new Map<string, Array<[number, number]>>();
  for (const sample of sleepSamples) {
    if (![1, 3, 4, 5, 6].includes(Number(sample.value))) continue;
    const start = toTimestamp(sample.startDate);
    const end = toTimestamp(sample.endDate);
    if (end > start) {
      let date = dateKey(sample.endDate);
      if (!date) continue;
      if (date > todayKey) date = todayKey;
      const intervals = asleepIntervals.get(date) || [];
      intervals.push([start, end]);
      asleepIntervals.set(date, intervals);
    }
  }
  for (const [date, intervals] of asleepIntervals) {
    const merged: Array<[number, number]> = [];
    intervals.sort((a, b) => a[0] - b[0]).forEach(([start, end]) => {
      const last = merged[merged.length - 1];
      if (last && start <= last[1]) last[1] = Math.max(last[1], end);
      else merged.push([start, end]);
    });
    const minutes = Math.min(1440, Math.max(0, merged.reduce((sum, [start, end]) => sum + end - start, 0) / 60000));
    if (minutes > 0) {
      rawMetrics.push({ key: 'sleep_minutes', value: minutes, date });
    }
  }

  const workoutSeconds = new Map<string, number>();
  const workouts: HealthWorkout[] = [];

  for (const workout of workoutSamples) {
    const sample = typeof (workout as any).toJSON === 'function' ? (workout as any).toJSON() : workout;
    const durationObj = (workout as any)?.duration;
    const rawDuration = typeof durationObj === 'number'
      ? Math.round(durationObj)
      : Math.round(durationObj?.quantity || 0);
    const duration = Math.min(86400, Math.max(0, rawDuration));
    let date = dateKey(workout.startDate);
    if (!date) continue;
    if (date > todayKey) date = todayKey;
    if (duration > 0) {
      workoutSeconds.set(date, (workoutSeconds.get(date) || 0) + duration);
      workouts.push({
        id: (workout as any).uuid || String(toTimestamp(workout.startDate)),
        name: String((workout as any).workoutActivityType || 'Workout'),
        started_at: toIsoString(workout.startDate),
        duration,
        calories: sample?.totalEnergyBurned?.unit?.toLowerCase()?.includes('kcal') ? sample.totalEnergyBurned.quantity : 0,
        distance: sample?.totalDistance?.unit?.toLowerCase() === 'm' ? sample.totalDistance.quantity : 0,
      });
    }
  }

  for (const [date, seconds] of workoutSeconds) {
    const activeMins = Math.min(1440, Math.max(0, seconds / 60));
    if (activeMins > 0) {
      rawMetrics.push({ key: 'active_minutes', value: activeMins, date });
    }
  }

  const metrics: HealthMetric[] = [];
  for (const item of rawMetrics) {
    const sanitized = sanitizeMetric(item.key, item.value, item.date);
    if (sanitized) metrics.push(sanitized);
  }

  return {
    metrics: metrics.slice(0, 500),
    workouts: workouts.slice(0, 100),
  };
}
