import {
  getSdkStatus,
  getGrantedPermissions,
  initialize,
  readRecords,
  requestPermission,
  SdkAvailabilityStatus,
} from 'react-native-health-connect';
import type { BackgroundAccessPermission, Permission, RecordResult, RecordType } from 'react-native-health-connect';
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

function dateKey(value: string | Date): string {
  try {
    const d = typeof value === 'string' ? new Date(value) : value;
    if (isNaN(d.getTime())) return '';
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  } catch {
    return '';
  }
}

function normalizePercentage(val: number): number {
  if (val <= 0) return 0;
  // If val is a decimal fraction <= 1.0 (e.g. 0.98 or 0.22), convert to percentage (98 or 22)
  if (val <= 1.0) return val * 100;
  // If already a percentage (e.g. 98 or 22), return as is
  return val;
}

function addMetric(metrics: Map<string, number>, key: string, date: string, value: number, mode: 'sum' | 'latest' = 'sum'): void {
  if (!date) return;
  const mapKey = `${key}:${date}`;
  const previous = metrics.get(mapKey);
  if (previous === undefined || mode === 'latest') metrics.set(mapKey, value);
  else metrics.set(mapKey, previous + value);
}

function sanitizeMetric(key: string, value: number, date: string): HealthMetric | null {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const bounds = METRIC_BOUNDS[key];
  if (!bounds) return null;
  if (typeof value !== 'number' || isNaN(value) || !isFinite(value)) return null;

  // For cumulative or duration metrics, clamp within limits
  if (['steps', 'distance_meters', 'active_calories', 'total_calories', 'active_minutes', 'sleep_minutes', 'hrv_ms'].includes(key)) {
    if (value < bounds[0]) return null;
    const clamped = Math.min(bounds[1], value);
    return { key, value: Number(clamped.toFixed(3)), date };
  }

  // For instantaneous biological metrics, drop values outside valid human range (e.g. sensor glitches, 0 bpm, etc.)
  if (value < bounds[0] || value > bounds[1]) {
    return null;
  }

  return { key, value: Number(value.toFixed(3)), date };
}

async function getRecords<T extends RecordType>(recordType: T, startTime: string, endTime: string): Promise<RecordResult<T>[]> {
  const records: RecordResult<T>[] = [];
  let pageToken: string | undefined;
  do {
    const page = await readRecords(recordType, {
      timeRangeFilter: { operator: 'between', startTime, endTime },
      pageSize: 1000,
      ...(pageToken ? { pageToken } : {}),
    });
    for (const record of page.records) records.push(record);
    pageToken = page.pageToken;
  } while (pageToken);
  return records;
}

export async function readAndroidHealthData(options: HealthReadOptions = {}): Promise<HealthPayload> {
  const status = await getSdkStatus();
  if (status !== SdkAvailabilityStatus.SDK_AVAILABLE) {
    throw new Error('Health Connect is not available. Install or update Health Connect, then try again.');
  }
  if (!(await initialize())) throw new Error('Could not initialize Health Connect.');

  const permissions: (Permission | BackgroundAccessPermission)[] = [
    { accessType: 'read', recordType: 'Steps' },
    { accessType: 'read', recordType: 'Distance' },
    { accessType: 'read', recordType: 'ActiveCaloriesBurned' },
    { accessType: 'read', recordType: 'TotalCaloriesBurned' },
    { accessType: 'read', recordType: 'SleepSession' },
    { accessType: 'read', recordType: 'Weight' },
    { accessType: 'read', recordType: 'BodyFat' },
    { accessType: 'read', recordType: 'HeartRate' },
    { accessType: 'read', recordType: 'RestingHeartRate' },
    { accessType: 'read', recordType: 'HeartRateVariabilityRmssd' },
    { accessType: 'read', recordType: 'OxygenSaturation' },
    { accessType: 'read', recordType: 'RespiratoryRate' },
    { accessType: 'read', recordType: 'ExerciseSession' },
    { accessType: 'read', recordType: 'BackgroundAccessPermission' },
  ];
  if (options.requestPermissions !== false) await requestPermission(permissions);
  const grantedPermissions = await getGrantedPermissions();
  if (options.requestPermissions === false && !grantedPermissions.some((permission) => permission.recordType === 'BackgroundAccessPermission')) {
    throw new Error('Allow DFQ Companion background access in Health Connect to enable automatic syncing.');
  }
  const granted = new Set(grantedPermissions
    .filter((permission) => permission.accessType === 'read')
    .map((permission) => permission.recordType));
  async function readGranted<T extends RecordType>(recordType: T, startTime: string, endTime: string): Promise<RecordResult<T>[]> {
    if (!granted.has(recordType)) return [];
    return getRecords(recordType, startTime, endTime);
  }

  const end = new Date();
  const start = new Date(end.getTime() - DAYS_TO_READ * 24 * 60 * 60 * 1000);
  const range = { startTime: start.toISOString(), endTime: end.toISOString() };
  const todayKey = dateKey(end);

  const [
    stepsRecords, distanceRecords, activeCaloriesRecords, totalCaloriesRecords,
    sleepRecords, weightRecords, bodyFatRecords, heartRateRecords, restingHeartRateRecords,
    hrvRecords, oxygenRecords, respiratoryRecords, exerciseRecords,
  ] = await Promise.all([
    readGranted('Steps', range.startTime, range.endTime),
    readGranted('Distance', range.startTime, range.endTime),
    readGranted('ActiveCaloriesBurned', range.startTime, range.endTime),
    readGranted('TotalCaloriesBurned', range.startTime, range.endTime),
    readGranted('SleepSession', range.startTime, range.endTime),
    readGranted('Weight', range.startTime, range.endTime),
    readGranted('BodyFat', range.startTime, range.endTime),
    readGranted('HeartRate', range.startTime, range.endTime),
    readGranted('RestingHeartRate', range.startTime, range.endTime),
    readGranted('HeartRateVariabilityRmssd', range.startTime, range.endTime),
    readGranted('OxygenSaturation', range.startTime, range.endTime),
    readGranted('RespiratoryRate', range.startTime, range.endTime),
    readGranted('ExerciseSession', range.startTime, range.endTime),
  ]);

  const totals = new Map<string, number>();
  const workouts: HealthWorkout[] = [];
  const workoutSeconds = new Map<string, number>();

  function resolveDate(rawTime: string): string {
    const k = dateKey(rawTime);
    if (!k) return '';
    // Prevent future dates
    return k > todayKey ? todayKey : k;
  }

  for (const record of stepsRecords) {
    if (record.count > 0) addMetric(totals, 'steps', resolveDate(record.startTime), record.count);
  }
  for (const record of distanceRecords) {
    if (record.distance?.inMeters > 0) addMetric(totals, 'distance_meters', resolveDate(record.startTime), record.distance.inMeters);
  }
  for (const record of activeCaloriesRecords) {
    if (record.energy?.inKilocalories > 0) addMetric(totals, 'active_calories', resolveDate(record.startTime), record.energy.inKilocalories);
  }
  for (const record of totalCaloriesRecords) {
    if (record.energy?.inKilocalories > 0) addMetric(totals, 'total_calories', resolveDate(record.startTime), record.energy.inKilocalories);
  }

  const heartRateSamples = new Map<string, number[]>();
  const sleepIntervals = new Map<string, Array<[number, number]>>();

  for (const record of sleepRecords) {
    const startMs = new Date(record.startTime).getTime();
    const endMs = new Date(record.endTime).getTime();
    if (endMs > startMs) {
      const key = resolveDate(record.endTime);
      if (key) {
        const intervals = sleepIntervals.get(key) || [];
        intervals.push([startMs, endMs]);
        sleepIntervals.set(key, intervals);
      }
    }
  }

  for (const record of heartRateRecords) {
    for (const sample of record.samples) {
      if (sample.beatsPerMinute >= 20 && sample.beatsPerMinute <= 240) {
        const key = resolveDate(sample.time);
        if (key) {
          const samples = heartRateSamples.get(key) || [];
          samples.push(sample.beatsPerMinute);
          heartRateSamples.set(key, samples);
        }
      }
    }
  }

  for (const record of weightRecords) {
    const kg = record.weight?.inKilograms;
    if (typeof kg === 'number' && kg >= 20 && kg <= 400) {
      addMetric(totals, 'weight_kg', resolveDate(record.time), kg, 'latest');
    }
  }

  for (const record of bodyFatRecords) {
    const fatVal = normalizePercentage(record.percentage);
    if (fatVal >= 2 && fatVal <= 75) {
      addMetric(totals, 'body_fat_percent', resolveDate(record.time), fatVal, 'latest');
    }
  }

  for (const record of restingHeartRateRecords) {
    if (record.beatsPerMinute >= 20 && record.beatsPerMinute <= 240) {
      addMetric(totals, 'resting_heart_rate', resolveDate(record.time), record.beatsPerMinute, 'latest');
    }
  }

  for (const record of hrvRecords) {
    if (record.heartRateVariabilityMillis >= 0 && record.heartRateVariabilityMillis <= 1000) {
      addMetric(totals, 'hrv_ms', resolveDate(record.time), record.heartRateVariabilityMillis, 'latest');
    }
  }

  for (const record of oxygenRecords) {
    const spo2 = normalizePercentage(record.percentage);
    if (spo2 >= 50 && spo2 <= 100) {
      addMetric(totals, 'oxygen_saturation', resolveDate(record.time), spo2, 'latest');
    }
  }

  for (const record of respiratoryRecords) {
    if (record.rate >= 1 && record.rate <= 100) {
      addMetric(totals, 'respiratory_rate', resolveDate(record.time), record.rate, 'latest');
    }
  }

  for (const [date, samples] of heartRateSamples) {
    if (samples.length > 0) {
      const avg = samples.reduce((sum, value) => sum + value, 0) / samples.length;
      if (avg >= 20 && avg <= 240) {
        addMetric(totals, 'average_heart_rate', date, avg, 'latest');
      }
    }
  }

  for (const [date, intervals] of sleepIntervals) {
    const merged: Array<[number, number]> = [];
    intervals.sort((a, b) => a[0] - b[0]).forEach(([startMs, endMs]) => {
      const last = merged[merged.length - 1];
      if (last && startMs <= last[1]) last[1] = Math.max(last[1], endMs);
      else merged.push([startMs, endMs]);
    });
    const totalMinutes = merged.reduce((sum, [a, b]) => sum + b - a, 0) / 60000;
    const minutes = Math.min(1440, Math.max(0, totalMinutes));
    if (minutes > 0) {
      addMetric(totals, 'sleep_minutes', date, minutes, 'latest');
    }
  }

  for (const record of exerciseRecords) {
    const metadataId = record.metadata?.id;
    const id = typeof metadataId === 'string' ? metadataId : `${record.startTime}:${record.exerciseType}`;
    const rawDuration = Math.round((new Date(record.endTime).getTime() - new Date(record.startTime).getTime()) / 1000);
    const duration = Math.min(86400, Math.max(0, rawDuration));
    const workoutDate = resolveDate(record.startTime);
    if (duration > 0 && workoutDate) {
      workoutSeconds.set(workoutDate, (workoutSeconds.get(workoutDate) || 0) + duration);
      workouts.push({
        id,
        name: record.title || `Exercise ${record.exerciseType}`,
        started_at: record.startTime,
        duration,
        calories: 0,
        distance: 0,
      });
    }
  }

  for (const [date, seconds] of workoutSeconds) {
    const activeMins = Math.min(1440, Math.max(0, seconds / 60));
    if (activeMins > 0) {
      addMetric(totals, 'active_minutes', date, activeMins, 'latest');
    }
  }

  const metrics: HealthMetric[] = [];
  for (const [mapKey, rawValue] of totals) {
    const separator = mapKey.lastIndexOf(':');
    const key = mapKey.slice(0, separator);
    const date = mapKey.slice(separator + 1);
    const sanitized = sanitizeMetric(key, rawValue, date);
    if (sanitized) {
      metrics.push(sanitized);
    }
  }

  return {
    metrics: metrics.slice(0, 500),
    workouts: workouts.slice(0, 100),
  };
}
