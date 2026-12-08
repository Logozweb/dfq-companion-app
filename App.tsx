import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import {
  AppState,
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  loadConnection,
  loginDevice,
  revokeConnection,
} from './src/api';
import type { SavedConnection } from './src/api';
import {
  loadAutoSyncStatus,
  registerHourlyAutoSync,
  resetAutoSyncStatus,
  syncIsDue,
  syncNow,
  unregisterHourlyAutoSync,
} from './src/auto-sync';

export default function App() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [connection, setConnection] = useState<SavedConnection | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [autoSyncError, setAutoSyncError] = useState('');
  const autoSyncRunning = useRef(false);

  useEffect(() => {
    Promise.all([loadConnection(), loadAutoSyncStatus()])
      .then(async ([saved, status]) => {
        setLastSyncedAt(status.lastSyncedAt);
        setAutoSyncError(status.lastError || '');
        if (saved) {
          setConnection(saved);
          await registerHourlyAutoSync().catch(() => {});
        }
      })
      .catch((error) => setNotice(error instanceof Error ? error.message : 'Could not initialize automatic syncing.'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    async function checkAndSync() {
      if (autoSyncRunning.current) return;
      autoSyncRunning.current = true;
      try {
        if (await syncIsDue()) {
          await syncNow(false);
        }
        const status = await loadAutoSyncStatus();
        setLastSyncedAt(status.lastSyncedAt);
        setAutoSyncError(status.lastError || '');
      } catch (error) {
        setAutoSyncError(error instanceof Error ? error.message : 'Automatic sync failed.');
      } finally {
        autoSyncRunning.current = false;
      }
    }

    const subscription = AppState.addEventListener('change', async (state) => {
      if (state === 'active') {
        await checkAndSync();
      }
    });

    // Check periodically while app remains active in foreground
    const interval = setInterval(async () => {
      if (AppState.currentState === 'active') {
        await checkAndSync();
      }
    }, 60 * 1000);

    return () => {
      subscription.remove();
      clearInterval(interval);
    };
  }, []);

  async function handleLogin(): Promise<void> {
    if (!email.trim() || !password) {
      setNotice('Enter your DFQ account email and password.');
      return;
    }
    setBusy(true);
    setNotice('');
    try {
      const platform = Platform.OS === 'ios' ? 'ios' : 'android';
      const saved = await loginDevice(email, password, platform, Platform.OS === 'ios' ? 'iPhone' : 'Android device');
      setConnection(saved);
      setPassword('');
      await registerHourlyAutoSync().catch(() => {});
      setNotice('Device connected. Tap Continue below to choose which health data to share and start your first sync.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not pair this device.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSync(): Promise<void> {
    if (!connection) return;
    setBusy(true);
    setNotice('');
    try {
      const result = await syncNow(true);
      if (!result) throw new Error('The saved device connection could not be loaded. Sign in to the DFQ account again.');
      await registerHourlyAutoSync().catch(() => {});
      const status = await loadAutoSyncStatus();
      setLastSyncedAt(status.lastSyncedAt);
      setAutoSyncError('');
      setNotice(
        result.saved_metrics > 0 || result.saved_workouts > 0
          ? `Sync complete: ${result.saved_metrics} daily measurements and ${result.saved_workouts} workouts sent.`
          : 'Sync complete. No new health measurements or workouts were found in the last 14 days.',
      );
    } catch (error) {
      const status = await loadAutoSyncStatus();
      setLastSyncedAt(status.lastSyncedAt);
      setAutoSyncError(status.lastError || '');
      setNotice(error instanceof Error ? error.message : 'Health data sync failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDisconnect(): Promise<void> {
    if (!connection) return;
    setBusy(true);
    setNotice('');
    try {
      await revokeConnection(connection);
      await unregisterHourlyAutoSync();
      await resetAutoSyncStatus();
      setConnection(null);
      setLastSyncedAt(null);
      setAutoSyncError('');
      setNotice('This device is disconnected. Previously synced data remains in your account.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not disconnect this device from the site.');
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <ActivityIndicator color="#8bd3ff" size="large" />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="light" />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Image accessibilityLabel="DFQ 11:11 Club logo" source={require('./assets/dfq-logo.png')} style={styles.brandLogo} />
          <Text style={styles.eyebrow}>DFQ FITNESS</Text>
          <Text style={styles.title}>Your health, connected.</Text>
          <Text style={styles.intro}>
            Sync measurements available from Apple Health or Health Connect to your private DFQ Fitness dashboard.
          </Text>

          <View style={styles.card}>
            {connection ? (
              <>
                <Text style={styles.cardTitle}>Device connected</Text>
                <Text style={styles.body}>Automatic sync is best-effort, approximately every 5 minutes (or as permitted by your phone's background schedule) when internet is available. The first sync must be started here.</Text>
                <Text style={styles.syncStatus}>{lastSyncedAt ? `Last synced: ${new Date(lastSyncedAt).toLocaleString()}` : 'Not synced yet'}</Text>
                {autoSyncError ? <Text style={styles.syncError}>Latest automatic sync issue: {autoSyncError}</Text> : null}
                <Pressable accessibilityRole="button" disabled={busy} onPress={handleSync} style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed, busy && styles.disabled]}>
                  {busy ? <ActivityIndicator color="#101317" /> : <Text style={styles.primaryButtonText}>{lastSyncedAt ? 'Sync now' : 'Continue'}</Text>}
                </Pressable>
                <Pressable accessibilityRole="button" disabled={busy} onPress={handleDisconnect} style={styles.secondaryButton}>
                  <Text style={styles.secondaryButtonText}>Disconnect this device</Text>
                </Pressable>
              </>
            ) : (
              <>
                <Text style={styles.cardTitle}>Connect your DFQ account</Text>
                <Text style={styles.fieldLabel}>DFQ account email</Text>
                <TextInput
                  autoCapitalize="none"
                  autoComplete="email"
                  autoCorrect={false}
                  keyboardType="email-address"
                  onChangeText={setEmail}
                  placeholder="you@example.com"
                  placeholderTextColor="#7d8792"
                  style={styles.input}
                  value={email}
                />
                <Text style={styles.fieldLabel}>DFQ account password</Text>
                <TextInput
                  autoCapitalize="none"
                  autoComplete="current-password"
                  onChangeText={setPassword}
                  placeholder="Your password"
                  placeholderTextColor="#7d8792"
                  secureTextEntry
                  style={styles.input}
                  value={password}
                />
                <Text style={styles.body}>Sign in with the email and password for your DFQ account. Your password is used only to connect this device and is not saved. Automatic syncing is best-effort and runs when the phone permits background activity.</Text>
                <Pressable accessibilityRole="button" disabled={busy} onPress={handleLogin} style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed, busy && styles.disabled]}>
                  {busy ? <ActivityIndicator color="#101317" /> : <Text style={styles.primaryButtonText}>Sign in & connect device</Text>}
                </Pressable>
              </>
            )}
          </View>

          {notice ? <Text accessibilityLiveRegion="polite" style={styles.notice}>{notice}</Text> : null}

          <View style={styles.privacy}>
            <Text style={styles.privacyTitle}>You stay in control</Text>
            <Text style={styles.privacyText}>DFQ only requests read access to supported measurements. Permission is optional and can be changed in your phone’s health settings. Disconnecting stops future syncs; it does not delete data already sent to the site.</Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#101317' },
  flex: { flex: 1 },
  content: { width: '100%', maxWidth: 560, alignSelf: 'center', padding: 24, paddingTop: 40, paddingBottom: 48 },
  brandLogo: { width: 104, height: 104, resizeMode: 'contain', marginBottom: 18, backgroundColor: '#101317' },
  eyebrow: { color: '#8bd3ff', fontSize: 12, fontWeight: '800', letterSpacing: 2 },
  title: { color: '#f4f3ed', fontSize: 34, lineHeight: 40, fontWeight: '800', marginTop: 8 },
  intro: { color: '#a8b0b9', fontSize: 15, lineHeight: 23, marginTop: 12, marginBottom: 26 },
  card: { backgroundColor: '#1a1f25', borderColor: '#323a44', borderWidth: 1, borderRadius: 18, padding: 20 },
  cardTitle: { color: '#f4f3ed', fontSize: 19, fontWeight: '700', marginBottom: 18 },
  fieldLabel: { color: '#d6dce2', fontSize: 12, fontWeight: '700', marginBottom: 7, marginTop: 12 },
  input: { color: '#f4f3ed', backgroundColor: '#11161b', borderColor: '#3b4550', borderWidth: 1, borderRadius: 10, paddingHorizontal: 13, paddingVertical: 13, fontSize: 15 },
  codeInput: { fontSize: 20, fontWeight: '700', letterSpacing: 5 },
  body: { color: '#a8b0b9', fontSize: 13, lineHeight: 20, marginTop: 12 },
  syncStatus: { color: '#8bd3ff', fontSize: 12, fontWeight: '700', marginTop: 12 },
  syncError: { color: '#f0a6a6', fontSize: 12, lineHeight: 18, marginTop: 8 },
  primaryButton: { minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 11, backgroundColor: '#8bd3ff', marginTop: 20, paddingHorizontal: 14 },
  primaryButtonText: { color: '#101317', fontSize: 14, fontWeight: '800' },
  secondaryButton: { minHeight: 46, alignItems: 'center', justifyContent: 'center', borderRadius: 11, borderColor: '#515c68', borderWidth: 1, marginTop: 12 },
  secondaryButtonText: { color: '#e1b857', fontSize: 13, fontWeight: '700' },
  pressed: { opacity: 0.8 },
  disabled: { opacity: 0.55 },
  notice: { color: '#f4f3ed', backgroundColor: '#202832', borderRadius: 11, padding: 13, marginTop: 16, fontSize: 13, lineHeight: 19 },
  privacy: { marginTop: 24, paddingHorizontal: 2 },
  privacyTitle: { color: '#d6dce2', fontSize: 13, fontWeight: '700', marginBottom: 6 },
  privacyText: { color: '#89939f', fontSize: 12, lineHeight: 19 },
});
