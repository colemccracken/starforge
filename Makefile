.PHONY: bootstrap check fmt lint test validate worktree-new worktree-remove

bootstrap:
	bash scripts/bootstrap-worktree.sh

check:
	cargo check --workspace

fmt:
	cargo fmt --all

lint:
	cargo clippy --workspace --all-targets -- -D warnings

test:
	cargo test --workspace

validate:
	cargo fmt --all --check
	cargo clippy --workspace --all-targets -- -D warnings
	cargo test --workspace

worktree-new:
	bash scripts/new-worktree.sh $(ARGS)

worktree-remove:
	bash scripts/remove-worktree.sh $(ARGS)

.PHONY: wasm wasm-module wasm-smoke fixtures
WASM_DIR = ${CARGO_TARGET_DIR}/wasm32-unknown-unknown/wasm
CARGO_TARGET_DIR ?= target

wasm-module:
	cargo build --offline --profile wasm --target wasm32-unknown-unknown -p starforge-wasm
	node crates/starforge-wasm/package.mjs "$(WASM_DIR)/starforge_wasm.wasm" "$(WASM_DIR)/starforge.wasm"

wasm: wasm-module
	mkdir -p web/public
	cp "$(WASM_DIR)/starforge.wasm" web/public/starforge.wasm

fixtures: wasm-module
	node crates/starforge-wasm/fixtures.mjs "$(WASM_DIR)/starforge.wasm" web/fixtures

wasm-smoke: wasm-module
	node crates/starforge-wasm/smoke.mjs "$(WASM_DIR)/starforge.wasm"
	node crates/starforge-wasm/fixtures.mjs "$(WASM_DIR)/starforge.wasm" "$(CARGO_TARGET_DIR)/smoke-fixtures"

.PHONY: host host-smoke
host:
	cargo run --offline --release -p starforge-cli -- host $(ARGS)

host-smoke:
	cargo build --offline --release -p starforge-cli
	node crates/starforge-cli/host-smoke.mjs "$(CARGO_TARGET_DIR)/release/starforge-cli"

# A release build of the browser game, and its deploy to Vercel. Builds happen
# on this machine: the engine is compiled here, then the finished site is
# uploaded as it is (nothing is built on Vercel). Needs `vercel login` once.
.PHONY: web-release deploy-preview deploy
web-release: wasm
	cd web && npm run build:release

deploy-preview: web-release
	cd web && npx --yes vercel@latest deploy --prebuilt

deploy: web-release
	cd web && npx --yes vercel@latest deploy --prebuilt --prod
