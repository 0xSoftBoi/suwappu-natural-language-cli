# Changelog

All notable changes to this repository are documented here.

## 2.1.0 — 2026-12-25

### Fixed

- `price ...` works again: when the hosted A2A price task fails, both clients read `GET /v1/agent/prices` on the same host;
- completed tasks that carry `data.error`, such as a refused quote, are reported as failures.

### Changed

- `--once` exits `1` for failed, canceled, and refused requests (it exited `0` before), and prints those failures to stderr;
- the Agent Card is read from `/.well-known/agent-card.json`, the A2A 0.3 path;
- Bun 1.4.5, TypeScript 7.1.2, npm 11.21.3, and Python 3.13 in CI.

### Security

- `SUWAPPU_A2A_URL` must use HTTPS when the API key is sent, except on localhost;
- control characters are removed from server text before it is printed;
- `requests` and `urllib3` have patched minimum versions (`>=2.34.2` and `>=2.8.1`).

## 2.0.0 — 2026-08-07

### Added

- a compiled CLI build and high-severity dependency audit release gate;
- a non-root container contract and CodeQL workflow;
- an operations runbook, contributor policy, and paid-product build guide;
- a bounded `SUWAPPU_OPERATION_TIMEOUT_MS` request deadline.

### Changed

- HTTP failures no longer copy raw upstream response bodies into errors;
- CI now uses the lockfile and validates the distributable CLI/container;
- the repository is explicitly operated as a read-only A2A front door, with unknown-outcome retries documented.

## 1.1.0

- A2A 0.3 request/task compatibility, bounded task polling, Agent Card discovery, and TypeScript/Python parity.
