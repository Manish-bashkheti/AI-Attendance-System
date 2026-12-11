package com.aiattendance.backend.repository;

import java.util.List;

import com.aiattendance.backend.Attendance;
import org.springframework.data.jpa.repository.JpaRepository;

public interface AttendanceRepository extends JpaRepository<Attendance, Integer> {

    boolean existsByStudentIdAndClassIdAndSubjectIdAndAttendanceDate(
            Integer studentId, Integer classId, Integer subjectId, java.time.LocalDate attendanceDate);

    long countByStudentIdAndStatus(Integer studentId, String status);

    long countByStudentId(Integer studentId);

    long deleteByStudentId(Integer studentId);

    boolean existsBySessionIdAndStudentId(Integer sessionId, Integer studentId);

    List<Attendance> findBySessionIdIn(List<Integer> sessionIds);

    List<Attendance> findByStudentIdOrderByAttendanceDateDescMarkedTimeDesc(Integer studentId);
}
