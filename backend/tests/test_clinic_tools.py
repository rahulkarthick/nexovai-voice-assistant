import os
import tempfile
import pytest
import pytest_asyncio
from app import database
from app.tools import check_doctor_availability, book_appointment, cancel_appointment

@pytest_asyncio.fixture(autouse=True)
async def isolated_db(monkeypatch):
    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    monkeypatch.setattr(database, "DB_PATH", path)
    await database.init_db()
    yield
    for ext in ("", "-wal", "-shm"):
        if os.path.exists(path + ext):
            os.remove(path + ext)

@pytest.mark.asyncio
async def test_availability_booking_and_double_book_guard():
    avail = await check_doctor_availability("Ananya Rao")
    assert "Dr. Ananya Rao" in avail
    assert "Slot ID 1" in avail

    res1 = await book_appointment("+91 93604-86476", 1)
    assert res1["ok"] is True
    assert "9360486476" in res1["message"]

    res2 = await book_appointment("9876543210", 1)
    assert res2["ok"] is False
    assert "no longer available" in res2["message"]

@pytest.mark.asyncio
async def test_cancellation_reopens_slot():
    await book_appointment("9360486476", 1)
    cancel_res = await cancel_appointment("93604 86476")
    assert cancel_res["ok"] is True

    avail_after = await check_doctor_availability("Ananya Rao")
    assert "Slot ID 1" in avail_after
