.PHONY: api runner api-build api-test analysis analysis-test frontend frontend-install frontend-build \
        f1data-install f1data-test archive-verify predictor-install predictor-native predictor-test migrate admin-password dev setup

# --- API ---
api:
	cd api && go run ./cmd/api

runner:
	cd api && go run ./cmd/runner

api-build:
	cd api && go build -o bin/api.exe ./cmd/api && go build -o bin/runner.exe ./cmd/runner && go build -o bin/migrate.exe ./cmd/migrate && go build -o bin/manage.exe ./cmd/manage

api-test:
	cd api && go test ./...

# --- Analysis service ---
analysis:
	cd services/analysis && cargo build --release

analysis-test:
	cd services/analysis && cargo test --release

# --- Data archive ---
f1data-install:
	uv pip install -e "packages/f1data[dev]"

f1data-test:
	python -m pytest packages/f1data

archive-verify:
	f1data verify

# --- Prediction engine ---
predictor-install:
	uv pip install -e "services/predictor[dev]"
	$(MAKE) predictor-native

# the Rust kernels: the pace filter (kernels/pace) and the race simulation (kernels/race)
predictor-native:
	cd services/predictor/kernels/pace && maturin develop --release
	cd services/predictor/kernels/race && maturin develop --release

predictor-test:
	python -m pytest services/predictor
	cd services/predictor/kernels/race && cargo test --release

# --- Frontend ---
frontend:
	cd frontend && bun run dev

frontend-install:
	cd frontend && bun install

frontend-build:
	cd frontend && bun run build

# --- Database ---
migrate:
	cd api && go run ./cmd/migrate

# the control panel's password: hash ADMIN_PASSWORD (.env) with Argon2id into the database
admin-password:
	cd api && go run ./cmd/manage admin-password

# --- Dev (all services) ---
# the API (127.0.0.1:8080), the job runner and the frontend (localhost:5173) together in this terminal; Ctrl+C stops all
dev:
	@echo "API http://127.0.0.1:8080 - frontend http://localhost:5173 - job runner - Ctrl+C stops all"
	$(MAKE) -j3 api runner frontend

# --- Setup ---
setup:
	@echo "1. Copy .env.example to .env and configure"
	@echo "2. Create PostgreSQL database: f1stratagem"
	@echo "3. Run: make migrate"
	@echo "4. Run: make analysis f1data-install"
	@echo "5. Run: make frontend-install"
	@echo "6. Start the API, job runner and frontend together: make dev"
