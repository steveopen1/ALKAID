# README demo images

The `demo-*.png` files in this directory are synthetic interface demonstrations,
generated from ALKAID's built-in mock mode (`NEXT_PUBLIC_MOCK=1`) using the
fictional Acme demo company. Tasks, domains, IP addresses, findings, credentials,
counts and timestamps are fabricated for presentation; demo passwords are masked.

- `demo-dashboard.png` — overview dashboard
- `demo-tasks.png` — task management
- `demo-findings.png` — findings/delivery center
- `demo-chat.png` — conversation workspace
- `demo-sandbox-pts.png` — companion Sandbox-PTS console, rendered with an
  independent synthetic API fixture (`rep_demo_*`, `pg-demo-*`, `vision-demo`)

No production database rows, customer data, real targets or secrets were used.
Older `docs/images/*.png` assets are historical documentation and are not part
of this README demo set.

## Desktop-reproduction value proof

- `demo-repro-evidence.png` — ALKAID finding detail rendered in an isolated
  `NEXT_PUBLIC_MOCK=1` frontend with a synthetic finding (`demo.internal`,
  fabricated report/values). Its "桌面复现" panel shows replay, reproduced verdict,
  duration/size, playback speed and the returned screenshot gallery.
- `demo-repro-step.png` — the actual step-9 desktop screenshot returned by CUA
  from a temporary real Kali sandbox used for that demo; Terminal visibly shows
  `SANDBOX-PTS DEMO READY`.

The replay video shown in the panel is a documentation-only compilation of that
temporary real CUA step sequence; production uses the sandbox's real ffmpeg
recording. The temporary session/sandbox/evidence was removed after capture. No
production ALKAID database, real target, customer or credential is shown.
