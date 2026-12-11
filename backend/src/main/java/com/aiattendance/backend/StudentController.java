package com.aiattendance.backend;

import java.util.List;
import java.util.Map;
import java.util.HashMap;
import java.time.Duration;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.beans.factory.annotation.Value;

import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.CrossOrigin;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import com.aiattendance.backend.repository.AttendanceRepository;
import com.aiattendance.backend.repository.ClassRepository;
import com.aiattendance.backend.repository.EnrollmentRepository;
import com.aiattendance.backend.repository.StudentRepository;
import com.aiattendance.backend.repository.UserRepository;
import com.aiattendance.backend.repository.SubjectRepository;

@CrossOrigin(origins = "http://localhost:5173")
@RestController
@RequestMapping("/students")
public class StudentController {

    private final StudentRepository studentRepository;
    private final ClassRepository classRepository;
    private final AttendanceRepository attendanceRepository;
    private final EnrollmentRepository enrollmentRepository;
    private final PasswordEncoder passwordEncoder;
    private final UserRepository userRepository;
    private final SubjectRepository subjectRepository;

    @Value("${ai.server.url:http://127.0.0.1:5001}")
    private String aiServerUrl;

    public StudentController(
            StudentRepository studentRepository,
            ClassRepository classRepository,
            AttendanceRepository attendanceRepository,
            EnrollmentRepository enrollmentRepository,
            PasswordEncoder passwordEncoder,
            UserRepository userRepository,
            SubjectRepository subjectRepository) {

        this.studentRepository = studentRepository;
        this.classRepository = classRepository;
        this.attendanceRepository = attendanceRepository;
        this.enrollmentRepository = enrollmentRepository;
        this.passwordEncoder = passwordEncoder;
        this.userRepository = userRepository;
        this.subjectRepository = subjectRepository;
    }

    // =========================================================
    // STUDENT SELF-SERVICE FACE REGISTRATION
    // =========================================================

    @PreAuthorize("hasRole('STUDENT')")
    @PostMapping("/{studentId}/register-face")
    public ResponseEntity<?> registerStudentFace(
            @PathVariable Integer studentId,
            @RequestBody Map<String, Object> request,
            Authentication authentication) {

        if (authentication == null
                || !(authentication.getPrincipal() instanceof User)) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(Map.of("message", "Please log in again."));
        }

        User loggedInUser = (User) authentication.getPrincipal();

        if (!"STUDENT".equals(loggedInUser.getRole())
                || loggedInUser.getStudentId() == null
                || !loggedInUser.getStudentId().equals(studentId)) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN)
                    .body(Map.of("message", "You can register a face only for your own student account."));
        }

        Student student = studentRepository.findById(studentId).orElse(null);
        if (student == null) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND)
                    .body(Map.of("message", "Student record not found."));
        }

        if (student.isFaceRegistered()) {
            return ResponseEntity.status(HttpStatus.CONFLICT)
                    .body(Map.of("message", "Your face is already registered."));
        }

        Object imagesObject = request.get("images");
        if (!(imagesObject instanceof List<?> images) || images.size() != 5
                || images.stream().anyMatch(image -> !(image instanceof String))) {
            return ResponseEntity.badRequest()
                    .body(Map.of("message", "Exactly 5 captured face photos are required."));
        }

        try {
            Map<String, Object> payload = new HashMap<>();
            payload.put("studentId", student.getStudentId());
            payload.put("studentName", student.getName());
            payload.put("images", images);

            ObjectMapper mapper = new ObjectMapper();
            HttpRequest pythonRequest = HttpRequest.newBuilder()
                    .uri(URI.create(aiServerUrl + "/register-face"))
                    .timeout(Duration.ofSeconds(65))
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(mapper.writeValueAsString(payload)))
                    .build();

            HttpResponse<String> pythonResponse = HttpClient.newHttpClient()
                    .send(pythonRequest, HttpResponse.BodyHandlers.ofString());

            // Parse the AI server response as a normal Map so Spring returns
            // the actual JSON fields (especially the validation message) to the browser.
            // Returning a JsonNode as Object can expose Jackson node metadata instead.
            Map<String, Object> responseBody;
            try {
                responseBody = mapper.readValue(
                        pythonResponse.body(),
                        new com.fasterxml.jackson.core.type.TypeReference<Map<String, Object>>() {}
                );
            } catch (Exception parseException) {
                responseBody = Map.of(
                        "message",
                        pythonResponse.body() == null || pythonResponse.body().isBlank()
                                ? "AI server returned an empty response."
                                : pythonResponse.body()
                );
            }

            if (pythonResponse.statusCode() >= 200 && pythonResponse.statusCode() < 300) {
                student.setFaceRegistered(true);
                studentRepository.save(student);
            }

            return ResponseEntity.status(pythonResponse.statusCode()).body(responseBody);

        } catch (java.net.ConnectException connectionException) {
            return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                    .body(Map.of("message", "AI server is offline. Start the Python face-recognition server and try again."));
        } catch (InterruptedException interruptedException) {
            Thread.currentThread().interrupt();
            return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                    .body(Map.of("message", "Face registration was interrupted. Please try again."));
        } catch (Exception exception) {
            return ResponseEntity.status(HttpStatus.BAD_GATEWAY)
                    .body(Map.of("message", "Could not complete face registration: " + exception.getMessage()));
        }
    }

    // =========================================================
    // GET ALL STUDENTS
    // =========================================================

    @PreAuthorize("hasAnyRole('ADMIN', 'TEACHER')")
    @GetMapping
    public List<Student> getAllStudents() {
        return studentRepository.findAll();
    }

    // =========================================================
    // GET STUDENT BY ID
    // =========================================================

    @PreAuthorize("hasAnyRole('ADMIN', 'TEACHER', 'STUDENT')")
    @GetMapping("/{studentId}")
    public Student getStudent(
            @PathVariable Integer studentId,
            Authentication authentication) {

        User loggedInUser = (User) authentication.getPrincipal();

        if ("STUDENT".equals(loggedInUser.getRole())
                && !studentId.equals(loggedInUser.getStudentId())) {
            throw new org.springframework.web.server.ResponseStatusException(
                    HttpStatus.FORBIDDEN,
                    "Students can view only their own profile.");
        }

        return studentRepository.findById(studentId)
                .orElseThrow(() -> new org.springframework.web.server.ResponseStatusException(
                        HttpStatus.NOT_FOUND, "Student not found."));
    }

    // =========================================================
    // STUDENT SELF-SERVICE ATTENDANCE HISTORY
    // =========================================================

    @PreAuthorize("hasRole('STUDENT')")
    @GetMapping("/{studentId}/attendance")
    public ResponseEntity<?> getStudentAttendance(
            @PathVariable Integer studentId,
            Authentication authentication) {

        if (authentication == null || !(authentication.getPrincipal() instanceof User)) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(Map.of("message", "Please log in again."));
        }

        User loggedInUser = (User) authentication.getPrincipal();
        if (!"STUDENT".equals(loggedInUser.getRole())
                || loggedInUser.getStudentId() == null
                || !loggedInUser.getStudentId().equals(studentId)) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN)
                    .body(Map.of("message", "You can view attendance only for your own student account."));
        }

        List<Map<String, Object>> records = attendanceRepository
                .findByStudentIdOrderByAttendanceDateDescMarkedTimeDesc(studentId)
                .stream()
                .filter(attendance -> attendance.getSessionId() != null)
                .map(attendance -> {
                    Map<String, Object> row = new HashMap<>();
                    row.put("attendanceId", attendance.getAttendanceId());
                    row.put("studentId", attendance.getStudentId());
                    row.put("classId", attendance.getClassId());
                    row.put("subjectId", attendance.getSubjectId());
                    row.put("subjectName", attendance.getSubjectId() == null ? "Unknown subject"
                            : subjectRepository.findById(attendance.getSubjectId())
                                    .map(Subject::getSubjectName).orElse("Unknown subject"));
                    row.put("attendanceDate", attendance.getAttendanceDate());
                    row.put("markedTime", attendance.getMarkedTime());
                    row.put("status", attendance.getStatus());
                    row.put("sessionId", attendance.getSessionId());
                    return row;
                })
                .toList();

        return ResponseEntity.ok(Map.of("records", records));
    }

    // =========================================================
    // ADD NEW STUDENT
    // =========================================================

    @PreAuthorize("hasRole('ADMIN')")
    @PostMapping
    @Transactional
    public Student addStudent(
            @RequestBody Student student) {

        // -----------------------------------------------------
        // VALIDATION
        // -----------------------------------------------------

        if (student.getStudentId() == null) {
            throw new RuntimeException(
                    "Student ID is required."
            );
        }

        if (studentRepository.existsById(
                student.getStudentId())) {

            throw new RuntimeException(
                    "Student ID already exists."
            );
        }

        if (student.getName() == null
                || student.getName().isBlank()) {

            throw new RuntimeException(
                    "Student name is required."
            );
        }

        if (student.getEmail() == null
                || student.getEmail().isBlank()) {

            throw new RuntimeException(
                    "Student email is required."
            );
        }

        if (student.getDob() == null
                || student.getDob().isBlank()) {

            throw new RuntimeException(
                    "Date of birth is required."
            );
        }

        // DOB must be DDMMYYYY
        if (!student.getDob().matches("\\d{8}")) {

            throw new RuntimeException(
                    "DOB must be in DDMMYYYY format."
            );
        }

        if (student.getCourse() == null
                || student.getCourse().isBlank()) {

            throw new RuntimeException(
                    "Course is required."
            );
        }

        if (student.getBranch() == null
                || student.getBranch().isBlank()) {

            throw new RuntimeException(
                    "Branch is required."
            );
        }

        if (student.getSection() == null
                || student.getSection().isBlank()) {

            throw new RuntimeException(
                    "Section is required."
            );
        }

        // -----------------------------------------------------
        // DOB = DEFAULT PASSWORD
        // -----------------------------------------------------

        String defaultPassword =
                student.getDob();

        String hashedPassword =
                passwordEncoder.encode(
                        defaultPassword
                );

        student.setPasswordHash(
                hashedPassword
        );

        // -----------------------------------------------------
        // SAVE STUDENT
        // -----------------------------------------------------

        Student savedStudent =
                studentRepository.save(student);

        // -----------------------------------------------------
        // CREATE USER ACCOUNT
        // -----------------------------------------------------

        createUserForStudent(
                savedStudent
        );

        // -----------------------------------------------------
        // ASSIGN CLASS
        // -----------------------------------------------------

        assignStudentToClass(
                savedStudent
        );

        return savedStudent;
    }

    // =========================================================
    // CREATE USER ACCOUNT FOR EXISTING STUDENT
    // =========================================================

    @PreAuthorize("hasRole('ADMIN')")
    @PostMapping("/{studentId}/create-user")
    public String createStudentUser(
            @PathVariable Integer studentId) {

        System.out.println(
                "================================="
        );

        System.out.println(
                "CREATE USER REQUEST"
        );

        System.out.println(
                "Student ID: " + studentId
        );

        System.out.println(
                "================================="
        );

        // -----------------------------------------------------
        // FIND STUDENT
        // -----------------------------------------------------

        Student student =
                studentRepository
                        .findById(studentId)
                        .orElseThrow(() ->
                                new RuntimeException(
                                        "Student not found."
                                )
                        );

        // -----------------------------------------------------
        // CHECK USER ALREADY EXISTS
        // -----------------------------------------------------

        if (userRepository
                .findByStudentId(studentId)
                .isPresent()) {

            return "User already exists for student ID: "
                    + studentId;
        }

        // -----------------------------------------------------
        // CHECK DOB
        // -----------------------------------------------------

        if (student.getDob() == null
                || student.getDob().isBlank()) {

            throw new RuntimeException(
                    "DOB is missing for this student."
            );
        }

        // -----------------------------------------------------
        // CREATE USER
        // -----------------------------------------------------

        User user = new User();

        user.setEmail(
                student.getEmail()
        );

        user.setStudentId(
                student.getStudentId()
        );

        user.setTeacherId(null);

        user.setRole(
                "STUDENT"
        );

        // DOB becomes initial password
        String hashedPassword =
                passwordEncoder.encode(
                        student.getDob()
                );

        user.setPasswordHash(
                hashedPassword
        );

        // -----------------------------------------------------
        // SAVE USER
        // -----------------------------------------------------

        User savedUser =
                userRepository.save(user);

        return "Student user created successfully.";
    }

    // =========================================================
    // UPDATE STUDENT
    // =========================================================

    @PreAuthorize("hasRole('ADMIN')")
    @PutMapping("/{studentId}")
    @Transactional
    public Student updateStudent(
            @PathVariable Integer studentId,
            @RequestBody Student student) {

        Student existingStudent =
                studentRepository.findById(studentId)
                        .orElseThrow(() ->
                                new RuntimeException(
                                        "Student not found."
                                )
                        );

        // -----------------------------------------------------
        // UPDATE STUDENT DETAILS
        // -----------------------------------------------------

        existingStudent.setName(
                student.getName()
        );

        existingStudent.setEmail(
                student.getEmail()
        );

        existingStudent.setDob(
                student.getDob()
        );

        existingStudent.setCourse(
                student.getCourse()
        );

        existingStudent.setBranch(
                student.getBranch()
        );

        existingStudent.setSemester(
                student.getSemester()
        );

        existingStudent.setSection(
                student.getSection()
        );

        // -----------------------------------------------------
        // SAVE STUDENT
        // -----------------------------------------------------

        Student updatedStudent =
                studentRepository.save(
                        existingStudent
                );

        // -----------------------------------------------------
        // FIND USER
        // -----------------------------------------------------

        User user =
                userRepository
                        .findByStudentId(
                                studentId
                        )
                        .orElse(null);

        // -----------------------------------------------------
        // CREATE USER IF MISSING
        // -----------------------------------------------------

        if (user == null) {

            System.out.println(
                    "USER NOT FOUND."
            );

            System.out.println(
                    "CREATING STUDENT USER..."
            );

            if (updatedStudent.getDob() == null
                    || updatedStudent.getDob().isBlank()) {

                throw new RuntimeException(
                        "DOB is required to create student user."
                );
            }

            user = new User();

            user.setStudentId(
                    studentId
            );

            user.setTeacherId(null);

            user.setRole(
                    "STUDENT"
            );

            String hashedPassword =
                    passwordEncoder.encode(
                            updatedStudent.getDob()
                    );

            user.setPasswordHash(
                    hashedPassword
            );
        }

        // Always update email
        user.setEmail(
                updatedStudent.getEmail()
        );

        User savedUser =
                userRepository.save(user);

        System.out.println(
                "STUDENT USER SAVED/UPDATED"
        );

        System.out.println(
                "User ID: "
                        + savedUser.getUserId()
        );

        // -----------------------------------------------------
        // UPDATE ENROLLMENT
        // -----------------------------------------------------

        updateStudentEnrollment(
                updatedStudent
        );

        return updatedStudent;
    }

    // =========================================================
    // DELETE STUDENT
    // =========================================================

    @PreAuthorize("hasRole('ADMIN')")
    @DeleteMapping("/{studentId}")
    @Transactional
    public ResponseEntity<?> deleteStudent(@PathVariable Integer studentId) {

        Student student = studentRepository.findById(studentId)
                .orElseThrow(() -> new org.springframework.web.server.ResponseStatusException(
                        HttpStatus.NOT_FOUND, "Student not found."));

        // 1) Remove biometric data from the AI server first. If AI server is
        // unavailable, do not delete the database records and leave orphaned face data.
        try {
            HttpRequest aiDeleteRequest = HttpRequest.newBuilder()
                    .uri(URI.create("http://127.0.0.1:5001/delete-student/" + studentId))
                    .timeout(Duration.ofSeconds(15))
                    .DELETE()
                    .build();

            HttpResponse<String> aiResponse = HttpClient.newHttpClient()
                    .send(aiDeleteRequest, HttpResponse.BodyHandlers.ofString());

            if (aiResponse.statusCode() < 200 || aiResponse.statusCode() >= 300) {
                throw new org.springframework.web.server.ResponseStatusException(
                        HttpStatus.BAD_GATEWAY,
                        "AI server could not delete face data: " + aiResponse.body());
            }
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new org.springframework.web.server.ResponseStatusException(
                    HttpStatus.SERVICE_UNAVAILABLE, "Student deletion was interrupted.", ex);
        } catch (java.io.IOException ex) {
            throw new org.springframework.web.server.ResponseStatusException(
                    HttpStatus.SERVICE_UNAVAILABLE,
                    "AI server is unavailable. Start the Python server and retry deletion.", ex);
        }

        // 2) Delete dependent attendance rows before deleting the parent student row.
        long attendanceRowsDeleted = attendanceRepository.deleteByStudentId(studentId);

        // 3) Delete class enrollments.
        List<Enrollment> enrollments = enrollmentRepository.findByStudentId(studentId);
        enrollmentRepository.deleteAll(enrollments);

        // 4) Delete the linked login account, if it exists.
        userRepository.findByStudentId(studentId).ifPresent(userRepository::delete);

        // 5) Finally delete the student record. The transaction rolls back all
        // database changes if any database operation above fails.
        studentRepository.delete(student);

        System.out.println("STUDENT PERMANENTLY DELETED: " + studentId);
        System.out.println("ATTENDANCE ROWS DELETED: " + attendanceRowsDeleted);
        System.out.println("ENROLLMENT ROWS DELETED: " + enrollments.size());
        System.out.println("FACE DATA DELETE REQUEST COMPLETED: " + studentId);

        return ResponseEntity.ok(Map.of(
                "message", "Student, attendance, enrollment, login and face data deleted successfully.",
                "studentId", studentId,
                "attendanceRowsDeleted", attendanceRowsDeleted,
                "enrollmentsDeleted", enrollments.size()));
    }

    // =========================================================
    // CREATE USER HELPER
    // =========================================================

    private User createUserForStudent(
            Student student) {

        User user = new User();

        user.setEmail(
                student.getEmail()
        );

        user.setStudentId(
                student.getStudentId()
        );

        user.setTeacherId(null);

        user.setRole(
                "STUDENT"
        );

        user.setPasswordHash(
                student.getPasswordHash()
        );

        User savedUser =
                userRepository.save(user);

        return savedUser;
    }

    // =========================================================
    // ASSIGN STUDENT TO CLASS
    // =========================================================

    private void assignStudentToClass(
            Student student) {

        System.out.println(
                "FINDING CLASS..."
        );

        System.out.println(
                "Branch: "
                        + student.getBranch()
        );

        System.out.println(
                "Semester: "
                        + student.getSemester()
        );

        System.out.println(
                "Section: "
                        + student.getSection()
        );

        Class matchingClass =
                classRepository
                        .findByBranchAndSemesterAndSection(
                                student.getBranch(),
                                student.getSemester(),
                                student.getSection()
                        )
                        .orElseThrow(() ->
                                new RuntimeException(
                                        "No class found for "
                                                + student.getBranch()
                                                + " Semester "
                                                + student.getSemester()
                                                + " Section "
                                                + student.getSection()
                                )
                        );

        // -----------------------------------------------------
        // CHECK EXISTING ENROLLMENT
        // -----------------------------------------------------

        boolean alreadyEnrolled =
                enrollmentRepository
                        .existsByStudentIdAndClassId(
                                student.getStudentId(),
                                matchingClass.getClassId()
                        );

        if (!alreadyEnrolled) {

            Enrollment enrollment =
                    new Enrollment();

            enrollment.setStudentId(
                    student.getStudentId()
            );

            enrollment.setClassId(
                    matchingClass.getClassId()
            );

            enrollmentRepository.save(
                    enrollment
            );

            System.out.println(
                    "STUDENT ENROLLED SUCCESSFULLY"
            );
        }
    }

    // =========================================================
    // UPDATE ENROLLMENT
    // =========================================================

    private void updateStudentEnrollment(
            Student student) {

        List<Enrollment> existingEnrollments =
                enrollmentRepository
                        .findByStudentId(
                                student.getStudentId()
                        );

        enrollmentRepository.deleteAll(
                existingEnrollments
        );

        assignStudentToClass(
                student
        );
    }
}