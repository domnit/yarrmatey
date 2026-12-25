OUT ?= build/reader
SOURCE ?=
COMMIT = $(shell git rev-parse --short=12 HEAD 2>/dev/null || echo unknown)
export CGO_ENABLED = 0

.PHONY: web build release run test browser vuln secrets fmt quick check hooks

build: web
	go build -trimpath -ldflags "-s -w -X main.commit=$(COMMIT) -X main.source=$(SOURCE)" -o $(OUT) ./cmd/reader

# What the Sprite runs: locked packages, no install scripts, no known holes.
release: export GOOS = linux
release: export GOARCH = amd64
release:
	cd web && npm ci --ignore-scripts
	$(MAKE) vuln build

web: web/node_modules
	cd web && npm run build && npm run size

web/node_modules: web/package-lock.json
	cd web && npm ci --ignore-scripts && touch node_modules

run: build
	$(OUT) serve --platform local --data data

test:
	go vet ./...
	go test ./...
	cd web && npm test
	python3 scripts/test_deploy.py

browser: web
	cd web && npm run e2e -- --trace off

vuln:
	GOOS= GOARCH= go run golang.org/x/vuln/cmd/govulncheck@v1.11.0 ./...

secrets:
	go run github.com/zricethezav/gitleaks/v8@v8.30.1 git . --no-banner --redact

fmt:
	@test -z "$$(gofmt -l cmd internal)" || { gofmt -l cmd internal; exit 1; }

# What a commit must pass: all but the browser tests and known holes.
quick: fmt web test

check: quick browser vuln

hooks:
	git config core.hooksPath scripts/hooks
