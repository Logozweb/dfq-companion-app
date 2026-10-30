import * as BackgroundTask from 'expo-background-task';
import * as SecureStore from 'expo-secure-store';
import * as TaskManager from 'expo-task-manager';
import { loadConnection, syncHealthData } from './api';
import { readHealthData } from './health';

const TASK_NAME = 'dfq-periodic-health-sync';
const SYNC_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes
const LAST_SYNC_KEY = 'dfq_last_successful_sync';
const LAST_ATTEMPT_KEY = 'dfq_last_sync_attempt';
const LAST_ERROR_KEY = 'dfq_last_sync_error';

export type AutoSyncStatus = {
  lastSyncedAt: string | null;
  lastError: string | null;
};

let currentSync: Promise<{ saved_metrics: number; saved_workouts: number } | null> | null = null;

async function runSync(requestPermissions: boolean): Promise<{ saved_metrics: number; saved_workouts: number } | null> {
  if (currentSync) return currentSync;
  currentSync = (async () => {
    const connection = await loadConnection();
    if (!connection) return null;

    await SecureStore.setItemAsync(LAST_ATTEMPT_KEY, new Date().toISOString());
    try {
      const data = await readHealthData({ requestPermissions });
      if (!data.metrics.length && !data.workouts.length) {
        if (requestPermissions) {
          throw new Error('No health records were shared for the last 14 days. Check permissions and connected data sources.');
        }
        return null;
      }

      const result = await syncHealthData(connection, data);
      const syncedAt = new Date().toISOString();
      await Promise.all([
        SecureStore.setItemAsync(LAST_SYNC_KEY, syncedAt),
        SecureStore.deleteItemAsync(LAST_ERROR_KEY),
      ]);
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Health data sync failed.';
      await SecureStore.setItemAsync(LAST_ERROR_KEY, message);
      throw error;
    }
  })();

  try {
    return await currentSync;
  } finally {
    currentSync = null;
  }
}

TaskManager.defineTask(TASK_NAME, async ({ error }) => {
  if (error) {
    await SecureStore.setItemAsync(LAST_ERROR_KEY, error.message);
    return BackgroundTask.BackgroundTaskResult.Failed;
  }

  try {
    const status = await loadAutoSyncStatus();
    if (!status.lastSyncedAt || Date.now() - new Date(status.lastSyncedAt).getTime() < SYNC_INTERVAL_MS) {
      return BackgroundTask.BackgroundTaskResult.Success;
    }

    await runSync(false);
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch (error) {
    console.error('DFQ background health sync failed:', error);
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

export async function registerHourlyAutoSync(): Promise<void> {
  const status = await BackgroundTask.getStatusAsync();
  if (status !== BackgroundTask.BackgroundTaskStatus.Available) {
    throw new Error('Automatic background syncing is restricted by this device.');
  }
  if (!(await TaskManager.isTaskRegisteredAsync(TASK_NAME))) {
    // 15 minutes is the minimum allowable background task interval on mobile OS
    await BackgroundTask.registerTaskAsync(TASK_NAME, { minimumInterval: 15 });
  }
}

export async function unregisterHourlyAutoSync(): Promise<void> {
  if (await TaskManager.isTaskRegisteredAsync(TASK_NAME)) {
    await BackgroundTask.unregisterTaskAsync(TASK_NAME);
  }
}

export async function loadAutoSyncStatus(): Promise<AutoSyncStatus> {
  const [lastSyncedAt, lastError] = await Promise.all([
    SecureStore.getItemAsync(LAST_SYNC_KEY),
    SecureStore.getItemAsync(LAST_ERROR_KEY),
  ]);
  return { lastSyncedAt, lastError };
}

export async function resetAutoSyncStatus(): Promise<void> {
  await Promise.all([
    SecureStore.deleteItemAsync(LAST_SYNC_KEY),
    SecureStore.deleteItemAsync(LAST_ATTEMPT_KEY),
    SecureStore.deleteItemAsync(LAST_ERROR_KEY),
  ]);
}

export async function syncNow(requestPermissions = true): Promise<{ saved_metrics: number; saved_workouts: number } | null> {
  return runSync(requestPermissions);
}

export async function syncIsDue(): Promise<boolean> {
  const [connection, lastSyncedAt, lastAttemptAt] = await Promise.all([
    loadConnection(),
    SecureStore.getItemAsync(LAST_SYNC_KEY),
    SecureStore.getItemAsync(LAST_ATTEMPT_KEY),
  ]);
  if (!connection || !lastSyncedAt) return false;
  const lastAttempt = lastAttemptAt ? new Date(lastAttemptAt).getTime() : 0;
  return Date.now() - new Date(lastSyncedAt).getTime() >= SYNC_INTERVAL_MS
    && Date.now() - lastAttempt >= SYNC_INTERVAL_MS;
}
