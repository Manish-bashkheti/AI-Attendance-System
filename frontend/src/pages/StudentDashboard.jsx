import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import axios from "axios";
import "./StudentDashboard.css";

function StudentDashboard() {
    const navigate = useNavigate();

    const [student, setStudent] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [activeSection, setActiveSection] = useState("overview");
    const [attendanceRows, setAttendanceRows] = useState([]);
    const [attendanceRate, setAttendanceRate] = useState(null);
    const [attendanceLoading, setAttendanceLoading] = useState(false);
    const [attendanceError, setAttendanceError] = useState("");
    const [showFaceRegistration, setShowFaceRegistration] = useState(false);
    const [faceImages, setFaceImages] = useState([]);
    const [faceMessage, setFaceMessage] = useState("");
    const [faceError, setFaceError] = useState("");
    const [faceSubmitting, setFaceSubmitting] = useState(false);
    const [cameraError, setCameraError] = useState("");
    const videoRef = useRef(null);
    const canvasRef = useRef(null);
    const cameraStreamRef = useRef(null);

    const studentId = localStorage.getItem("studentId");
    const token = localStorage.getItem("token");
    const initials = (student?.name || "Student")
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((part) => part[0]?.toUpperCase() || "")
        .join("");
    const today = new Intl.DateTimeFormat("en-IN", {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric"
    }).format(new Date());

    const presentCount = attendanceRows.filter((row) => String(row.status).toLowerCase() === "present").length;
    const absentCount = attendanceRows.filter((row) => String(row.status).toLowerCase() === "absent").length;
    const pendingCount = attendanceRows.filter((row) => !["present", "absent"].includes(String(row.status).toLowerCase())).length;
    const overallRate = attendanceRows.length ? (presentCount / attendanceRows.length) * 100 : 0;
    const subjectAttendance = Object.values(attendanceRows.reduce((groups, row) => {
        const key = row.subjectId ?? "unknown";
        if (!groups[key]) groups[key] = { subjectId: row.subjectId, subjectName: row.subjectName || `Subject ${row.subjectId ?? "—"}`, rows: [] };
        groups[key].rows.push(row);
        return groups;
    }, {})).map((group) => {
        const present = group.rows.filter((row) => String(row.status).toLowerCase() === "present").length;
        const absent = group.rows.filter((row) => String(row.status).toLowerCase() === "absent").length;
        const total = present + absent;
        return { ...group, present, absent, total, percentage: total ? (present / total) * 100 : 0 };
    }).sort((a, b) => String(a.subjectName).localeCompare(String(b.subjectName)));

    useEffect(() => {
        if (!showFaceRegistration) {
            if (cameraStreamRef.current) {
                cameraStreamRef.current.getTracks().forEach((track) => track.stop());
                cameraStreamRef.current = null;
            }
            return undefined;
        }

        let cancelled = false;
        const openCamera = async () => {
            setCameraError("");
            try {
                const stream = await navigator.mediaDevices.getUserMedia({
                    video: {
                        facingMode: "user",
                        width: { ideal: 1280 },
                        height: { ideal: 720 }
                    },
                    audio: false
                });

                if (cancelled) {
                    stream.getTracks().forEach((track) => track.stop());
                    return;
                }

                cameraStreamRef.current = stream;
                if (videoRef.current) {
                    videoRef.current.srcObject = stream;
                    await videoRef.current.play();
                }
            } catch (cameraException) {
                console.error("Unable to access camera:", cameraException);
                setCameraError("Camera access was blocked. Allow camera permission and try again.");
            }
        };

        openCamera();
        return () => {
            cancelled = true;
            if (cameraStreamRef.current) {
                cameraStreamRef.current.getTracks().forEach((track) => track.stop());
                cameraStreamRef.current = null;
            }
        };
    }, [showFaceRegistration]);

    useEffect(() => {
        if (!studentId || !token) {
            navigate("/student-login");
            return;
        }
        fetchStudent();
        // The login token and student ID are read once when the dashboard mounts.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        if (activeSection === "attendance" && studentId && token) {
            fetchAttendance();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeSection]);

    const fetchAttendance = async () => {
        setAttendanceLoading(true);
        setAttendanceError("");
        try {
            const response = await axios.get(
                `http://localhost:8080/students/${studentId}/attendance`,
                { headers: { Authorization: `Bearer ${token}` } }
            );
            const rows = Array.isArray(response.data?.records)
                ? response.data.records
                : Array.isArray(response.data) ? response.data : [];
            setAttendanceRows(rows);
            const present = rows.filter((row) => String(row.status).toLowerCase() === "present").length;
            setAttendanceRate(rows.length ? (present / rows.length) * 100 : 0);
        } catch (attendanceException) {
            console.error("Failed to fetch student attendance:", attendanceException);
            if (attendanceException.response?.status === 401 || attendanceException.response?.status === 403) {
                setAttendanceError("Your session could not access this attendance record. Please sign in again.");
            } else {
                setAttendanceError("Unable to load attendance records. Please refresh and try again.");
            }
            setAttendanceRows([]);
            setAttendanceRate(null);
        } finally {
            setAttendanceLoading(false);
        }
    };

    const fetchStudent = async () => {
        try {
            const response = await axios.get(
                `http://localhost:8080/students/${studentId}`,
                { headers: { Authorization: `Bearer ${token}` } }
            );
            setStudent(response.data);
        } catch (fetchException) {
            console.error("Failed to fetch student:", fetchException);
            if (fetchException.response?.status === 401 || fetchException.response?.status === 403) {
                localStorage.removeItem("token");
                localStorage.removeItem("role");
                localStorage.removeItem("userId");
                localStorage.removeItem("studentId");
                navigate("/student-login");
            } else {
                setError("We couldn't load your student information. Please refresh the page.");
            }
        } finally {
            setLoading(false);
        }
    };

    const stopCamera = () => {
        if (cameraStreamRef.current) {
            cameraStreamRef.current.getTracks().forEach((track) => track.stop());
            cameraStreamRef.current = null;
        }
    };

    const closeFaceRegistration = () => {
        setShowFaceRegistration(false);
        stopCamera();
    };

    const captureFace = () => {
        const video = videoRef.current;
        const canvas = canvasRef.current;
        if (!video || !canvas || !video.videoWidth || !video.videoHeight) {
            setCameraError("Camera is still starting. Please wait a moment.");
            return;
        }
        if (faceImages.length >= 5) return;

        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const context = canvas.getContext("2d");
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        const imageData = canvas.toDataURL("image/jpeg", 0.9).split(",")[1];
        setFaceImages((current) => [...current, imageData]);
        setFaceError("");
        setFaceMessage("");
    };

    const removeCapturedFace = (index) => {
        setFaceImages((current) => current.filter((_, imageIndex) => imageIndex !== index));
    };

    const submitFaceRegistration = async () => {
        if (faceImages.length !== 5) {
            setFaceError("Please capture all 5 face photos before submitting.");
            return;
        }

        setFaceSubmitting(true);
        setFaceError("");
        setFaceMessage("");
        try {
            const response = await axios.post(
                `http://localhost:8080/students/${studentId}/register-face`,
                { images: faceImages },
                {
                    headers: { Authorization: `Bearer ${token}` },
                    timeout: 70000
                }
            );
            setFaceMessage(response.data?.message || "Your face has been registered successfully.");
            setStudent((currentStudent) => ({ ...currentStudent, faceRegistered: true }));
            setFaceImages([]);
            closeFaceRegistration();
        } catch (registrationException) {
            console.error("Face registration failed:", registrationException);
            const message = registrationException.response?.data?.message
                || registrationException.response?.data
                || "Face registration failed. Please try again.";
            setFaceError(
                typeof message === "string"
                    ? message
                    : "Face registration failed. Please try again."
            );
        } finally {
            setFaceSubmitting(false);
        }
    };

    const handleLogout = () => {
        stopCamera();
        localStorage.removeItem("token");
        localStorage.removeItem("role");
        localStorage.removeItem("userId");
        localStorage.removeItem("studentId");
        navigate("/student-login");
    };

    const openFaceRegistration = () => {
        setFaceImages([]);
        setFaceError("");
        setFaceMessage("");
        setShowFaceRegistration(true);
    };

    if (loading) {
        return (
            <div className="sp-loading">
                <div className="sp-loader" />
                <strong>Preparing your student portal</strong>
                <span>Loading your academic information…</span>
            </div>
        );
    }

    return (
        <div className="sp-portal">
            <aside className="sp-sidebar">
                <div className="sp-brand">
                    <div className="sp-brand-mark">A<span>+</span></div>
                    <div>
                        <div className="sp-brand-name">Attend<span>AI</span></div>
                        <small>STUDENT PORTAL</small>
                    </div>
                </div>

                <div className="sp-side-label">WORKSPACE</div>
                <nav className="sp-nav" aria-label="Student portal navigation">
                    <button
                        type="button"
                        className={activeSection === "overview" ? "active" : ""}
                        onClick={() => setActiveSection("overview")}
                    >
                        <span className="sp-nav-icon">⌂</span>
                        <span>Overview</span>
                    </button>
                    <button
                        type="button"
                        className={activeSection === "attendance" ? "active" : ""}
                        onClick={() => setActiveSection("attendance")}
                    >
                        <span className="sp-nav-icon">▤</span>
                        Attendance
                    </button>
                    <button
                        type="button"
                        className={activeSection === "profile" ? "active" : ""}
                        onClick={() => setActiveSection("profile")}
                    >
                        <span className="sp-nav-icon">◎</span>
                        <span>My profile</span>
                    </button>
                    <button
                        type="button"
                        className={activeSection === "identity" ? "active" : ""}
                        onClick={() => setActiveSection("identity")}
                    >
                        <span className="sp-nav-icon">◈</span>
                        <span>Face identity</span>
                        {student?.faceRegistered && <i className="sp-nav-check">✓</i>}
                    </button>
                </nav>

                <div className="sp-sidebar-bottom">
                    <div className="sp-help-card">
                        <div className="sp-help-icon">✦</div>
                        <strong>Need a hand?</strong>
                        <p>For login or attendance support, contact your campus administrator.</p>
                    </div>
                    <button type="button" className="sp-logout" onClick={handleLogout}>
                        <span>↪</span> Sign out
                    </button>
                    <div className="sp-sidebar-foot">ATTENDANCE • MADE SMARTER</div>
                </div>
            </aside>

            <main className="sp-main">
                <header className="sp-topbar">
                    <div>
                        <div className="sp-breadcrumb">Student portal <span>/</span> {activeSection === "overview" ? "Overview" : activeSection === "attendance" ? "My attendance" : activeSection === "profile" ? "My profile" : "Face identity"}</div>
                        <div className="sp-date">{today}</div>
                    </div>
                    <div className="sp-top-user">
                        <div className="sp-top-user-copy">
                            <strong>{student?.name || "Student"}</strong>
                            <span>Student account</span>
                        </div>
                        <div className="sp-avatar">{initials || "ST"}</div>
                    </div>
                </header>

                <div className="sp-content">
                    {error && (
                        <div className="sp-alert sp-alert-error" role="alert">
                            <span>!</span><p>{error}</p><button type="button" onClick={fetchStudent}>Retry</button>
                        </div>
                    )}

                    {student && activeSection === "overview" && (
                        <>
                            <section className="sp-welcome">
                                <div className="sp-welcome-copy">
                                    <div className="sp-eyebrow"><i /> YOUR CAMPUS, IN ONE PLACE</div>
                                    <h1>Welcome back, {student.name?.split(" ")[0] || "Student"}.</h1>
                                    <p>Here’s your student profile and identity setup at a glance.</p>
                                    <button type="button" className="sp-primary-button" onClick={() => setActiveSection("profile")}>
                                        View my profile <span>↗</span>
                                    </button>
                                </div>
                                <div className="sp-welcome-art" aria-hidden="true">
                                    <div className="sp-orbit sp-orbit-one" />
                                    <div className="sp-orbit sp-orbit-two" />
                                    <div className="sp-art-cap">⌂</div>
                                    <div className="sp-art-spark">✦</div>
                                </div>
                                <div className="sp-welcome-glow" />
                            </section>

                            <div className="sp-section-heading">
                                <div>
                                    <h2>Your academic snapshot</h2>
                                    <p>Your registered academic details.</p>
                                </div>
                                <span className="sp-live-badge"><i /> PROFILE SYNCED</span>
                            </div>

                            <section className="sp-stat-grid">
                                <article className="sp-stat-card">
                                    <div className="sp-stat-top"><span>STUDENT ID</span><i className="sp-stat-icon blue">▤</i></div>
                                    <strong>{student.studentId ?? "—"}</strong>
                                    <p>Your unique campus identifier</p>
                                </article>
                                <article className="sp-stat-card">
                                    <div className="sp-stat-top"><span>BRANCH</span><i className="sp-stat-icon violet">⌘</i></div>
                                    <strong>{student.branch || "—"}</strong>
                                    <p>Your academic department</p>
                                </article>
                                <article className="sp-stat-card">
                                    <div className="sp-stat-top"><span>SEMESTER</span><i className="sp-stat-icon amber">◷</i></div>
                                    <strong>{student.semester ?? "—"}</strong>
                                    <p>Current academic semester</p>
                                </article>
                                <article className="sp-stat-card">
                                    <div className="sp-stat-top"><span>SECTION</span><i className="sp-stat-icon green">▦</i></div>
                                    <strong>{student.section || "—"}</strong>
                                    <p>Your assigned class section</p>
                                </article>
                            </section>

                            <div className="sp-lower-grid">
                                <section className="sp-panel">
                                    <div className="sp-panel-heading">
                                        <div><h2>Student profile</h2><p>Your basic academic identity.</p></div>
                                        <button type="button" onClick={() => setActiveSection("profile")}>View details <span>↗</span></button>
                                    </div>
                                    <div className="sp-profile-summary">
                                        <div className="sp-avatar sp-avatar-large">{initials || "ST"}</div>
                                        <div><strong>{student.name || "Student"}</strong><span>Student ID · {student.studentId ?? "—"}</span></div>
                                        <span className="sp-profile-tag">ACTIVE PROFILE</span>
                                    </div>
                                    <div className="sp-profile-lines">
                                        <div><span>Course</span><strong>{student.course || "—"}</strong></div>
                                        <div><span>Branch</span><strong>{student.branch || "—"}</strong></div>
                                        <div><span>Semester / Section</span><strong>{student.semester ?? "—"} / {student.section || "—"}</strong></div>
                                    </div>
                                </section>

                                <section className="sp-panel sp-identity-panel">
                                    <div className="sp-panel-heading">
                                        <div><h2>Face identity</h2><p>AI attendance recognition setup.</p></div>
                                        <span className={student.faceRegistered ? "sp-status-pill is-done" : "sp-status-pill is-pending"}>
                                            {student.faceRegistered ? "Registered" : "Setup needed"}
                                        </span>
                                    </div>
                                    <div className="sp-identity-visual"><div className="sp-face-symbol">◎</div><div><strong>{student.faceRegistered ? "Your identity is ready" : "Complete your face setup"}</strong><p>{student.faceRegistered ? "Your registered face can be used by the attendance system." : "Capture five clear face samples to enable AI recognition."}</p></div></div>
                                    {!student.faceRegistered && <button type="button" className="sp-primary-button sp-full-button" onClick={openFaceRegistration}>Register my face <span>↗</span></button>}
                                    {student.faceRegistered && <div className="sp-complete-note"><span>✓</span> Face registration completed</div>}
                                </section>
                            </div>
                            {faceMessage && <div className="sp-alert sp-alert-success" role="status"><span>✓</span><p>{faceMessage}</p><button type="button" onClick={() => setFaceMessage("")}>Dismiss</button></div>}
                        </>
                    )}

                    {student && activeSection === "attendance" && (
                        <section className="sp-page-section">
                            <div className="sp-page-heading sp-attendance-page-heading">
                                <div><span className="sp-eyebrow">ACADEMIC RECORD</span><h1>My Attendance</h1><p>Subject-wise aur overall attendance ka complete record.</p></div>
                                <button type="button" className="sp-primary-button" onClick={fetchAttendance} disabled={attendanceLoading}>{attendanceLoading ? "Refreshing…" : "↻ Refresh"}</button>
                            </div>
                            {attendanceError && <div className="sp-inline-error">{attendanceError}</div>}
                            {attendanceLoading && attendanceRows.length === 0 ? <div className="sp-empty-state">Loading your attendance records…</div> : (
                                <>
                                    <div className="sp-attendance-summary">
                                        <div className="sp-attendance-summary-card sp-attendance-overall-card"><span>Overall attendance</span><strong>{attendanceRows.length ? `${overallRate.toFixed(1)}%` : "—"}</strong><div className="sp-attendance-progress"><div style={{ width: `${overallRate}%` }} /></div><small>Across all recorded subjects</small></div>
                                        <div className="sp-attendance-summary-card"><span>Total classes held</span><strong>{presentCount + absentCount}</strong><small>Finalised attendance records</small></div>
                                        <div className="sp-attendance-summary-card"><span>Present</span><strong className="sp-attendance-present-number">{presentCount}</strong><small>Classes attended</small></div>
                                        <div className="sp-attendance-summary-card"><span>Absent</span><strong className="sp-attendance-absent-number">{absentCount}</strong><small>Classes missed</small></div>
                                    </div>
                                    {pendingCount > 0 && <p className="sp-attendance-pending-note">{pendingCount} record(s) have a pending or unrecognised status and are not included in the percentage.</p>}

                                    <div className="sp-panel sp-subject-attendance-panel">
                                        <div className="sp-panel-heading"><div><h3>Subject-wise attendance</h3><p>Each subject is calculated separately.</p></div></div>
                                        {subjectAttendance.length === 0 ? <div className="sp-empty-state">No subject attendance records found yet.</div> : (
                                            <div className="sp-subject-attendance-grid">
                                                {subjectAttendance.map((subject) => (
                                                    <article className="sp-subject-attendance-card" key={subject.subjectId ?? subject.subjectName}>
                                                        <div className="sp-subject-attendance-top"><div><h4>{subject.subjectName}</h4><span>Subject ID: {subject.subjectId ?? "—"}</span></div><strong className={subject.percentage >= 75 ? "good" : "low"}>{subject.percentage.toFixed(1)}%</strong></div>
                                                        <div className="sp-attendance-progress"><div className={subject.percentage >= 75 ? "good" : "low"} style={{ width: `${subject.percentage}%` }} /></div>
                                                        <div className="sp-subject-attendance-stats"><span>Total classes <b>{subject.total}</b></span><span>Present <b className="sp-attendance-present-number">{subject.present}</b></span><span>Absent <b className="sp-attendance-absent-number">{subject.absent}</b></span></div>
                                                    </article>
                                                ))}
                                            </div>
                                        )}
                                    </div>

                                    <div className="sp-panel sp-attendance-table-panel">
                                        <div className="sp-panel-heading"><div><h3>Attendance history</h3><p>Date-wise record of your classes.</p></div></div>
                                        {attendanceRows.length === 0 ? <div className="sp-empty-state">No attendance records found yet.</div> :
                                            <div className="sp-table-scroll"><table className="sp-attendance-table"><thead><tr><th>Date</th><th>Subject</th><th>Class ID</th><th>Marked at</th><th>Status</th></tr></thead><tbody>
                                                {attendanceRows.map((row) => <tr key={row.attendanceId}><td>{row.attendanceDate || "—"}</td><td>{row.subjectName || `Subject ${row.subjectId ?? "—"}`}</td><td>{row.classId ?? "—"}</td><td>{row.markedTime || "—"}</td><td><span className={`sp-status-pill ${String(row.status || "").toLowerCase()}`}>{row.status || "Unknown"}</span></td></tr>)}
                                            </tbody></table></div>}
                                    </div>
                                </>
                            )}
                        </section>
                    )}

                    {student && activeSection === "profile" && (
                        <>
                            <section className="sp-page-heading">
                                <div className="sp-eyebrow sp-eyebrow-light"><i /> STUDENT INFORMATION</div>
                                <h1>My profile</h1>
                                <p>Review the academic information linked to your student account.</p>
                            </section>
                            <section className="sp-profile-hero">
                                <div className="sp-avatar sp-avatar-xl">{initials || "ST"}</div>
                                <div><h2>{student.name || "Student"}</h2><p>Student ID · {student.studentId ?? "—"}</p><span className="sp-profile-tag">STUDENT ACCOUNT</span></div>
                            </section>
                            <section className="sp-panel">
                                <div className="sp-panel-heading"><div><h2>Academic details</h2><p>Information maintained by your campus administrator.</p></div></div>
                                <div className="sp-detail-grid">
                                    <div><span>Student ID</span><strong>{student.studentId ?? "—"}</strong></div>
                                    <div><span>Full name</span><strong>{student.name || "—"}</strong></div>
                                    <div><span>Email address</span><strong>{student.email || "—"}</strong></div>
                                    <div><span>Course</span><strong>{student.course || "—"}</strong></div>
                                    <div><span>Branch</span><strong>{student.branch || "—"}</strong></div>
                                    <div><span>Semester</span><strong>{student.semester ?? "—"}</strong></div>
                                    <div><span>Section</span><strong>{student.section || "—"}</strong></div>
                                </div>
                            </section>
                        </>
                    )}

                    {student && activeSection === "identity" && (
                        <>
                            <section className="sp-page-heading">
                                <div className="sp-eyebrow sp-eyebrow-light"><i /> AI ATTENDANCE SECURITY</div>
                                <h1>Face identity</h1>
                                <p>Manage the face identity used by the classroom attendance system.</p>
                            </section>
                            <section className="sp-panel sp-identity-page">
                                <div className="sp-identity-visual">
                                    <div className="sp-face-symbol large">◎</div>
                                    <div><h2>{student.faceRegistered ? "Face registered successfully" : "Your face is not registered yet"}</h2><p>{student.faceRegistered ? "Your face samples are saved for AI-powered classroom recognition." : "Register five clear face samples. Keep your face centered and use even lighting."}</p></div>
                                </div>
                                {student.faceRegistered
                                    ? <div className="sp-complete-note"><span>✓</span> Your face identity is active.</div>
                                    : <button type="button" className="sp-primary-button" onClick={openFaceRegistration}>Start face registration <span>↗</span></button>}
                                <div className="sp-privacy-note"><strong>Privacy note</strong><p>Your captured face images are sent to the project’s local AI server and stored in its student face-data folder for recognition.</p></div>
                            </section>
                        </>
                    )}

                    <footer className="sp-footer"><span>AttendAI</span> · AI Attendance System <span className="sp-footer-right">Student workspace · Secure access</span></footer>
                </div>
            </main>

            {showFaceRegistration && (
                <div className="sp-modal-backdrop" role="presentation" onMouseDown={(event) => {
                    if (event.target === event.currentTarget && !faceSubmitting) closeFaceRegistration();
                }}>
                    <section className="sp-modal" role="dialog" aria-modal="true" aria-labelledby="sp-modal-title">
                        <div className="sp-modal-header">
                            <div>
                                <div className="sp-eyebrow sp-eyebrow-light"><i /> STUDENT IDENTITY SETUP</div>
                                <h2 id="sp-modal-title">Register your face</h2>
                                <p>Capture five clear images. Keep your face centered and use good lighting.</p>
                            </div>
                            <button type="button" className="sp-modal-close" onClick={closeFaceRegistration} disabled={faceSubmitting} aria-label="Close face registration">×</button>
                        </div>

                        <div className="sp-modal-grid">
                            <div className="sp-camera-column">
                                <div className="sp-camera-frame">
                                    <video ref={videoRef} autoPlay playsInline muted />
                                    {!cameraError && <div className="sp-camera-guide" />}
                                    {cameraError && <p>{cameraError}</p>}
                                    <span className="sp-camera-live"><i /> LIVE CAMERA</span>
                                </div>
                                <canvas ref={canvasRef} className="sp-hidden-canvas" />
                                <div className="sp-capture-row">
                                    <div><strong>Photos captured</strong><span>{faceImages.length} of 5</span></div>
                                    <button type="button" className="sp-secondary-button" onClick={captureFace} disabled={faceImages.length >= 5 || !!cameraError}>＋ Capture photo</button>
                                </div>
                                <div className="sp-progress-track"><div style={{ width: `${faceImages.length * 20}%` }} /></div>
                                <p className="sp-camera-tip">Tip: capture slightly different angles while keeping your face clearly visible.</p>
                            </div>

                            <div className="sp-samples-column">
                                <div className="sp-samples-heading"><h3>Your face samples</h3><span>{faceImages.length}/5</span></div>
                                <p>Remove a sample and recapture it if the image is blurry or poorly lit.</p>
                                <div className="sp-sample-grid">
                                    {[0, 1, 2, 3, 4].map((index) => (
                                        <div key={index} className={`sp-sample ${faceImages[index] ? "has-image" : ""}`}>
                                            {faceImages[index] ? (
                                                <>
                                                    <img src={`data:image/jpeg;base64,${faceImages[index]}`} alt={`Face sample ${index + 1}`} />
                                                    <button type="button" onClick={() => removeCapturedFace(index)} disabled={faceSubmitting} aria-label={`Remove photo ${index + 1}`}>×</button>
                                                    <span>Sample {index + 1}</span>
                                                </>
                                            ) : <span className="sp-sample-placeholder"><b>{String(index + 1).padStart(2, "0")}</b>Photo slot</span>}
                                        </div>
                                    ))}
                                </div>
                                <div className="sp-privacy-note"><strong>Privacy & security</strong><p>Your face samples are sent to the project’s local AI server and stored for attendance recognition.</p></div>
                            </div>
                        </div>

                        {faceError && <div className="sp-alert sp-alert-error sp-modal-alert" role="alert"><span>!</span><p>{faceError}</p></div>}
                        <div className="sp-modal-footer">
                            <button type="button" className="sp-cancel-button" onClick={closeFaceRegistration} disabled={faceSubmitting}>Cancel</button>
                            <button type="button" className="sp-primary-button" onClick={submitFaceRegistration} disabled={faceImages.length !== 5 || faceSubmitting}>
                                {faceSubmitting ? "Registering…" : "Submit face registration"} <span>↗</span>
                            </button>
                        </div>
                    </section>
                </div>
            )}
        </div>
    );
}

export default StudentDashboard;
