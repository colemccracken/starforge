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

.PHONY: wasm wasm-module wasm-smoke
WASM_DIR = ${CARGO_TARGET_DIR}/wasm32-unknown-unknown/wasm
CARGO_TARGET_DIR ?= target

wasm-module:
	cargo build --offline --profile wasm --target wasm32-unknown-unknown -p starforge-wasm
	node crates/starforge-wasm/package.mjs "$(WASM_DIR)/starforge_wasm.wasm" "$(WASM_DIR)/starforge.wasm"

wasm: wasm-module
	mkdir -p web/public
	cp "$(WASM_DIR)/starforge.wasm" web/public/starforge.wasm

wasm-smoke: wasm-module
	node crates/starforge-wasm/smoke.mjs "$(WASM_DIR)/starforge.wasm"

.PHONY: host host-smoke
host:
	cargo run --offline --release -p starforge-cli -- host $(ARGS)

host-smoke:
	cargo build --offline --release -p starforge-cli
	node crates/starforge-cli/host-smoke.mjs "$(CARGO_TARGET_DIR)/release/starforge-cli"
