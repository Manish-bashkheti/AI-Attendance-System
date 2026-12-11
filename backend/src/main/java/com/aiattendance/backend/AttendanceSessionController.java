package com.aiattendance.backend;

import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.time.LocalTime;
import java.util.concurrent.TimeUnit;

import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.CrossOrigin;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@CrossOrigin(origins = "http://localhost:5173")
@RestController
@RequestMapping("/attendance-sessions")
public class AttendanceSessionController {

    private static final String AI_HEALTH_URL = "http://127.0.0.1:5001/health";
    private final AttendanceSessionService attendanceSessionService;
    private Process aiProcess;

    public AttendanceSessionController(AttendanceSessionService attendanceSessionService) {
        this.attendanceSessionService = attendanceSessionService;
    }

    private boolean isAiServerReachable() {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(AI_HEALTH_URL).openConnection();
            connection.setRequestMethod("GET");
            connection.setConnectTimeout(700);
            connection.setReadTimeout(700);
            return connection.getResponseCode() == 200;
        } catch (IOException exception) {
            return false;
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private Path resolveAiDirectory() throws IOException {
        String configuredDirectory = System.getenv("AI_SERVER_DIR");
        if (configuredDirectory != null && !configuredDirectory.isBlank()) {
            Path configured = Paths.get(configuredDirectory).toAbsolutePath().normalize();
            if (configured.resolve("mobile_face_recognition.py").toFile().isFile()) return configured;
            throw new IOException("AI_SERVER_DIR does not contain mobile_face_recognition.py: " + configured);
        }

        Path workingDirectory = Paths.get(System.getProperty("user.dir")).toAbsolutePath().normalize();
        Path candidate = workingDirectory.resolve("ai-server");
        if (candidate.resolve("mobile_face_recognition.py").toFile().isFile()) return candidate;

        Path folderName = workingDirectory.getFileName();
        if (folderName != null && "backend".equalsIgnoreCase(folderName.toString())) {
            candidate = workingDirectory.getParent().resolve("ai-server");
            if (candidate.resolve("mobile_face_recognition.py").toFile().isFile()) return candidate;
        }

        throw new IOException("Could not find ai-server. Set AI_SERVER_DIR or run backend from the project folder/backend folder.");
    }

    private synchronized void startAIProcess() throws IOException {
        // Face registration may already have started the Python server.
        // Reuse it instead of launching a second process on port 5001.
        if (isAiServerReachable()) return;

        if (aiProcess != null && aiProcess.isAlive()) {
            waitForAiServer();
            return;
        }

        Path aiDirectory = resolveAiDirectory();
        Path python = aiDirectory.resolve("venv").resolve("Scripts").resolve("python.exe");
        Path script = aiDirectory.resolve("mobile_face_recognition.py");

        if (!python.toFile().exists() || !script.toFile().exists()) {
            throw new IOException("Python executable or AI script was not found. Check the ai-server path.");
        }

        ProcessBuilder builder = new ProcessBuilder(python.toString(), script.toString());
        builder.directory(aiDirectory.toFile());
        builder.redirectErrorStream(true);
        builder.redirectOutput(ProcessBuilder.Redirect.appendTo(aiDirectory.resolve("ai-server.log").toFile()));
        aiProcess = builder.start();
        waitForAiServer();
    }

    private void waitForAiServer() throws IOException {
        long deadline = System.currentTimeMillis() + 12000;
        while (System.currentTimeMillis() < deadline) {
            if (isAiServerReachable()) return;
            if (aiProcess != null && !aiProcess.isAlive()) {
                int exitCode = aiProcess.exitValue();
                aiProcess = null;
                throw new IOException("AI process stopped during startup (exit code " + exitCode
                        + "). Check ai-server/ai-server.log and model files.");
            }
            try {
                Thread.sleep(300);
            } catch (InterruptedException exception) {
                Thread.currentThread().interrupt();
                throw new IOException("Interrupted while waiting for the AI server.", exception);
            }
        }
        throw new IOException("AI face-recognition server did not become ready on port 5001. Check ai-server/ai-server.log.");
    }

    private synchronized void stopAIProcess() {
        // Only stop a process that this controller started. An independently
        // running AI server may still be needed for face registration.
        if (aiProcess != null && aiProcess.isAlive()) {
            aiProcess.destroy();
            try {
                if (!aiProcess.waitFor(3, TimeUnit.SECONDS)) aiProcess.destroyForcibly();
            } catch (InterruptedException exception) {
                Thread.currentThread().interrupt();
                aiProcess.destroyForcibly();
            }
        }
        aiProcess = null;
    }

    @PostMapping("/start")
    public ResponseEntity<?> startSession(
            @RequestParam String dayOfWeek,
            @RequestParam String time,
            @RequestParam Integer teacherId) {
        try {
            startAIProcess();
            AttendanceSession session = attendanceSessionService.startSession(
                    dayOfWeek, LocalTime.parse(time), teacherId);
            return ResponseEntity.ok(session);
        } catch (RuntimeException | IOException exception) {
            stopAIProcess();
            return ResponseEntity.status(HttpStatus.BAD_REQUEST).body(exception.getMessage());
        }
    }

    @GetMapping("/active")
    public ResponseEntity<?> getActiveSession() {
        try {
            return ResponseEntity.ok(attendanceSessionService.getActiveSession());
        } catch (RuntimeException exception) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(exception.getMessage());
        }
    }

    @PostMapping("/{sessionId}/finish")
    public ResponseEntity<?> finishSession(@PathVariable Integer sessionId) {
        try {
            AttendanceSession session = attendanceSessionService.finishSession(sessionId);
            stopAIProcess();
            return ResponseEntity.ok(session);
        } catch (RuntimeException exception) {
            return ResponseEntity.status(HttpStatus.BAD_REQUEST).body(exception.getMessage());
        }
    }
}
