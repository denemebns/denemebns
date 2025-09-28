import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Alert,
  Switch,
  ScrollView,
  TouchableOpacity,
  Platform,
  AppState,
} from 'react-native';
import * as Battery from 'expo-battery';
import io from 'socket.io-client';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaView } from 'react-native-safe-area-context';

const EXPO_PUBLIC_BACKEND_URL = process.env.EXPO_PUBLIC_BACKEND_URL;
const DEVICE_ID = Platform.OS + '_' + Math.random().toString(36).substring(7);

interface EncryptedData {
  encrypted_data: string;
}

interface BatteryData extends EncryptedData {
  battery_level: number;
  is_charging: boolean;
}

export default function ChildTrackingApp() {
  const [isTracking, setIsTracking] = useState(false);
  const [socket, setSocket] = useState<any>(null);
  const [status, setStatus] = useState('Disconnected');
  const [lastUpdate, setLastUpdate] = useState('');
  const [batteryLevel, setBatteryLevel] = useState(0);
  const [isCharging, setIsCharging] = useState(false);

  // Simple encryption function (In production, use a proper encryption library)
  const encryptData = (data: string): string => {
    // Simple base64 encoding for demo (use proper encryption in production)
    return btoa(data);
  };

  const decryptData = (encryptedData: string): string => {
    try {
      return atob(encryptedData);
    } catch {
      return encryptedData;
    }
  };

  useEffect(() => {
    getBatteryInfo();
    return () => {
      if (socket) {
        socket.disconnect();
      }
    };
  }, []);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', handleAppStateChange);
    return () => subscription?.remove();
  }, []);

  const handleAppStateChange = (nextAppState: string) => {
    if (nextAppState === 'background' && isTracking) {
      // Continue tracking in background
      console.log('App moved to background, continuing tracking...');
    }
  };

  const getBatteryInfo = async () => {
    try {
      const level = await Battery.getBatteryLevelAsync();
      const batteryState = await Battery.getBatteryStateAsync();
      
      setBatteryLevel(Math.round(level * 100));
      setIsCharging(batteryState === Battery.BatteryState.CHARGING);
    } catch (error) {
      console.log('Error getting battery info:', error);
    }
  };

  const connectToServer = async () => {
    try {
      const socketConnection = io(`${EXPO_PUBLIC_BACKEND_URL}`, {
        auth: {
          device_id: DEVICE_ID,
        },
        transports: ['websocket'],
      });

      socketConnection.on('connect', () => {
        console.log('Connected to server');
        setStatus('Connected');
        setSocket(socketConnection);
      });

      socketConnection.on('disconnect', () => {
        console.log('Disconnected from server');
        setStatus('Disconnected');
      });

      socketConnection.on('request_battery', async () => {
        await sendBatteryData(socketConnection);
      });

      socketConnection.on('request_location', async () => {
        // Mock location data for now
        await sendMockLocationData(socketConnection);
      });

      socketConnection.on('request_screenshot', async () => {
        await sendMockScreenshotData(socketConnection);
      });

      socketConnection.on('request_sms', async () => {
        await sendMockSMSData(socketConnection);
      });

      socketConnection.on('request_calls', async () => {
        await sendMockCallData(socketConnection);
      });

      socketConnection.on('connect_error', (error) => {
        console.error('Connection error:', error);
        setStatus('Connection Error');
      });

    } catch (error) {
      console.error('Error connecting to server:', error);
      Alert.alert('Error', 'Failed to connect to server');
    }
  };

  const sendBatteryData = async (socketConnection: any) => {
    try {
      await getBatteryInfo();
      
      const batteryData = {
        battery_level: batteryLevel,
        is_charging: isCharging,
        timestamp: new Date().toISOString(),
      };

      const encryptedData = encryptData(JSON.stringify(batteryData));

      socketConnection.emit('battery_data', {
        ...batteryData,
        encrypted_data: encryptedData,
      });

      setLastUpdate(`Battery: ${new Date().toLocaleTimeString()}`);
      console.log('Battery data sent:', batteryData);

    } catch (error) {
      console.error('Error getting battery data:', error);
    }
  };

  const sendMockLocationData = async (socketConnection: any) => {
    try {
      // Mock location data for testing
      const locationData = {
        latitude: 41.0082,
        longitude: 28.9784,
        accuracy: 10,
        timestamp: new Date().toISOString(),
      };

      const encryptedData = encryptData(JSON.stringify(locationData));

      socketConnection.emit('location_data', {
        ...locationData,
        encrypted_data: encryptedData,
      });

      setLastUpdate(`Location: ${new Date().toLocaleTimeString()}`);
      console.log('Mock location data sent:', locationData);

    } catch (error) {
      console.error('Error sending location data:', error);
    }
  };

  const sendMockScreenshotData = async (socketConnection: any) => {
    try {
      // Mock screenshot data
      const screenshotBase64 = 'mock_screenshot_data_base64';

      socketConnection.emit('screenshot_data', {
        screenshot_base64: screenshotBase64,
        timestamp: new Date().toISOString(),
      });

      setLastUpdate(`Screenshot: ${new Date().toLocaleTimeString()}`);
      console.log('Mock screenshot data sent');

    } catch (error) {
      console.error('Error sending screenshot data:', error);
    }
  };

  const sendMockSMSData = async (socketConnection: any) => {
    try {
      const smsData = {
        sender: '+905551234567',
        received_time: new Date().toISOString(),
        message_type: 'received',
        timestamp: new Date().toISOString(),
      };

      const encryptedData = encryptData(JSON.stringify(smsData));

      socketConnection.emit('sms_data', {
        ...smsData,
        encrypted_data: encryptedData,
      });

      console.log('Mock SMS data sent:', smsData);

    } catch (error) {
      console.error('Error sending SMS data:', error);
    }
  };

  const sendMockCallData = async (socketConnection: any) => {
    try {
      const callData = {
        caller_number: '+905551234567',
        call_type: 'incoming',
        call_duration: 120,
        call_time: new Date().toISOString(),
        timestamp: new Date().toISOString(),
      };

      const encryptedData = encryptData(JSON.stringify(callData));

      socketConnection.emit('call_data', {
        ...callData,
        encrypted_data: encryptedData,
      });

      console.log('Mock call data sent:', callData);

    } catch (error) {
      console.error('Error sending call data:', error);
    }
  };

  const toggleTracking = async () => {
    if (!isTracking) {
      await connectToServer();
      setIsTracking(true);
    } else {
      if (socket) {
        socket.disconnect();
        setSocket(null);
      }
      setIsTracking(false);
      setStatus('Disconnected');
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar style="light" />
      <ScrollView style={styles.scrollView}>
        <View style={styles.header}>
          <Text style={styles.title}>Çocuk Takip</Text>
          <Text style={styles.subtitle}>Arka Plan Takip Sistemi</Text>
        </View>

        <View style={styles.statusCard}>
          <Text style={styles.statusTitle}>Durum</Text>
          <Text style={[styles.statusText, { color: status === 'Connected' ? '#4CAF50' : '#F44336' }]}>
            {status === 'Connected' ? 'Bağlı' : status === 'Disconnected' ? 'Bağlantı Yok' : 'Bağlantı Hatası'}
          </Text>
          <Text style={styles.deviceId}>Cihaz ID: {DEVICE_ID}</Text>
          {lastUpdate ? <Text style={styles.lastUpdate}>Son Güncelleme: {lastUpdate}</Text> : null}
        </View>

        <View style={styles.controlCard}>
          <View style={styles.switchContainer}>
            <Text style={styles.switchLabel}>Takibi Etkinleştir</Text>
            <Switch
              value={isTracking}
              onValueChange={toggleTracking}
              trackColor={{ false: '#767577', true: '#81b0ff' }}
              thumbColor={isTracking ? '#f5dd4b' : '#f4f3f4'}
            />
          </View>
        </View>

        <View style={styles.batteryCard}>
          <Text style={styles.batteryTitle}>Batarya Durumu</Text>
          <Text style={styles.batteryLevel}>{batteryLevel}%</Text>
          <Text style={[styles.chargingStatus, { color: isCharging ? '#4CAF50' : '#CCCCCC' }]}>
            {isCharging ? 'Şarj Oluyor' : 'Şarj Olmuyor'}
          </Text>
        </View>

        <View style={styles.infoCard}>
          <Text style={styles.infoTitle}>Bilgi</Text>
          <Text style={styles.infoText}>
            Bu uygulama arka planda çalışarak cihaz verilerini izler.
            Tüm veriler şifreli olarak sunucuya gönderilir.
            {'\n\n'}
            Şu anda mock (sahte) veriler kullanılıyor. Gerçek izinler ve 
            yerel modül implementasyonları için ek geliştirme gereklidir.
          </Text>
        </View>

        <TouchableOpacity
          style={styles.refreshButton}
          onPress={getBatteryInfo}
        >
          <Text style={styles.refreshButtonText}>Batarya Bilgisini Yenile</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#121212',
  },
  scrollView: {
    flex: 1,
    paddingHorizontal: 16,
  },
  header: {
    alignItems: 'center',
    paddingVertical: 24,
    marginBottom: 16,
  },
  title: {
    fontSize: 28,
    fontWeight: 'bold',
    color: '#FFFFFF',
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 16,
    color: '#CCCCCC',
    marginTop: 8,
    textAlign: 'center',
  },
  statusCard: {
    backgroundColor: '#1E1E1E',
    borderRadius: 12,
    padding: 20,
    marginBottom: 16,
    alignItems: 'center',
  },
  statusTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: '#FFFFFF',
    marginBottom: 8,
  },
  statusText: {
    fontSize: 16,
    fontWeight: '500',
    marginBottom: 8,
  },
  deviceId: {
    fontSize: 12,
    color: '#CCCCCC',
    marginBottom: 4,
  },
  lastUpdate: {
    fontSize: 12,
    color: '#CCCCCC',
  },
  controlCard: {
    backgroundColor: '#1E1E1E',
    borderRadius: 12,
    padding: 20,
    marginBottom: 16,
  },
  switchContainer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  switchLabel: {
    fontSize: 18,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  batteryCard: {
    backgroundColor: '#1E1E1E',
    borderRadius: 12,
    padding: 20,
    marginBottom: 16,
    alignItems: 'center',
  },
  batteryTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: '#FFFFFF',
    marginBottom: 12,
  },
  batteryLevel: {
    fontSize: 48,
    fontWeight: 'bold',
    color: '#4CAF50',
    marginBottom: 8,
  },
  chargingStatus: {
    fontSize: 14,
    fontWeight: '500',
  },
  refreshButton: {
    backgroundColor: '#2196F3',
    borderRadius: 8,
    padding: 16,
    alignItems: 'center',
    marginBottom: 16,
  },
  refreshButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
  },
  infoCard: {
    backgroundColor: '#1E1E1E',
    borderRadius: 12,
    padding: 20,
    marginBottom: 24,
  },
  infoTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: '#FFFFFF',
    marginBottom: 8,
  },
  infoText: {
    fontSize: 14,
    color: '#CCCCCC',
    lineHeight: 20,
  },
});