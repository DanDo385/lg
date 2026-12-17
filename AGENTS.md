# Agent instructions

Edit this file. CLAUDE.md is a symlink to it, so every harness reads the same instructions.

## Troubleshooting the TV

- Apps fail to load, images break and trailers stop while Prime Video still plays: check the TV clock first (`ares-novacom -d qned --run "date -u"`). On the night of 2026-12-15 the TV came back from being off with its clock at Oct 2024, so every HTTPS request failed with "certificate is not yet valid" (test: `curl` from the dev shell; with `-k` the same URL answers 200, so the network itself is fine). Turning "Set Automatically" on through `tools/luna` did not fix it, and `systemservice/time/setSystemTime` is refused remotely: the clock has to be set with the remote in Settings, General, System, Time & Date.
