# Security Policy

## Supported version

The current `main` branch is the supported version.

## Reporting a vulnerability

Open a private report with the repository owner if GitHub private vulnerability reporting is available. Otherwise open an issue that describes the impact without pasting secrets, tokens, or client data.

## Scope

This repository is a research operations desk with demo cookie authentication. Reports about missing production identity, leaked secrets, injection, or authorization bypasses are in scope.

## Secrets

Do not commit API keys, database passwords, or private datasets. Use `.env.example` as the public template.

If a secret is published, rotate it immediately. Removing the file in a later commit does not erase it from Git history.
