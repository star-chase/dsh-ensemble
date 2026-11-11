#!/usr/bin/env bash
# Team + exclusive-scope tests (includes the v1 23-case regression).
# Same isolated DSH_HOME / ports as test-dispatch.sh; never touches :3083.
set -euo pipefail
exec "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/test-dispatch.sh"
