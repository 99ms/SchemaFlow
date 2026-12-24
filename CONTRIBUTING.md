# Contributing

Follow the local setup and test commands in [README.md](README.md). Use Node 24, Python 3.12, and PostgreSQL 16 for the same toolchain as CI.

- Put canonical behavior in pure Python modules and keep HTTP endpoints responsible for authentication, loading, and persistence.
- Cover a parser or planner change with a minimal schema fixture. Add executable PostgreSQL coverage when the change affects DDL ordering or syntax.
- Keep React Flow data derived from Zustand. Store canvas positions separately from structural fields.
- For dependency updates, change the appropriate input file and regenerate the matching lockfile. Keep feature and deployment changes focused.
- Include reproduction steps, test results, and affected support matrix rows in the pull request.

Use the security reporting instructions for sensitive findings. [Security policy](SECURITY.md)
