.PHONY: backend frontend test

backend:
	cd backend && source venv/bin/activate && uvicorn app.main:app --reload --port 8000

frontend:
	cd frontend && npm run dev

test:
	cd backend && source venv/bin/activate && python -m pytest -v
