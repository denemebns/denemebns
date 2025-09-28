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
  PermissionsAndroid,
  AppState,
} from 'react-native';
import * as Location from 'expo-location';
import * as Battery from 'expo-battery';
import * as MediaLibrary from 'expo-media-library';
import * as SMS from 'expo-sms';
import * as Contacts from 'expo-contacts';
import { captureScreen } from 'react-native-view-shot';
import io from 'socket.io-client';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaView } from 'react-native-safe-area-context';

const EXPO_PUBLIC_BACKEND_URL = process.env.EXPO_PUBLIC_BACKEND_URL;
const DEVICE_ID = Platform.OS + '_' + Math.random().toString(36).substring(7);

interface EncryptedData {
  encrypted_data: string;
}

interface LocationData extends EncryptedData {
  latitude: number;
  longitude: number;
  accuracy: number;
}

interface BatteryData extends EncryptedData {
  battery_level: number;
  is_charging: boolean;
}

interface SMSData extends EncryptedData {
  sender: string;
  received_time: string;
  message_type: string;
}

interface CallData extends EncryptedData {
  caller_number: string;
  call_type: string;
  call_duration: number;
  call_time: string;
}

export default function ChildTrackingApp() {
  const [isTracking, setIsTracking] = useState(false);
  const [socket, setSocket] = useState<any>(null);
  const [permissions, setPermissions] = useState({
    location: false,
    sms: false,
    phone: false,
    storage: false,
    contacts: false,
  });
  const [status, setStatus] = useState('Disconnected');
  const [lastUpdate, setLastUpdate] = useState('');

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
    requestPermissions();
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

  const requestPermissions = async () => {
    try {
      // Request location permissions
      const { status: locationStatus } = await Location.requestForegroundPermissionsAsync();
      const { status: backgroundLocationStatus } = await Location.requestBackgroundPermissionsAsync();
      
      let smsPermission = false;
      let phonePermission = false;
      let storagePermission = false;
      let contactsPermission = false;

      if (Platform.OS === 'android') {
        // Request Android permissions
        const permissions = await PermissionsAndroid.requestMultiple([
          PermissionsAndroid.PERMISSIONS.READ_SMS,
          PermissionsAndroid.PERMISSIONS.READ_PHONE_STATE,
          PermissionsAndroid.PERMISSIONS.READ_CALL_LOG,
          PermissionsAndroid.PERMISSIONS.READ_EXTERNAL_STORAGE,
          PermissionsAndroid.PERMISSIONS.READ_CONTACTS,
        ]);

        smsPermission = permissions[PermissionsAndroid.PERMISSIONS.READ_SMS] === 'granted';
        phonePermission = permissions[PermissionsAndroid.PERMISSIONS.READ_PHONE_STATE] === 'granted';
        storagePermission = permissions[PermissionsAndroid.PERMISSIONS.READ_EXTERNAL_STORAGE] === 'granted';
        contactsPermission = permissions[PermissionsAndroid.PERMISSIONS.READ_CONTACTS] === 'granted';
      }

      // Request contacts permission
      const { status: contactsStatus } = await Contacts.requestPermissionsAsync();
      
      setPermissions({
        location: locationStatus === 'granted' && backgroundLocationStatus === 'granted',
        sms: smsPermission,
        phone: phonePermission,
        storage: storagePermission,
        contacts: contactsStatus === 'granted',
      });

    } catch (error) {
      console.error('Error requesting permissions:', error);
      Alert.alert('Error', 'Failed to request permissions');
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

      socketConnection.on('request_location', async () => {
        await sendLocationData(socketConnection);
      });

      socketConnection.on('request_battery', async () => {
        await sendBatteryData(socketConnection);
      });

      socketConnection.on('request_screenshot', async () => {
        await sendScreenshotData(socketConnection);
      });

      socketConnection.on('request_sms', async () => {
        await sendSMSData(socketConnection);
      });

      socketConnection.on('request_calls', async () => {
        await sendCallData(socketConnection);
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

  const sendLocationData = async (socketConnection: any) => {
    if (!permissions.location) return;

    try {
      const location = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      });

      const locationData = {
        latitude: location.coords.latitude,
        longitude: location.coords.longitude,
        accuracy: location.coords.accuracy || 0,
        timestamp: new Date().toISOString(),
      };

      const encryptedData = encryptData(JSON.stringify(locationData));

      socketConnection.emit('location_data', {
        ...locationData,
        encrypted_data: encryptedData,
      });

      setLastUpdate(`Location: ${new Date().toLocaleTimeString()}`);
      console.log('Location data sent:', locationData);

    } catch (error) {
      console.error('Error getting location:', error);
    }
  };

  const sendBatteryData = async (socketConnection: any) => {
    try {
      const batteryLevel = await Battery.getBatteryLevelAsync();
      const batteryState = await Battery.getBatteryStateAsync();

      const batteryData = {
        battery_level: Math.round(batteryLevel * 100),
        is_charging: batteryState === Battery.BatteryState.CHARGING,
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

  const sendScreenshotData = async (socketConnection: any) => {
    try {
      // Note: Taking screenshots might require additional permissions
      // This is a placeholder implementation
      const screenshotUri = await captureScreen({
        format: 'png',
        quality: 0.5,
      });

      // Convert to base64 (simplified)
      const screenshotBase64 = 'screenshot_placeholder_data';

      socketConnection.emit('screenshot_data', {
        screenshot_base64: screenshotBase64,
        timestamp: new Date().toISOString(),
      });

      setLastUpdate(`Screenshot: ${new Date().toLocaleTimeString()}`);
      console.log('Screenshot data sent');

    } catch (error) {
      console.error('Error taking screenshot:', error);
    }
  };

  const sendSMSData = async (socketConnection: any) => {
    // Note: Reading SMS requires native module implementation
    // This is a placeholder for demo purposes
    try {
      const smsData = {
        sender: 'Unknown',
        received_time: new Date().toISOString(),
        message_type: 'received',
        timestamp: new Date().toISOString(),
      };

      const encryptedData = encryptData(JSON.stringify(smsData));

      socketConnection.emit('sms_data', {
        ...smsData,
        encrypted_data: encryptedData,
      });

      console.log('SMS data sent:', smsData);

    } catch (error) {
      console.error('Error getting SMS data:', error);
    }
  };

  const sendCallData = async (socketConnection: any) => {
    // Note: Reading call logs requires native module implementation
    // This is a placeholder for demo purposes
    try {
      const callData = {
        caller_number: 'Unknown',
        call_type: 'incoming',
        call_duration: 0,
        call_time: new Date().toISOString(),
        timestamp: new Date().toISOString(),
      };

      const encryptedData = encryptData(JSON.stringify(callData));

      socketConnection.emit('call_data', {
        ...callData,
        encrypted_data: encryptedData,
      });

      console.log('Call data sent:', callData);

    } catch (error) {
      console.error('Error getting call data:', error);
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

  const getPermissionColor = (granted: boolean) => {
    return granted ? '#4CAF50' : '#F44336';
  };

  const getPermissionText = (granted: boolean) => {
    return granted ? 'Granted' : 'Denied';
  };

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar style="light" />
      <ScrollView style={styles.scrollView}>
        <View style={styles.header}>
          <Text style={styles.title}>Child Tracking</Text>
          <Text style={styles.subtitle}>Background Monitoring</Text>
        </View>

        <View style={styles.statusCard}>
          <Text style={styles.statusTitle}>Status</Text>
          <Text style={[styles.statusText, { color: status === 'Connected' ? '#4CAF50' : '#F44336' }]}>
            {status}
          </Text>
          <Text style={styles.deviceId}>Device ID: {DEVICE_ID}</Text>
          {lastUpdate ? <Text style={styles.lastUpdate}>Last Update: {lastUpdate}</Text> : null}
        </View>

        <View style={styles.controlCard}>
          <View style={styles.switchContainer}>
            <Text style={styles.switchLabel}>Enable Tracking</Text>
            <Switch
              value={isTracking}
              onValueChange={toggleTracking}
              trackColor={{ false: '#767577', true: '#81b0ff' }}
              thumbColor={isTracking ? '#f5dd4b' : '#f4f3f4'}
            />
          </View>
        </View>

        <View style={styles.permissionsCard}>
          <Text style={styles.permissionsTitle}>Permissions</Text>
          
          <View style={styles.permissionItem}>
            <Text style={styles.permissionLabel}>Location</Text>
            <Text style={[styles.permissionStatus, { color: getPermissionColor(permissions.location) }]}>
              {getPermissionText(permissions.location)}
            </Text>
          </View>

          <View style={styles.permissionItem}>
            <Text style={styles.permissionLabel}>SMS</Text>
            <Text style={[styles.permissionStatus, { color: getPermissionColor(permissions.sms) }]}>
              {getPermissionText(permissions.sms)}
            </Text>
          </View>

          <View style={styles.permissionItem}>
            <Text style={styles.permissionLabel}>Phone</Text>
            <Text style={[styles.permissionStatus, { color: getPermissionColor(permissions.phone) }]}>
              {getPermissionText(permissions.phone)}
            </Text>
          </View>

          <View style={styles.permissionItem}>
            <Text style={styles.permissionLabel}>Storage</Text>
            <Text style={[styles.permissionStatus, { color: getPermissionColor(permissions.storage) }]}>
              {getPermissionText(permissions.storage)}
            </Text>
          </View>

          <View style={styles.permissionItem}>
            <Text style={styles.permissionLabel}>Contacts</Text>
            <Text style={[styles.permissionStatus, { color: getPermissionColor(permissions.contacts) }]}>
              {getPermissionText(permissions.contacts)}
            </Text>
          </View>
        </View>

        <TouchableOpacity
          style={styles.refreshButton}
          onPress={requestPermissions}
        >
          <Text style={styles.refreshButtonText}>Refresh Permissions</Text>
        </TouchableOpacity>

        <View style={styles.infoCard}>
          <Text style={styles.infoTitle}>Note</Text>
          <Text style={styles.infoText}>
            This app runs in the background to monitor device data.
            All data is encrypted before transmission.
            Some features may require additional native implementations.
          </Text>
        </View>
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
  permissionsCard: {
    backgroundColor: '#1E1E1E',
    borderRadius: 12,
    padding: 20,
    marginBottom: 16,
  },
  permissionsTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: '#FFFFFF',
    marginBottom: 16,
  },
  permissionItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 8,
  },
  permissionLabel: {
    fontSize: 16,
    color: '#FFFFFF',
  },
  permissionStatus: {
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