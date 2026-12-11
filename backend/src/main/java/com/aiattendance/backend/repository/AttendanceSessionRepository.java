package com.aiattendance.backend.repository;

import java.util.List;

import com.aiattendance.backend.AttendanceSession;
import org.springframework.data.jpa.repository.JpaRepository;

public interface AttendanceSessionRepository
        extends JpaRepository<AttendanceSession, Integer> {

    boolean existsBySessionIdAndStatus(
            Integer sessionId,
            String status);

    List<AttendanceSession> findByStatus(String status);
    java.util.Optional<AttendanceSession> findFirstByStatusOrderBySessionIdDesc(String status);

    List<AttendanceSession> findByTeacherId(Integer teacherId);
}