import * as SecureStore from 'expo-secure-store';

const API_KEY = 'dfq_api_base';
const TOKEN_KEY = 'dfq_device_token';
const API_BASE = 'https://portal.dfqclub.com/wp-json/dfq-core/v1';

export type HealthMetric = {
  key: string;
  value: number;
  date: string;
};

export type HealthWorkout = {
  id: string;
  name: string;
  started_at: string;
  duration: number;
  calories: number;
  distance: number;
};

export type HealthPayload = {
  metrics: HealthMetric[];
  workouts: HealthWorkout[];
};

export type SavedConnection = {
  apiBase: string;
  deviceToken: string;
};

async function requestJson<T>(url: string, init: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`The app could not establish a secure connection to the site (${reason}). Check the site address, certificate, and network settings.`);
  }

  const body = await response.json().catch(() => ({})) as { message?: string } & T;
  if (!response.ok) {
    throw new Error(body.message || `The site returned an error (${response.status}).`);
  }
  return body;
}

export async function loadConnection(): Promise<SavedConnection | null> {
  const [apiBase, deviceToken] = await Promise.all([
    SecureStore.getItemAsync(API_KEY),
    SecureStore.getItemAsync(TOKEN_KEY),
  ]);
  return apiBase && deviceToken ? { apiBase, deviceToken } : null;
}

export async function loginDevice(email: string, password: string, platform: 'ios' | 'android', deviceName: string): Promise<SavedConnection> {
  const result = await requestJson<{ device_token: string }>(`${API_BASE}/health/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: email.trim(), password, platform, device_name: deviceName }),
  });

  if (!result.device_token || !/^[a-f0-9]{64}$/i.test(result.device_token)) {
    throw new Error('The site returned an invalid device token. Please sign in again.');
  }

  await Promise.all([
    SecureStore.setItemAsync(API_KEY, API_BASE),
    SecureStore.setItemAsync(TOKEN_KEY, result.device_token),
  ]);
  return { apiBase: API_BASE, deviceToken: result.device_token };
}

export async function syncHealthData(connection: SavedConnection, data: HealthPayload): Promise<{ saved_metrics: number; saved_workouts: number }> {
  return requestJson(`${connection.apiBase}/health/sync`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-DFQ-Device-Token': connection.deviceToken,
    },
    body: JSON.stringify(data),
  });
}

export async function revokeConnection(connection: SavedConnection): Promise<void> {
  await requestJson(`${connection.apiBase}/health/device`, {
    method: 'DELETE',
    headers: { 'X-DFQ-Device-Token': connection.deviceToken },
  });
  await Promise.all([SecureStore.deleteItemAsync(API_KEY), SecureStore.deleteItemAsync(TOKEN_KEY)]);
}
