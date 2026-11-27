import aiosqlite
import os
from dotenv import load_dotenv

load_dotenv()

DB_PATH = os.getenv("DATABASE_URL", "clinic.db")

async def get_db():
    """Returns an async SQLite connection with foreign keys enabled."""
    db = await aiosqlite.connect(DB_PATH)
    db.row_factory = aiosqlite.Row
    await db.execute("PRAGMA foreign_keys = ON;")
    return db

async def init_db():
    """Initializes schema, enables WAL mode for concurrent reads/writes, and seeds clinic data."""
    db = await get_db()
    try:
        await db.execute("PRAGMA journal_mode = WAL;")
        await db.execute("PRAGMA synchronous = NORMAL;")

        await db.executescript("""
            CREATE TABLE IF NOT EXISTS doctors (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                specialty TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS slots (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                doctor_id INTEGER NOT NULL,
                date TEXT NOT NULL,
                time TEXT NOT NULL,
                is_booked INTEGER NOT NULL DEFAULT 0,
                FOREIGN KEY (doctor_id) REFERENCES doctors(id)
            );

            CREATE TABLE IF NOT EXISTS appointments (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                patient_phone TEXT NOT NULL,
                doctor_id INTEGER NOT NULL,
                slot_id INTEGER NOT NULL UNIQUE,
                status TEXT NOT NULL DEFAULT 'CONFIRMED',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (doctor_id) REFERENCES doctors(id),
                FOREIGN KEY (slot_id) REFERENCES slots(id)
            );
        """)

        cursor = await db.execute("SELECT COUNT(*) as count FROM doctors")
        row = await cursor.fetchone()
        if row["count"] == 0:
            await db.executemany(
                "INSERT INTO doctors (id, name, specialty) VALUES (?, ?, ?)",
                [
                    (1, "Dr. Ananya Rao", "Cardiology"),
                    (2, "Dr. Vikram Menon", "General Medicine"),
                    (3, "Dr. Priya Nair", "Dermatology"),
                ],
            )
            await db.executemany(
                "INSERT INTO slots (doctor_id, date, time, is_booked) VALUES (?, ?, ?, 0)",
                [
                    (1, "2026-11-28", "10:00 AM"),
                    (1, "2026-11-28", "11:30 AM"),
                    (1, "2026-11-29", "02:00 PM"),
                    (2, "2026-11-28", "09:30 AM"),
                    (2, "2026-11-28", "04:00 PM"),
                    (2, "2026-11-29", "10:30 AM"),
                    (3, "2026-11-28", "01:00 PM"),
                    (3, "2026-11-29", "03:30 PM"),
                ],
            )
        await db.commit()
    finally:
        await db.close()
