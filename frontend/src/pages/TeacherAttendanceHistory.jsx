import { useEffect, useMemo, useState } from "react";

const API = "http://localhost:8080";

export default function TeacherAttendanceHistory() {
  const teacherId = localStorage.getItem("teacherId");
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("ALL");

  useEffect(() => {
    let active = true;
    async function load() {
      if (!teacherId) {
        setError("Teacher ID was not found. Please log in again.");
        setLoading(false);
        return;
      }
      try {
        const response = await fetch(`${API}/attendance/teacher/${teacherId}`);
        if (!response.ok) throw new Error("Unable to load attendance history.");
        const data = await response.json();
        if (active) setRecords(Array.isArray(data) ? data : []);
      } catch (err) {
        if (active) setError(err.message || "Unable to connect to the server.");
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => { active = false; };
  }, [teacherId]);

  const filtered = useMemo(() => records.filter((item) => {
    const matchesStatus = status === "ALL" || String(item.status).toUpperCase() === status;
    const text = `${item.studentName || ""} ${item.studentId || ""} ${item.classId || ""} ${item.subjectId || ""}`.toLowerCase();
    return matchesStatus && text.includes(query.toLowerCase());
  }), [records, query, status]);

  const present = records.filter((r) => String(r.status).toUpperCase() === "PRESENT").length;
  const absent = records.filter((r) => String(r.status).toUpperCase() === "ABSENT").length;
  const card = { background: "#fff", border: "1px solid #e5eaf2", borderRadius: 16, padding: 20, boxShadow: "0 4px 18px rgba(15,23,42,.04)" };

  return <div style={{ minHeight: "100vh", background: "#f5f7fb", color: "#172033", fontFamily: "Inter,Arial,sans-serif", padding: "28px clamp(16px,4vw,48px)" }}>
    <div style={{ maxWidth: 1180, margin: "0 auto" }}>
      <button onClick={() => window.location.href = "/teacher"} style={{ border: 0, background: "transparent", color: "#2563eb", fontWeight: 700, cursor: "pointer", padding: 0, marginBottom: 22 }}>← Back to dashboard</button>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 16, flexWrap: "wrap", alignItems: "end", marginBottom: 24 }}>
        <div><p style={{ color: "#64748b", margin: "0 0 7px", fontSize: 13, fontWeight: 700, letterSpacing: 1 }}>TEACHER PORTAL</p><h1 style={{ margin: 0, fontSize: 30 }}>Attendance History</h1><p style={{ color: "#64748b", margin: "8px 0 0" }}>Your class sessions and student attendance records.</p></div>
        <button onClick={() => window.location.reload()} style={{ background: "#fff", border: "1px solid #dbe2ec", borderRadius: 10, padding: "10px 16px", cursor: "pointer", fontWeight: 600 }}>↻ Refresh</button>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(170px,1fr))", gap: 14, marginBottom: 20 }}>
        <div style={card}><div style={{ color: "#64748b", fontSize: 13 }}>Total records</div><strong style={{ display: "block", fontSize: 28, marginTop: 8 }}>{records.length}</strong></div>
        <div style={card}><div style={{ color: "#15803d", fontSize: 13 }}>Present</div><strong style={{ display: "block", fontSize: 28, marginTop: 8 }}>{present}</strong></div>
        <div style={card}><div style={{ color: "#dc2626", fontSize: 13 }}>Absent</div><strong style={{ display: "block", fontSize: 28, marginTop: 8 }}>{absent}</strong></div>
      </div>
      <section style={card}>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 18 }}>
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search student, ID, class..." style={{ flex: "1 1 240px", padding: "11px 13px", border: "1px solid #dbe2ec", borderRadius: 10, outlineColor: "#2563eb" }} />
          <select value={status} onChange={(e) => setStatus(e.target.value)} style={{ padding: "11px 13px", border: "1px solid #dbe2ec", borderRadius: 10, background: "white" }}><option value="ALL">All statuses</option><option value="PRESENT">Present</option><option value="ABSENT">Absent</option></select>
        </div>
        {loading ? <p style={{ color: "#64748b", padding: 24, textAlign: "center" }}>Loading attendance records...</p> : error ? <p style={{ color: "#dc2626", padding: 24, textAlign: "center" }}>{error}</p> : filtered.length === 0 ? <p style={{ color: "#64748b", padding: 28, textAlign: "center" }}>No attendance records found for your sessions.</p> : <div style={{ overflowX: "auto" }}><table style={{ width: "100%", borderCollapse: "collapse", minWidth: 720 }}><thead><tr>{["Student", "Student ID", "Class ID", "Subject ID", "Date", "Time", "Status"].map((h) => <th key={h} style={{ textAlign: "left", padding: "13px 12px", color: "#64748b", fontSize: 12, borderBottom: "1px solid #e5eaf2", whiteSpace: "nowrap" }}>{h}</th>)}</tr></thead><tbody>{filtered.map((r) => <tr key={r.attendanceId}><td style={td}>{r.studentName || "Unknown"}</td><td style={td}>{r.studentId}</td><td style={td}>{r.classId}</td><td style={td}>{r.subjectId}</td><td style={td}>{r.attendanceDate || "—"}</td><td style={td}>{r.markedTime || "—"}</td><td style={td}><span style={{ padding: "5px 10px", borderRadius: 20, fontSize: 12, fontWeight: 700, color: String(r.status).toUpperCase() === "PRESENT" ? "#15803d" : "#b91c1c", background: String(r.status).toUpperCase() === "PRESENT" ? "#dcfce7" : "#fee2e2" }}>{r.status || "—"}</span></td></tr>)}</tbody></table></div>}
      </section>
      <p style={{ color: "#94a3b8", fontSize: 12, marginTop: 18 }}>Records are loaded from attendance sessions assigned to Teacher ID {teacherId || "—"}.</p>
    </div>
  </div>;
}

const td = { padding: "14px 12px", borderBottom: "1px solid #eef2f7", fontSize: 13, whiteSpace: "nowrap" };
