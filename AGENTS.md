# Agent instructions

Edit this file. CLAUDE.md is a symlink to it, so every harness reads the same instructions.

## Troubleshooting the TV

- Apps fail to load, images break and trailers stop while Prime Video still plays: check the TV clock first (`ares-novacom -d qned --run "date -u"`). On the night of 2026-12-15 the TV came back from being off with its clock at Oct 2024, so every HTTPS request failed with "certificate is not yet valid" (test: `curl` from the dev shell; with `-k` the same URL answers 200, so the network itself is fine). Turning "Set Automatically" on through `tools/luna` did not fix it (the clock stayed a day at Oct 2024 with it on), and `systemservice/time/setSystemTime` is refused remotely. What fixed it on 2026-12-17: Dan set the date by hand with the remote in Settings, General, System, Time & Date, and turned "Set Automatically" off. So when the clock is wrong again, ask for that same fix; automatic time is not to be trusted on this TV. The launcher says so on the home screen at launch: it compares the TV's clock with the Mac's through `/health`. Pick lists can survive a wrong clock in local storage, so blank trailers alone do not rule it out.
