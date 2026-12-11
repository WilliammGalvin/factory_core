SHELL := /bin/bash

CORE_BUILD_DIR := core/build
FACTORY_CLI := $(abspath $(CORE_BUILD_DIR)/cli/factory_cli)
FRONTEND_ENV := frontend/apps/web/.env.local

.PHONY: help setup build build-core build-web test test-core test-backend test-web typecheck run run-api run-web

help:
	@printf '%s\n' \
	  'factory_core Make targets:' \
	  '  make setup       Install frontend dependencies and create local frontend config' \
	  '  make build       Build the C++ core and frontend' \
	  '  make test        Run C++, Go, and frontend tests and typechecks' \
	  '  make run         Start the API and web app together' \
	  '  make run-api     Start only the Go API' \
	  '  make run-web     Start only the frontend' \
	  '  make build-core  Configure and build the C++ CLI' \
	  '  make test-core   Run the C++ tests' \
	  '  make test-backend Run the Go tests' \
	  '  make typecheck   Typecheck the frontend'

setup:
	cd frontend && pnpm install
	@if [ ! -f "$(FRONTEND_ENV)" ]; then cp frontend/apps/web/.env.example "$(FRONTEND_ENV)"; fi

build-core:
	cmake -S core -B "$(CORE_BUILD_DIR)"
	cmake --build "$(CORE_BUILD_DIR)"

build-web: setup
	cd frontend && pnpm build:web

build: build-core build-web

test-core: build-core
	ctest --test-dir "$(CORE_BUILD_DIR)" --output-on-failure

test-backend:
	cd backend && go test ./...

test-web: setup
	cd frontend && pnpm test

typecheck: setup
	cd frontend && pnpm typecheck

test: test-core test-backend test-web typecheck

run-api: build-core
	cd backend && FACTORY_SIMULATOR_CLI="$(FACTORY_CLI)" \
	  FACTORY_ALLOWED_ORIGIN=http://localhost:3000 \
	  go run .

run-web: setup
	cd frontend && pnpm dev:web

run: setup build-core
	@set -m; \
	node -e 'const fs=require("fs"); const p="frontend/apps/web/.next/dev/lock"; if(fs.existsSync(p)){try{const pid=JSON.parse(fs.readFileSync(p,"utf8")).pid; process.kill(pid,0)}catch(e){if(e.code==="ESRCH") fs.unlinkSync(p)}}' 2>/dev/null || true; \
	( cd backend; exec env \
	  FACTORY_SIMULATOR_CLI="$(FACTORY_CLI)" \
	  FACTORY_ALLOWED_ORIGIN=http://localhost:3000 \
	  go run . ) & \
	api_pid=$$!; \
	( cd frontend; exec pnpm dev:web ) & \
	web_pid=$$!; \
	cleanup() { \
	  kill -TERM -- "-$$api_pid" "-$$web_pid" 2>/dev/null || true; \
	  kill "$$api_pid" "$$web_pid" 2>/dev/null || true; \
	  wait "$$api_pid" 2>/dev/null || true; \
	  wait "$$web_pid" 2>/dev/null || true; \
	}; \
	trap 'cleanup' EXIT INT TERM; \
	wait -n "$$api_pid" "$$web_pid"; \
	status=$$?; \
	trap - EXIT INT TERM; \
	cleanup; \
	exit $$status
