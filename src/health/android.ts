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

function dateKey(value: string): string {
  return value.slice(0, 10);
}

function addMetric(metrics: Map<string, number>, key: string, date: string, value: number, mode: 'sum' | 'latest' = 'sum'): void {
  const mapKey = `${key}:${date}`;
  const previous = metrics.get(mapKey);
  if (previous === undefined || mode === 'latest') metrics.set(mapKey, value);
  else metrics.set(mapKey, previous + value);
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

  for (const record of stepsRecords) addMetric(totals, 'steps', dateKey(record.startTime), record.count);
  for (const record of distanceRecords) addMetric(totals, 'distance_meters', dateKey(record.startTime), record.distance.inMeters);
  for (const record of activeCaloriesRecords) addMetric(totals, 'active_calories', dateKey(record.startTime), record.energy.inKilocalories);
  for (const record of totalCaloriesRecords) addMetric(totals, 'total_calories', dateKey(record.startTime), record.energy.inKilocalories);

  const heartRateSamples = new Map<string, number[]>();
  const sleepIntervals = new Map<string, Array<[number, number]>>();
  for (const record of sleepRecords) {
    const startMs = new Date(record.startTime).getTime();
    const endMs = new Date(record.endTime).getTime();
    const key = dateKey(record.endTime);
    const intervals = sleepIntervals.get(key) || [];
    intervals.push([startMs, endMs]);
    sleepIntervals.set(key, intervals);
  }
  for (const record of heartRateRecords) {
    for (const sample of record.samples) {
      const key = dateKey(sample.time);
      const samples = heartRateSamples.get(key) || [];
      samples.push(sample.beatsPerMinute);
      heartRateSamples.set(key, samples);
    }
  }
  for (const record of weightRecords) {
    addMetric(totals, 'weight_kg', dateKey(record.time), record.weight.inKilograms, 'latest');
  }
  for (const record of bodyFatRecords) {
    addMetric(totals, 'body_fat_percent', dateKey(record.time), record.percentage * 100, 'latest');
  }
  for (const record of restingHeartRateRecords) {
    addMetric(totals, 'resting_heart_rate', dateKey(record.time), record.beatsPerMinute, 'latest');
  }
  for (const record of hrvRecords) {
    addMetric(totals, 'hrv_ms', dateKey(record.time), record.heartRateVariabilityMillis, 'latest');
  }
  for (const record of oxygenRecords) {
    addMetric(totals, 'oxygen_saturation', dateKey(record.time), record.percentage * 100, 'latest');
  }
  for (const record of respiratoryRecords) {
    addMetric(totals, 'respiratory_rate', dateKey(record.time), record.rate, 'latest');
  }
  for (const [date, samples] of heartRateSamples) {
    addMetric(totals, 'average_heart_rate', date, samples.reduce((sum, value) => sum + value, 0) / samples.length, 'latest');
  }
  for (const [date, intervals] of sleepIntervals) {
    const merged: Array<[number, number]> = [];
    intervals.sort((a, b) => a[0] - b[0]).forEach(([startMs, endMs]) => {
      const last = merged[merged.length - 1];
      if (last && startMs <= last[1]) last[1] = Math.max(last[1], endMs);
      else merged.push([startMs, endMs]);
    });
    addMetric(totals, 'sleep_minutes', date, merged.reduce((sum, [a, b]) => sum + b - a, 0) / 60000, 'latest');
  }

  for (const record of exerciseRecords) {
    const metadataId = record.metadata?.id;
    const id = typeof metadataId === 'string' ? metadataId : `${record.startTime}:${record.exerciseType}`;
    const duration = Math.max(0, Math.round((new Date(record.endTime).getTime() - new Date(record.startTime).getTime()) / 1000));
    const workoutDate = dateKey(record.startTime);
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
  for (const [date, seconds] of workoutSeconds) addMetric(totals, 'active_minutes', date, seconds / 60, 'latest');

  const metrics: HealthMetric[] = [];
  for (const [mapKey, rawValue] of totals) {
    const separator = mapKey.lastIndexOf(':');
    const key = mapKey.slice(0, separator);
    const date = mapKey.slice(separator + 1);
    metrics.push({ key, value: Number(rawValue.toFixed(3)), date });
  }
  return { metrics, workouts };
}
