import os
import base64
import json
import logging
from typing import Dict, List, Optional
import cv2
import numpy as np
from PIL import Image
import io

from fastapi import FastAPI, WebSocket, WebSocketDisconnect, HTTPException, UploadFile, Form, File
from fastapi.staticfiles import StaticFiles
from fastapi.responses import HTMLResponse, FileResponse
from pydantic import BaseModel
from ultralytics import YOLO
import google.generativeai as genai

# Setup logging
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("ARBackend")

app = FastAPI(title="AI Hand Summons AR Backend v1.2")

# Create local directories for content exports (Upgrade 21)
os.makedirs("backgrounds", exist_ok=True)
os.makedirs("recordings", exist_ok=True)
os.makedirs("screenshots", exist_ok=True)
os.makedirs("assets/models", exist_ok=True)
os.makedirs("exports/videos", exist_ok=True)
os.makedirs("exports/screenshots", exist_ok=True)
os.makedirs("exports/thumbnails", exist_ok=True)
os.makedirs("exports/metadata", exist_ok=True)

# Mount static asset folders
app.mount("/backgrounds", StaticFiles(directory="backgrounds"), name="backgrounds")
app.mount("/exports", StaticFiles(directory="exports"), name="exports")

# Paths and Model Setup
YOLO_MODEL_PATH = "/Users/sivareddythalapareddy/Desktop/Agentic AI/yolo11n.pt"
logger.info(f"Loading YOLO11 model from {YOLO_MODEL_PATH}...")
try:
    model = YOLO(YOLO_MODEL_PATH)
    logger.info("YOLO11 model loaded successfully.")
except Exception as e:
    logger.error(f"Failed to load YOLO11 model: {e}")
    logger.info("Attempting to load standard yolo11n.pt...")
    model = YOLO("yolo11n.pt")

# Fallback factual database for offline/no-key usage
FALLBACK_FACTS: Dict[str, Dict[str, str]] = {
    "sword": {
        "title": "PLASMA SWORD",
        "attributes": { "TEMP": "35,000 K", "POWER": "4.2 GigaW", "LENGTH": "1.1 M", "FIELD": "0.85 T" },
        "description": "A high-frequency tactical plasma blade constrained by a localized toroidal magnetic field emitter.",
        "use_case": "Close-quarters structural breach containment and precision atomic thermal cutting.",
        "fact": "Ionized hydrogen particles are magnetically accelerated through a closed feedback loop inside the hilt."
    },
    "car": {
        "title": "HOVER CAR",
        "attributes": { "SPEED": "340 MPH", "DRIVE": "QUANTUM", "FUEL": "COLD FUSION", "BODY": "AEROGEL" },
        "description": "A streamlined, autonomous urban hover vehicle using quantum-locking magnetic levitation.",
        "use_case": "Intra-city rapid transport networks and executive autonomous air shuttle lanes.",
        "fact": "Quantum locking allows the vehicle to float along pre-defined high-intensity magnetic road lines."
    },
    "earth": {
        "title": "HOLOGRAPHIC EARTH",
        "attributes": { "RADIUS": "6,371 KM", "ORBIT": "107,200 KM/H", "DIST": "149M KM", "POP": "8.1 BILLION" },
        "description": "A real-time volumetric model of Earth showing active climate tracking, atmospheric vectors, and tectonic fault mapping.",
        "use_case": "Macro environmental research, logistical flight corridor mapping, and global asset coordination.",
        "fact": "Earth is the only known planetary body with active plate tectonics and liquid surface oceans."
    },
    "drone": {
        "title": "AI DRONE",
        "attributes": { "FLIGHT": "85 MINS", "COMPUTE": "120 TOPS", "CAMERA": "LIDAR", "ENGINE": "JET TURBINE" },
        "description": "A fully autonomous surveillance quadcopter drone fitted with on-board computer vision classification nodes.",
        "use_case": "Precision boundary mapping, agricultural monitoring, and search-and-rescue automation.",
        "fact": "The drone runs a compressed neural net on-board, allowing real-time navigation in GPS-denied environments."
    },
    "ai_assistant": {
        "title": "AI ASSISTANT (JARVIS CORE)",
        "attributes": { "MODEL": "SYNTH-V5", "RATE": "4.8 EFLOPS", "AXES": "DYNAMIC FLUID", "ALTITUDE": "0.6 M" },
        "description": "A floating mechanical companion module executing Stark OS voice heuristics, memory partitions, and visual diagnostics.",
        "use_case": "Laboratory assistance, code compilation diagnostics, and spatial operating system telemetry.",
        "fact": "Equipped with micro-thrusters and a gyro-stabilized core to maintain flat hover states during manipulation."
    },
    "cube": {
        "title": "HYPERCUBE",
        "attributes": { "INDEX": "4D TESS", "CAPACITY": "8.4 YB", "CORE": "QUANTUM", "FREQ": "720 GHZ" },
        "description": "A multi-dimensional volumetric data cube mapping high-density neural matrices and quantum encryption keys.",
        "use_case": "Volumetric memory visualizing, quantum key cryptography, and server matrix indexing.",
        "fact": "The model represents a 4-dimensional tesseract rotating through three-dimensional Cartesian space."
    },
    "planet": {
        "title": "PLANET SATURN",
        "attributes": { "RADIUS": "58,232 KM", "MOONS": "146 ACT", "WIDTH": "282,000 KM", "DAY": "10H 33M" },
        "description": "A gaseous planet model displaying Saturn's atmospheric bands, ring dust systems, and orbital satellites.",
        "use_case": "Astrophysics gravity modeling and stellar cartography navigation validation.",
        "fact": "Saturn's rings are not solid, but are composed of billions of individual ice and rock particles."
    }
}

class LLMRequest(BaseModel):
    object_name: str
    api_key: Optional[str] = None

class ScreenshotRequest(BaseModel):
    image: str
    filename: str

# Serve profiles.json dynamically
@app.get("/api/profiles")
async def get_profiles():
    if os.path.exists("object_profiles.json"):
        with open("object_profiles.json", "r") as f:
            return json.load(f)
    return FALLBACK_FACTS

@app.post("/api/facts")
async def get_object_facts(req: LLMRequest):
    object_name = req.object_name.lower().strip()
    api_key = req.api_key or os.environ.get("GEMINI_API_KEY")
    
    if api_key:
        try:
            logger.info(f"Generating facts for '{object_name}' using Gemini API...")
            genai.configure(api_key=api_key)
            model_gen = genai.GenerativeModel("gemini-2.5-flash")
            
            prompt = (
                f"You are a futuristic AI assistant built into an AR holographic workspace. "
                f"Generate details for a summoned holographic 3D object: '{object_name}'. "
                f"Provide three things: a short 1-sentence Description, a 1-sentence Use Case, and a 1-sentence Interesting Fact. "
                f"Also include 4 key technical attributes for this object. "
                f"Return ONLY a JSON object with keys: 'title', 'attributes' (which must be a dictionary of 4 keys and uppercase string values), 'description', 'use_case', and 'fact'. Do not include markdown formatting or backticks."
            )
            
            response = model_gen.generate_content(prompt)
            text_response = response.text.strip()
            
            if text_response.startswith("```"):
                lines = text_response.splitlines()
                if lines[0].startswith("```"):
                    lines = lines[1:]
                if lines[-1].startswith("```"):
                    lines = lines[:-1]
                text_response = "\n".join(lines).strip()
                
            data = json.loads(text_response)
            return data
            
        except Exception as e:
            logger.error(f"Gemini API generation failed: {e}. Falling back to pre-coded database.")
    
    logger.info(f"Returning fallback facts for '{object_name}'.")
    if object_name in FALLBACK_FACTS:
        return FALLBACK_FACTS[object_name]
    else:
        return {
            "title": f"HOLOGRAPHIC {object_name.upper()}",
            "attributes": { "TYPE": "DYNAMIC", "INDEX": "TEST", "STATUS": "OK", "VERSION": "1.2" },
            "description": f"A digital volumetric hologram representing a {object_name}.",
            "use_case": "Interactive spatial testing and computer vision target classification.",
            "fact": f"This virtual object is being tracked dynamically in 3D relative to the camera focal plane."
        }

# API to save screenshots (Upgrade 17 & 21)
@app.post("/api/save_screenshot")
async def save_screenshot(req: ScreenshotRequest):
    try:
        image_data = req.image
        if "," in image_data:
            image_data = image_data.split(",")[1]
            
        image_bytes = base64.b64decode(image_data)
        
        # Save in main screenshots folder
        filepath = os.path.join("screenshots", req.filename)
        with open(filepath, "wb") as f:
            f.write(image_bytes)
            
        # Save in exports package folder
        export_path = os.path.join("exports/screenshots", req.filename)
        with open(export_path, "wb") as f:
            f.write(image_bytes)
            
        logger.info(f"Screenshot saved successfully to {filepath} and {export_path}")
        return {"status": "success", "filepath": filepath}
    except Exception as e:
        logger.error(f"Failed to save screenshot: {e}")
        raise HTTPException(status_code=500, detail=str(e))

# API to save video recordings and packages (Upgrade 16 & 21)
@app.post("/api/save_recording")
async def save_recording(
    file: UploadFile = File(...),
    object_name: str = Form(...),
    scale: str = Form(...),
    rotation: str = Form(...),
    background: str = Form(...)
):
    try:
        filename = file.filename
        content = await file.read()
        
        # Save in recordings folder
        rec_filepath = os.path.join("recordings", filename)
        with open(rec_filepath, "wb") as f:
            f.write(content)
            
        # Save in exports/videos folder
        export_video_path = os.path.join("exports/videos", filename)
        with open(export_video_path, "wb") as f:
            f.write(content)
            
        # Save corresponding metadata JSON in exports/metadata (Upgrade 21)
        meta_filename = filename.replace(".webm", ".json").replace(".mp4", ".json")
        metadata = {
            "recording_file": filename,
            "summoned_object": object_name,
            "object_scale": scale,
            "object_rotation_yaw": rotation,
            "virtual_background": background,
            "timestamp": float(os.path.getmtime(rec_filepath))
        }
        
        meta_filepath = os.path.join("exports/metadata", meta_filename)
        with open(meta_filepath, "w") as f:
            json.dump(metadata, f, indent=2)
            
        # Generate placeholder/empty thumbnail in exports/thumbnails (to complete structure)
        # In a production environment, we could parse the first frame from the video
        thumb_filename = filename.replace(".webm", ".png").replace(".mp4", ".png")
        thumb_filepath = os.path.join("exports/thumbnails", thumb_filename)
        # Save a basic 1x1 black pixel or copy a default image
        with open(thumb_filepath, "wb") as f:
            # We can write an empty file or basic placeholder image bytes
            f.write(b"")
            
        logger.info(f"Recording package saved successfully for {filename}")
        return {"status": "success", "video_path": rec_filepath, "metadata_path": meta_filepath}
    except Exception as e:
        logger.error(f"Failed to save recording package: {e}")
        raise HTTPException(status_code=500, detail=str(e))

@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    await websocket.accept()
    logger.info("WebSocket connection established.")
    
    try:
        while True:
            data_text = await websocket.receive_text()
            data = json.loads(data_text)
            
            image_b64 = data.get("image")
            if not image_b64:
                continue
                
            if "," in image_b64:
                image_b64 = image_b64.split(",")[1]
                
            try:
                image_bytes = base64.b64decode(image_b64)
                pil_image = Image.open(io.BytesIO(image_bytes))
                cv_img = cv2.cvtColor(np.array(pil_image), cv2.COLOR_RGB2BGR)
                
                results = model(cv_img, verbose=False, conf=0.25)
                
                detections = []
                for result in results:
                    boxes = result.boxes
                    for box in boxes:
                        xyxy = box.xyxy[0].tolist()
                        conf = float(box.conf[0])
                        cls_idx = int(box.cls[0])
                        cls_name = model.names[cls_idx]
                        
                        detections.append({
                            "box": xyxy,
                            "confidence": conf,
                            "class": cls_name
                        })
                
                response = {
                    "width": cv_img.shape[1],
                    "height": cv_img.shape[0],
                    "detections": detections
                }
                await websocket.send_text(json.dumps(response))
                
            except Exception as e:
                logger.error(f"Inference/Websocket handling error: {e}")
                await websocket.send_text(json.dumps({"error": str(e)}))
                
    except WebSocketDisconnect:
        logger.info("WebSocket connection closed by client.")
    except Exception as e:
        logger.error(f"WebSocket error: {e}")

@app.get("/")
async def get_index():
    return FileResponse("index.html")

@app.get("/style.css")
async def get_css():
    return FileResponse("style.css")

@app.get("/main.js")
async def get_js():
    return FileResponse("main.js")

@app.get("/gesture_engine.js")
async def get_gesture_engine():
    return FileResponse("gesture_engine.js")

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
