import { Platform } from 'react-native';
import type { HealthPayload } from '../api';

export type HealthReadOptions = {
  requestPermissions?: boolean;
};

export async function readHealthData(options: HealthReadOptions = {}): Promise<HealthPayload> {
  if (Platform.OS === 'ios') {
    const reader = await import('./ios');
    return reader.readIosHealthData(options);
  }
  if (Platform.OS === 'android') {
    const reader = await import('./android');
    return reader.readAndroidHealthData(options);
  }
  throw new Error('Health data syncing is available in the iOS and Android apps.');
}
