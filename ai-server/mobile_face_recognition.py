import cv2
import os
import requests
import time
import urllib.request
import numpy as np
import threading
import signal
import base64
import json
import re
import shutil
import tempfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from datetime import datetime

BASE_DIR = os.path.dirname(os.path.abspath(__file__))

YUNET_MODEL = os.path.join(
    BASE_DIR,
    "models",
    "face_detection_yunet_2023mar.onnx"
)

SFACE_MODEL = os.path.join(
    BASE_DIR,
    "models",
    "face_recognition_sface_2021dec.onnx"
)

STUDENTS_FOLDER = os.path.join(
    BASE_DIR,
    "data",
    "students"
)

BACKEND_URL = "http://localhost:8080/attendance"

# Mobile camera snapshot endpoint.
# Priority: CAMERA_URL environment variable -> camera_url.txt -> previous default.
DEFAULT_CAMERA_URL = "http://192.168.31.221:8080/shot.jpg"
CAMERA_URL_FILE = os.path.join(BASE_DIR, "camera_url.txt")
CAMERA_URL = os.environ.get("CAMERA_URL", "").strip()
if not CAMERA_URL and os.path.isfile(CAMERA_URL_FILE):
    with open(CAMERA_URL_FILE, "r", encoding="utf-8") as camera_file:
        CAMERA_URL = camera_file.read().strip()
if not CAMERA_URL:
    CAMERA_URL = DEFAULT_CAMERA_URL

registered_students = {}
present_students = set()


def register_student_face(payload):
    """Validate and store five face samples, then update the live recognition map."""
    student_id = str(payload.get("studentId", "")).strip()
    student_name = str(payload.get("studentName", "")).strip()
    images = payload.get("images")

    if not student_id.isdigit() or not student_name:
        return {"message": "Valid student ID and name are required."}, 400
    if not isinstance(images, list) or len(images) != 5:
        return {"message": "Exactly 5 face photos are required."}, 400

    safe_name = re.sub(r"[^A-Za-z0-9-]+", "_", student_name).strip("_")
    if not safe_name:
        return {"message": "Student name is not valid for face registration."}, 400

    target_folder_name = f"{student_id}_{safe_name}"
    target_folder = os.path.join(STUDENTS_FOLDER, target_folder_name)

    # Ensure the data directory exists before checking for prior registration.
    os.makedirs(STUDENTS_FOLDER, exist_ok=True)

    # A student can enroll only once through the self-service screen.
    # Re-enrollment should be handled by an authorized admin workflow.
    if os.path.exists(target_folder) or any(
        folder.startswith(f"{student_id}_")
        for folder in os.listdir(STUDENTS_FOLDER)
    ):
        return {"message": "Your face is already registered. Please contact the administrator if you need to update it."}, 409

    # Use local model instances so enrollment does not interfere with the
    # detector/recognizer currently processing the live attendance camera.
    enrollment_detector = cv2.FaceDetectorYN.create(YUNET_MODEL, "", (320, 320))
    enrollment_recognizer = cv2.FaceRecognizerSF.create(SFACE_MODEL, "")
    embeddings = []
    decoded_images = []

    for index, encoded_image in enumerate(images, start=1):
        if not isinstance(encoded_image, str):
            return {"message": f"Photo {index} is invalid."}, 400

        try:
            raw_bytes = base64.b64decode(encoded_image, validate=True)
        except Exception:
            return {"message": f"Photo {index} is not valid base64 image data."}, 400

        if len(raw_bytes) > 4 * 1024 * 1024:
            return {"message": f"Photo {index} is too large. Please capture again."}, 400

        image_array = np.frombuffer(raw_bytes, dtype=np.uint8)
        image = cv2.imdecode(image_array, cv2.IMREAD_COLOR)
        if image is None:
            return {"message": f"Photo {index} could not be read."}, 400

        height, width = image.shape[:2]
        enrollment_detector.setInputSize((width, height))
        _, faces = enrollment_detector.detect(image)

        if faces is None or len(faces) == 0:
            return {"message": f"No face detected in photo {index}. Improve lighting and capture again."}, 422
        if len(faces) > 1:
            return {"message": f"More than one face detected in photo {index}. Only the student should be in frame."}, 422

        aligned_face = enrollment_recognizer.alignCrop(image, faces[0])
        embedding = enrollment_recognizer.feature(aligned_face)
        embeddings.append(embedding)
        decoded_images.append(image)

    temporary_folder = tempfile.mkdtemp(prefix=f".{student_id}_", dir=STUDENTS_FOLDER)

    try:
        for index, image in enumerate(decoded_images, start=1):
            image_path = os.path.join(temporary_folder, f"face_{index}.jpg")
            if not cv2.imwrite(image_path, image):
                raise RuntimeError(f"Could not save face sample {index}.")

        os.rename(temporary_folder, target_folder)
    except Exception:
        shutil.rmtree(temporary_folder, ignore_errors=True)
        raise

    # Make the student available to the running recognition loop immediately.
    registered_students[student_id] = {
        "name": student_name,
        "embeddings": embeddings
    }

    print(f"New face registration completed: {student_name} ({student_id}) with {len(embeddings)} samples")
    return {
        "message": "Face registered successfully. You can now be recognized by the AI attendance system.",
        "studentId": int(student_id),
        "samplesSaved": len(embeddings)
    }, 201


# Browser video stream: serves the processed OpenCV frame as MJPEG.
STREAM_HOST = "127.0.0.1"
STREAM_PORT = 5001
latest_jpeg = None
frame_lock = threading.Lock()
stop_event = threading.Event()
stream_server = None


class VideoStreamHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/health":
            self._send_json(200, {
                "status": "UP",
                "service": "face-recognition",
                "registeredStudents": len(registered_students),
                "attendanceActive": attendance_started,
                "activeSessionId": current_session_id
            })
            return

        if self.path != "/video_feed":
            self.send_error(404, "Not Found")
            return

        self.send_response(200)
        self.send_header("Age", "0")
        self.send_header("Cache-Control", "no-cache, private")
        self.send_header("Pragma", "no-cache")
        self.send_header("Content-Type", "multipart/x-mixed-replace; boundary=frame")
        self.end_headers()

        try:
            while not stop_event.is_set():
                with frame_lock:
                    frame_bytes = latest_jpeg

                if frame_bytes is None:
                    time.sleep(0.05)
                    continue

                self.wfile.write(b"--frame\r\n")
                self.wfile.write(b"Content-Type: image/jpeg\r\n")
                self.wfile.write(
                    f"Content-Length: {len(frame_bytes)}\r\n\r\n".encode("ascii")
                )
                self.wfile.write(frame_bytes)
                self.wfile.write(b"\r\n")
                time.sleep(0.03)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass

    def do_DELETE(self):
        prefix = "/delete-student/"
        if not self.path.startswith(prefix):
            self.send_error(404, "Not Found")
            return

        student_id = self.path[len(prefix):].strip()
        if not student_id.isdigit():
            self._send_json(400, {"message": "Invalid student ID."})
            return

        # Remove the student from the live recognition dictionary immediately.
        registered_students.pop(student_id, None)
        present_students.discard(student_id)

        removed_folders = 0
        if os.path.isdir(STUDENTS_FOLDER):
            for folder_name in os.listdir(STUDENTS_FOLDER):
                if folder_name.startswith(f"{student_id}_"):
                    folder_path = os.path.join(STUDENTS_FOLDER, folder_name)
                    if os.path.isdir(folder_path):
                        shutil.rmtree(folder_path)
                        removed_folders += 1

        self._send_json(200, {
            "message": "Student face data removed.",
            "studentId": int(student_id),
            "foldersRemoved": removed_folders
        })

    def do_POST(self):
        if self.path != "/register-face":
            self.send_error(404, "Not Found")
            return

        try:
            content_length = int(self.headers.get("Content-Length", "0"))
            if content_length <= 0 or content_length > 25 * 1024 * 1024:
                self._send_json(400, {"message": "Invalid registration request size."})
                return

            payload = json.loads(self.rfile.read(content_length).decode("utf-8"))
            result, status_code = register_student_face(payload)
            self._send_json(status_code, result)

        except (ValueError, json.JSONDecodeError):
            self._send_json(400, {"message": "Invalid JSON or image data."})
        except Exception as exception:
            print(f"Face registration request failed: {exception}")
            self._send_json(500, {"message": "Face registration failed due to an AI server error."})

    def _send_json(self, status_code, payload):
        response = json.dumps(payload).encode("utf-8")
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(response)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(response)

    def log_message(self, format, *args):
        return


def start_video_stream_server():
    server = ThreadingHTTPServer((STREAM_HOST, STREAM_PORT), VideoStreamHandler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    print(f"Processed video stream: http://localhost:{STREAM_PORT}/video_feed")
    return server


def request_shutdown(signum=None, frame=None):
    """Ask the camera loop to stop; used for Ctrl+C and process termination."""
    stop_event.set()


attendance_started = False

current_session_id = None
current_class_id = None
current_subject_id = None

last_session_check = 0
SESSION_CHECK_INTERVAL = 2


def get_active_session():
    try:
        response = requests.get(
            "http://localhost:8080/attendance-sessions/active",
            timeout=5
        )

        if response.status_code == 200:
            return response.json()

        return None

    except requests.RequestException:
        return None


def sync_active_session():
    global attendance_started
    global current_session_id
    global current_class_id
    global current_subject_id

    session_data = get_active_session()

    if session_data is None:
        if attendance_started:
            attendance_started = False
            current_session_id = None
            current_class_id = None
            current_subject_id = None

            present_students.clear()

            print()
            print("Attendance session is no longer active.")

        return

    session_id = session_data["sessionId"]

    if not attendance_started or current_session_id != session_id:
        current_session_id = session_id
        current_class_id = session_data["classId"]
        current_subject_id = session_data["subjectId"]

        attendance_started = True
        present_students.clear()

        print()
        print("Active attendance session detected.")
        print(f"Session ID: {current_session_id}")
        print(f"Class ID: {current_class_id}")
        print(f"Subject ID: {current_subject_id}")
        print("AI attendance is now active.")


def send_attendance(student_id, session_id):
    attendance_data = {
        "studentId": int(student_id),
        "classId": int(current_class_id),
        "subjectId": int(current_subject_id),
        "attendanceDate": datetime.now().strftime("%Y-%m-%d"),
        "status": "PRESENT",
        "markedTime": datetime.now().strftime("%H:%M:%S"),
        "sessionId": int(session_id)
    }

    try:
        response = requests.post(
            BACKEND_URL,
            json=attendance_data,
            timeout=5
        )

        if response.status_code in (200, 201, 204):
            print(f"Attendance marked successfully: {student_id}")
            return True
        if response.status_code == 409:
            print(f"Attendance already marked: {student_id}")
            return True

        print(f"Attendance API error: {response.status_code} - {response.text}")
        return False

    except requests.RequestException as exception:
        print(f"Could not connect to backend: {exception}")
        return False


def mark_present(student_id, student_name):
    # Refresh the active session at the exact moment a face is recognized.
    # This prevents a timing race where the camera recognizes a face before
    # the periodic session poll has updated attendance_started/current_session_id.
    sync_active_session()

    if not attendance_started or not current_session_id:
        print(
            f"Face recognized: {student_name} ({student_id}), "
            "but the backend has no active attendance session."
        )
        return

    if current_class_id is None or current_subject_id is None:
        print(
            f"Cannot mark {student_name} ({student_id}): "
            "active session is missing class/subject information."
        )
        return

    if student_id in present_students:
        return

    print(
        f"Recognized {student_name} ({student_id}); "
        f"sending PRESENT for session {current_session_id}."
    )
    succeeded = send_attendance(student_id, current_session_id)
    if not succeeded:
        # Do not cache a failed attempt; the next frame can retry.
        return

    present_students.add(student_id)
    current_time = datetime.now().strftime("%H:%M:%S")
    print(f"Attendance marked: {student_name} ({student_id}) at {current_time}")


def finish_attendance():
    global attendance_started

    if not attendance_started:
        print("Attendance session has not started.")
        return

    try:
        response = requests.post(
            f"http://localhost:8080/attendance-sessions/"
            f"{current_session_id}/finish",
            timeout=5
        )

        if response.status_code == 200:
            attendance_started = False

            print()
            print("Attendance session finished successfully.")
            print(f"Session ID: {current_session_id}")
            print()

            for student_id, student_data in registered_students.items():

                name = student_data["name"]

                if student_id in present_students:
                    print(
                        f"{name} ({student_id}) - PRESENT"
                    )
                else:
                    print(
                        f"{name} ({student_id}) - ABSENT"
                    )

            print()

        else:
            print(
                f"Could not finish attendance session: "
                f"{response.status_code} - {response.text}"
            )

    except requests.RequestException as exception:
        print(
            f"Could not connect to backend: "
            f"{exception}"
        )


# --------------------------------------------------
# Load YuNet face detection model
# --------------------------------------------------

detector = cv2.FaceDetectorYN.create(
    YUNET_MODEL,
    "",
    (320, 320)
)


# --------------------------------------------------
# Load SFace face recognition model
# --------------------------------------------------

recognizer = cv2.FaceRecognizerSF.create(
    SFACE_MODEL,
    ""
)


# --------------------------------------------------
# Load registered students
# --------------------------------------------------

# The data directory may not exist until the first student registers.
os.makedirs(STUDENTS_FOLDER, exist_ok=True)

for student_folder in os.listdir(STUDENTS_FOLDER):

    folder_path = os.path.join(
        STUDENTS_FOLDER,
        student_folder
    )

    if not os.path.isdir(folder_path):
        continue

    if "_" not in student_folder:
        continue

    student_id, student_name = student_folder.split(
        "_",
        1
    )

    embeddings = []

    for filename in os.listdir(folder_path):

        if not filename.endswith(".jpg"):
            continue

        image_path = os.path.join(
            folder_path,
            filename
        )

        image = cv2.imread(image_path)

        if image is None:
            continue

        height, width = image.shape[:2]

        detector.setInputSize(
            (width, height)
        )

        _, faces = detector.detect(image)

        if faces is None or len(faces) == 0:
            continue

        face = faces[0]

        aligned_face = recognizer.alignCrop(
            image,
            face
        )

        embedding = recognizer.feature(
            aligned_face
        )

        embeddings.append(embedding)

    if len(embeddings) > 0:

        registered_students[student_id] = {
            "name": student_name,
            "embeddings": embeddings
        }

        print(
            f"Loaded {student_name} ({student_id}) "
            f"with {len(embeddings)} face embeddings"
        )


print(
    f"Total registered students: "
    f"{len(registered_students)}"
)


# --------------------------------------------------
# Start processed stream and keep retrying camera
# --------------------------------------------------

print()
print("Starting mobile AI face recognition...")
print(f"Camera URL: {CAMERA_URL}")
print("If the camera is offline or its IP changed, update camera_url.txt.")

signal.signal(signal.SIGINT, request_shutdown)
if hasattr(signal, "SIGTERM"):
    signal.signal(signal.SIGTERM, request_shutdown)

# Publish a useful placeholder immediately so the dashboard can connect
# even while the mobile camera is starting or temporarily unavailable.
placeholder = np.zeros((480, 854, 3), dtype=np.uint8)
cv2.putText(placeholder, "Waiting for mobile camera...", (40, 220),
            cv2.FONT_HERSHEY_SIMPLEX, 1.0, (255, 255, 255), 2, cv2.LINE_AA)
cv2.putText(placeholder, "Check camera_url.txt and keep the phone on the same Wi-Fi",
            (40, 270), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (180, 200, 255), 1, cv2.LINE_AA)
placeholder_ok, placeholder_jpeg = cv2.imencode(".jpg", placeholder)
if placeholder_ok:
    latest_jpeg = placeholder_jpeg.tobytes()

stream_server = start_video_stream_server()
print("Processed stream is ready; waiting for camera frames...")


# --------------------------------------------------
# Main camera loop
# --------------------------------------------------

while not stop_event.is_set():

    try:
        with urllib.request.urlopen(CAMERA_URL, timeout=5) as response:
            image_data = response.read()

        image_array = np.frombuffer(
            image_data,
            dtype=np.uint8
        )

        frame = cv2.imdecode(
            image_array,
            cv2.IMREAD_COLOR
        )

        if frame is None:
            print("Could not decode mobile camera frame.")
            continue

    except Exception as exception:

        print(
            f"Camera unavailable at {CAMERA_URL}: {exception}. "
            "Retrying in 2 seconds..."
        )

        # Keep the stream server alive while the camera reconnects.
        time.sleep(2)
        continue


    # ----------------------------------------------
    # Check active attendance session
    # ----------------------------------------------

    current_time = time.time()

    if (
        current_time - last_session_check
        >= SESSION_CHECK_INTERVAL
    ):

        sync_active_session()

        last_session_check = current_time


    # ----------------------------------------------
    # Face detection
    # ----------------------------------------------

    height, width = frame.shape[:2]

    detector.setInputSize(
        (width, height)
    )

    _, faces = detector.detect(frame)


    if faces is not None:

        for face in faces:

            x, y, w, h = face[:4].astype(int)


            # --------------------------------------
            # Generate live face embedding
            # --------------------------------------

            aligned_face = recognizer.alignCrop(
                frame,
                face
            )

            live_embedding = recognizer.feature(
                aligned_face
            )


            best_score = -1
            best_student_id = None
            best_student = None


            # --------------------------------------
            # Compare with registered students
            # --------------------------------------

            for student_id, student_data in registered_students.items():

                for registered_embedding in student_data["embeddings"]:

                    score = recognizer.match(
                        live_embedding,
                        registered_embedding,
                        cv2.FaceRecognizerSF_FR_COSINE
                    )

                    if score > best_score:

                        best_score = score
                        best_student_id = student_id
                        best_student = student_data


            # --------------------------------------
            # Identify student
            # --------------------------------------

            if (
                best_score >= 0.363
                and best_student is not None
            ):

                name = best_student["name"]

                label = (
                    f"{name} "
                    f"({best_student_id})"
                )

                # ----------------------------------
                # Mark attendance only when active
                # ----------------------------------

                if attendance_started:

                    mark_present(
                        best_student_id,
                        name
                    )

            else:

                label = "Unknown"


            # --------------------------------------
            # Draw face rectangle
            # --------------------------------------

            cv2.rectangle(
                frame,
                (x, y),
                (x + w, y + h),
                (0, 255, 0),
                2
            )


            # --------------------------------------
            # Draw student name
            # --------------------------------------

            cv2.putText(
                frame,
                label,
                (x, max(y - 10, 20)),
                cv2.FONT_HERSHEY_SIMPLEX,
                0.8,
                (0, 255, 0),
                2
            )


    # ----------------------------------------------
    # Publish the processed frame to the browser
    # ----------------------------------------------

    success, encoded_frame = cv2.imencode(
        ".jpg",
        frame,
        [int(cv2.IMWRITE_JPEG_QUALITY), 75]
    )
    if success:
        with frame_lock:
            latest_jpeg = encoded_frame.tobytes()

    # ----------------------------------------------
    # Show mobile camera
    # ----------------------------------------------

    # The dashboard displays this processed stream; no separate OpenCV window is required.
    # Press Ctrl+C or terminate the Python process to stop the service.


# --------------------------------------------------
# Cleanup
# --------------------------------------------------

cv2.destroyAllWindows()