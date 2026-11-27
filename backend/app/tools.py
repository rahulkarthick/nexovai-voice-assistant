import re
from typing import Optional
from app.database import get_db

def normalize_phone(phone: str) -> str:
    """Strips spaces, dashes, and country symbols so '987-654 3210' becomes '9876543210'."""
    digits = re.sub(r"\D", "", phone or "")
    if len(digits) > 10 and digits.startswith("91"):
        digits = digits[2:]
    return digits

async def check_doctor_availability(doctor_name: Optional[str] = None, date: Optional[str] = None) -> str:
    """Checks available appointment slots filtered optionally by doctor name/specialty or date."""
    db = await get_db()
    try:
        query = """
            SELECT s.id AS slot_id, d.name AS doctor_name, d.specialty, s.date, s.time
            FROM slots s
            JOIN doctors d ON s.doctor_id = d.id
            WHERE s.is_booked = 0
        """
        params = []
        if doctor_name:
            query += " AND (LOWER(d.name) LIKE ? OR LOWER(d.specialty) LIKE ?)"
            term = f"%{doctor_name.lower().strip()}%"
            params.extend([term, term])
        if date:
            query += " AND s.date = ?"
            params.append(date.strip())

        query += " ORDER BY s.date, s.id"
        cursor = await db.execute(query, params)
        rows = await cursor.fetchall()

        if not rows:
            return "No open slots matched that filter. Ask the caller if they would like to check another doctor or date."

        lines = [
            f"Slot ID {r['slot_id']}: {r['doctor_name']} ({r['specialty']}) on {r['date']} at {r['time']}"
            for r in rows
        ]
        return "Available slots:\n" + "\n".join(lines)
    finally:
        await db.close()

async def book_appointment(patient_phone: str, slot_id: int) -> dict:
    """Atomically books an open slot for the confirmed phone number."""
    clean_phone = normalize_phone(patient_phone)
    if len(clean_phone) < 10:
        return {"ok": False, "message": "Invalid phone number. Ask the caller for a valid 10-digit phone number."}

    db = await get_db()
    try:
        cursor = await db.execute(
            "UPDATE slots SET is_booked = 1 WHERE id = ? AND is_booked = 0",
            (slot_id,),
        )
        if cursor.rowcount == 0:
            await db.rollback()
            return {"ok": False, "message": f"Slot ID {slot_id} is no longer available. Offer another open slot."}

        slot_cur = await db.execute(
            """
            SELECT s.id, s.date, s.time, d.id AS doctor_id, d.name AS doctor_name, d.specialty
            FROM slots s JOIN doctors d ON s.doctor_id = d.id
            WHERE s.id = ?
            """,
            (slot_id,),
        )
        slot = await slot_cur.fetchone()

        appt_cur = await db.execute(
            "INSERT INTO appointments (patient_phone, doctor_id, slot_id, status) VALUES (?, ?, ?, 'CONFIRMED')",
            (clean_phone, slot["doctor_id"], slot_id),
        )
        await db.commit()

        return {
            "ok": True,
            "appointment_id": appt_cur.lastrowid,
            "message": f"CONFIRMED: Appointment booked with {slot['doctor_name']} ({slot['specialty']}) on {slot['date']} at {slot['time']} for phone number {clean_phone}.",
        }
    finally:
        await db.close()

async def cancel_appointment(patient_phone: str) -> dict:
    """Cancels the most recent active appointment matching the caller's confirmed phone number."""
    clean_phone = normalize_phone(patient_phone)
    if len(clean_phone) < 10:
        return {"ok": False, "message": "Invalid phone number. Ask the caller for their 10-digit phone number."}

    db = await get_db()
    try:
        cursor = await db.execute(
            """
            SELECT a.id AS appointment_id, a.slot_id, d.name AS doctor_name, s.date, s.time
            FROM appointments a
            JOIN doctors d ON a.doctor_id = d.id
            JOIN slots s ON a.slot_id = s.id
            WHERE a.patient_phone = ? AND a.status = 'CONFIRMED'
            ORDER BY a.id DESC LIMIT 1
            """,
            (clean_phone,),
        )
        appt = await cursor.fetchone()
        if not appt:
            return {"ok": False, "message": f"No active appointment found for phone number {clean_phone}."}

        await db.execute("DELETE FROM appointments WHERE id = ?", (appt["appointment_id"],))
        await db.execute("UPDATE slots SET is_booked = 0 WHERE id = ?", (appt["slot_id"],))
        await db.commit()

        return {
            "ok": True,
            "appointment_id": appt["appointment_id"],
            "message": f"CANCELLED: Appointment with {appt['doctor_name']} on {appt['date']} at {appt['time']} for {clean_phone} has been cancelled and the slot is open again.",
        }
    finally:
        await db.close()
