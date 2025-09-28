from fastapi import FastAPI, APIRouter, WebSocket, WebSocketDisconnect, HTTPException, Depends
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from dotenv import load_dotenv
from starlette.middleware.cors import CORSMiddleware
from motor.motor_asyncio import AsyncIOMotorClient
import os
import logging
import json
import asyncio
from pathlib import Path
from pydantic import BaseModel, Field
from typing import List, Dict, Optional, Any
import uuid
from datetime import datetime, timedelta
import hashlib
import base64
import socketio
from cryptography.fernet import Fernet
import jwt
from cryptography.fernet import Fernet
import jwt

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / '.env')

# MongoDB connection
mongo_url = os.environ['MONGO_URL']
client = AsyncIOMotorClient(mongo_url)
db = client[os.environ['DB_NAME']]

# JWT Secret
JWT_SECRET = os.environ.get('JWT_SECRET', 'your-secret-key-here')
JWT_ALGORITHM = 'HS256'
JWT_EXPIRATION_HOURS = 24

# Encryption key for data
ENCRYPTION_KEY = os.environ.get('ENCRYPTION_KEY', Fernet.generate_key().decode())
cipher_suite = Fernet(ENCRYPTION_KEY.encode() if isinstance(ENCRYPTION_KEY, str) else ENCRYPTION_KEY)

# FastAPI app
app = FastAPI(title="Child Tracking API")
api_router = APIRouter(prefix="/api")
security = HTTPBearer()

# Socket.IO server
sio = socketio.AsyncServer(
    async_mode='asgi',
    cors_allowed_origins="*",
    logger=True,
    engineio_logger=True
)
socket_app = socketio.ASGIApp(sio, app)

# Active connections storage
active_connections: Dict[str, Dict] = {}
data_collection_intervals: Dict[str, int] = {}  # device_id -> interval in seconds

# Models
class UserRegister(BaseModel):
    username: str
    email: str
    password: str
    user_type: str = "parent"  # parent or admin

class UserLogin(BaseModel):
    username: str
    password: str

class DeviceRegister(BaseModel):
    device_name: str
    device_id: str
    child_name: str

class LocationData(BaseModel):
    device_id: str
    latitude: float
    longitude: float
    accuracy: float
    timestamp: datetime = Field(default_factory=datetime.utcnow)
    encrypted_data: str

class ScreenshotData(BaseModel):
    device_id: str
    screenshot_base64: str
    timestamp: datetime = Field(default_factory=datetime.utcnow)
    encrypted_data: str

class BatteryData(BaseModel):
    device_id: str
    battery_level: int
    is_charging: bool
    timestamp: datetime = Field(default_factory=datetime.utcnow)
    encrypted_data: str

class SMSData(BaseModel):
    device_id: str
    sender: str
    received_time: datetime
    message_type: str = "received"  # received or sent
    timestamp: datetime = Field(default_factory=datetime.utcnow)
    encrypted_data: str

class CallData(BaseModel):
    device_id: str
    caller_number: str
    call_type: str  # incoming, outgoing, missed
    call_duration: int  # in seconds
    call_time: datetime
    timestamp: datetime = Field(default_factory=datetime.utcnow)
    encrypted_data: str

class DataCollectionSettings(BaseModel):
    device_id: str
    location_interval: int = 300  # 5 minutes default
    screenshot_interval: int = 900  # 15 minutes default
    battery_interval: int = 600  # 10 minutes default

# Helper functions
def hash_password(password: str) -> str:
    return hashlib.sha256(password.encode('utf-8')).hexdigest()

def verify_password(password: str, hashed: str) -> bool:
    return hashlib.sha256(password.encode('utf-8')).hexdigest() == hashed

def create_jwt_token(user_id: str, username: str) -> str:
    payload = {
        'user_id': user_id,
        'username': username,
        'exp': datetime.utcnow() + timedelta(hours=JWT_EXPIRATION_HOURS)
    }
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGORITHM)

def verify_jwt_token(token: str) -> Dict:
    try:
        payload = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
        return payload
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Token expired")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail="Invalid token")

def encrypt_data(data: str) -> str:
    return cipher_suite.encrypt(data.encode()).decode()

def decrypt_data(encrypted_data: str) -> str:
    return cipher_suite.decrypt(encrypted_data.encode()).decode()

async def get_current_user(credentials: HTTPAuthorizationCredentials = Depends(security)):
    payload = verify_jwt_token(credentials.credentials)
    user = await db.users.find_one({"_id": payload["user_id"]})
    if not user:
        raise HTTPException(status_code=401, detail="User not found")
    return user

# Socket.IO events
@sio.event
async def connect(sid, environ, auth):
    logging.info(f"Client connected: {sid}")
    
    # Verify device authentication
    if not auth or 'device_id' not in auth:
        await sio.disconnect(sid)
        return False
    
    device_id = auth['device_id']
    device = await db.devices.find_one({"device_id": device_id})
    
    if not device:
        logging.warning(f"Unknown device trying to connect: {device_id}")
        await sio.disconnect(sid)
        return False
    
    # Store connection
    active_connections[sid] = {
        'device_id': device_id,
        'connected_at': datetime.utcnow(),
        'device_info': device
    }
    
    # Set default data collection interval
    data_collection_intervals[device_id] = 300  # 5 minutes default
    
    # Start data collection loop for this device
    asyncio.create_task(data_collection_loop(sid, device_id))
    
    logging.info(f"Device {device_id} connected successfully")
    return True

@sio.event
async def disconnect(sid):
    if sid in active_connections:
        device_id = active_connections[sid]['device_id']
        logging.info(f"Device {device_id} disconnected")
        del active_connections[sid]
        if device_id in data_collection_intervals:
            del data_collection_intervals[device_id]

@sio.event
async def location_data(sid, data):
    if sid not in active_connections:
        return
    
    try:
        # Decrypt the data
        decrypted_data = decrypt_data(data['encrypted_data'])
        location_info = json.loads(decrypted_data)
        
        # Store in database
        location_record = {
            **location_info,
            'device_id': active_connections[sid]['device_id'],
            'timestamp': datetime.utcnow(),
            'encrypted_data': data['encrypted_data']
        }
        
        await db.location_data.insert_one(location_record)
        logging.info(f"Location data received from {active_connections[sid]['device_id']}")
        
    except Exception as e:
        logging.error(f"Error processing location data: {e}")

@sio.event
async def screenshot_data(sid, data):
    if sid not in active_connections:
        return
    
    try:
        # Store screenshot data
        screenshot_record = {
            'device_id': active_connections[sid]['device_id'],
            'screenshot_base64': data['screenshot_base64'],
            'timestamp': datetime.utcnow(),
            'encrypted_data': data.get('encrypted_data', '')
        }
        
        await db.screenshot_data.insert_one(screenshot_record)
        logging.info(f"Screenshot data received from {active_connections[sid]['device_id']}")
        
    except Exception as e:
        logging.error(f"Error processing screenshot data: {e}")

@sio.event
async def battery_data(sid, data):
    if sid not in active_connections:
        return
    
    try:
        decrypted_data = decrypt_data(data['encrypted_data'])
        battery_info = json.loads(decrypted_data)
        
        battery_record = {
            **battery_info,
            'device_id': active_connections[sid]['device_id'],
            'timestamp': datetime.utcnow(),
            'encrypted_data': data['encrypted_data']
        }
        
        await db.battery_data.insert_one(battery_record)
        logging.info(f"Battery data received from {active_connections[sid]['device_id']}")
        
    except Exception as e:
        logging.error(f"Error processing battery data: {e}")

@sio.event
async def sms_data(sid, data):
    if sid not in active_connections:
        return
    
    try:
        decrypted_data = decrypt_data(data['encrypted_data'])
        sms_info = json.loads(decrypted_data)
        
        sms_record = {
            **sms_info,
            'device_id': active_connections[sid]['device_id'],
            'timestamp': datetime.utcnow(),
            'encrypted_data': data['encrypted_data']
        }
        
        await db.sms_data.insert_one(sms_record)
        logging.info(f"SMS data received from {active_connections[sid]['device_id']}")
        
    except Exception as e:
        logging.error(f"Error processing SMS data: {e}")

@sio.event
async def call_data(sid, data):
    if sid not in active_connections:
        return
    
    try:
        decrypted_data = decrypt_data(data['encrypted_data'])
        call_info = json.loads(decrypted_data)
        
        call_record = {
            **call_info,
            'device_id': active_connections[sid]['device_id'],
            'timestamp': datetime.utcnow(),
            'encrypted_data': data['encrypted_data']
        }
        
        await db.call_data.insert_one(call_record)
        logging.info(f"Call data received from {active_connections[sid]['device_id']}")
        
    except Exception as e:
        logging.error(f"Error processing call data: {e}")

# Data collection loop
async def data_collection_loop(sid: str, device_id: str):
    """Continuously request data from connected device"""
    while sid in active_connections:
        try:
            interval = data_collection_intervals.get(device_id, 300)
            
            # Request different types of data
            await sio.emit('request_location', room=sid)
            await asyncio.sleep(2)
            
            await sio.emit('request_battery', room=sid)
            await asyncio.sleep(2)
            
            # Request screenshot every few cycles
            if datetime.utcnow().minute % 15 == 0:  # Every 15 minutes
                await sio.emit('request_screenshot', room=sid)
                await asyncio.sleep(2)
            
            await sio.emit('request_sms', room=sid)
            await asyncio.sleep(2)
            
            await sio.emit('request_calls', room=sid)
            
            # Wait for the specified interval
            await asyncio.sleep(interval)
            
        except Exception as e:
            logging.error(f"Error in data collection loop for {device_id}: {e}")
            break

# API Routes
@api_router.get("/")
async def root():
    return {"message": "Child Tracking API", "status": "running"}

@api_router.post("/register")
async def register_user(user_data: UserRegister):
    # Check if user already exists
    existing_user = await db.users.find_one({"$or": [{"username": user_data.username}, {"email": user_data.email}]})
    if existing_user:
        raise HTTPException(status_code=400, detail="User already exists")
    
    # Create new user
    user_id = str(uuid.uuid4())
    hashed_password = hash_password(user_data.password)
    
    user_record = {
        "_id": user_id,
        "username": user_data.username,
        "email": user_data.email,
        "password": hashed_password,
        "user_type": user_data.user_type,
        "created_at": datetime.utcnow()
    }
    
    await db.users.insert_one(user_record)
    
    # Create JWT token
    token = create_jwt_token(user_id, user_data.username)
    
    return {"message": "User registered successfully", "token": token, "user_id": user_id}

@api_router.post("/login")
async def login_user(login_data: UserLogin):
    user = await db.users.find_one({"username": login_data.username})
    if not user or not verify_password(login_data.password, user["password"]):
        raise HTTPException(status_code=401, detail="Invalid credentials")
    
    token = create_jwt_token(user["_id"], user["username"])
    
    return {"message": "Login successful", "token": token, "user_id": user["_id"]}

@api_router.post("/register-device")
async def register_device(device_data: DeviceRegister, current_user = Depends(get_current_user)):
    # Check if device already exists
    existing_device = await db.devices.find_one({"device_id": device_data.device_id})
    if existing_device:
        raise HTTPException(status_code=400, detail="Device already registered")
    
    device_record = {
        "_id": str(uuid.uuid4()),
        "device_id": device_data.device_id,
        "device_name": device_data.device_name,
        "child_name": device_data.child_name,
        "parent_id": current_user["_id"],
        "registered_at": datetime.utcnow(),
        "is_active": True
    }
    
    await db.devices.insert_one(device_record)
    
    return {"message": "Device registered successfully", "device_id": device_data.device_id}

@api_router.get("/devices")
async def get_user_devices(current_user = Depends(get_current_user)):
    devices = await db.devices.find({"parent_id": current_user["_id"]}).to_list(100)
    return devices

@api_router.get("/device-data/{device_id}")
async def get_device_data(device_id: str, current_user = Depends(get_current_user)):
    # Verify device belongs to user
    device = await db.devices.find_one({"device_id": device_id, "parent_id": current_user["_id"]})
    if not device:
        raise HTTPException(status_code=404, detail="Device not found")
    
    # Get latest data from each collection
    location_data = await db.location_data.find({"device_id": device_id}).sort("timestamp", -1).limit(10).to_list(10)
    battery_data = await db.battery_data.find({"device_id": device_id}).sort("timestamp", -1).limit(5).to_list(5)
    sms_data = await db.sms_data.find({"device_id": device_id}).sort("timestamp", -1).limit(20).to_list(20)
    call_data = await db.call_data.find({"device_id": device_id}).sort("timestamp", -1).limit(20).to_list(20)
    screenshot_data = await db.screenshot_data.find({"device_id": device_id}).sort("timestamp", -1).limit(5).to_list(5)
    
    return {
        "device_info": device,
        "location_data": location_data,
        "battery_data": battery_data,
        "sms_data": sms_data,
        "call_data": call_data,
        "screenshot_data": screenshot_data
    }

@api_router.put("/data-collection-settings")
async def update_data_collection_settings(settings: DataCollectionSettings, current_user = Depends(get_current_user)):
    # Verify device belongs to user
    device = await db.devices.find_one({"device_id": settings.device_id, "parent_id": current_user["_id"]})
    if not device:
        raise HTTPException(status_code=404, detail="Device not found")
    
    # Update intervals
    data_collection_intervals[settings.device_id] = settings.location_interval
    
    # Store settings in database
    await db.device_settings.update_one(
        {"device_id": settings.device_id},
        {"$set": settings.dict()},
        upsert=True
    )
    
    return {"message": "Settings updated successfully"}

@api_router.get("/active-devices")
async def get_active_devices(current_user = Depends(get_current_user)):
    active_device_ids = [conn['device_id'] for conn in active_connections.values()]
    user_devices = await db.devices.find({"parent_id": current_user["_id"]}).to_list(100)
    
    active_user_devices = [device for device in user_devices if device['device_id'] in active_device_ids]
    
    return {"active_devices": active_user_devices, "total_active": len(active_user_devices)}

# Include router
app.include_router(api_router)

# Add CORS middleware
app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger(__name__)

@app.on_event("shutdown")
async def shutdown_db_client():
    client.close()

# Use the combined app that includes both FastAPI and Socket.IO
app = socket_app