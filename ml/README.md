# Bindu — Analysis and trends (after the hackathon)

Reviewed 10 December 2026. [Current project status](../docs/current-status.md).

Decision: **no ML on the watch.** The watch keeps its simple on-device rules (fall impact + stillness + 10 s cancel, stand-up guard, obstacle distance), which must work offline and cost almost no power. Any analysis runs on the **backend**, using data the watch already sends. No raw motion streaming, no new sensors, no extra battery or LTE data use.

Nothing is built yet. No trained model, validated score or dataset exists. This work starts after the hackathon, once real wearer data has been collected.

## Planned (server side)

- **Trends from stored data:** events (SOS, FALL, cancels, stand-up warnings, strap open/closed) and vitals spot readings (HR, SpO2) — e.g. more stand-up warnings this week, resting HR drifting, fewer active hours than usual.
- **Fall-threshold tuning:** use logged cancelled falls (false alarms) to suggest better thresholds, pushed to the watch as a setting, not a model.
- **Output:** a periodic (e.g. nightly) backend job and a "Trends" card on the caregiver dashboard.

## Rules

- Do not present an experimental threshold or trend as a medically validated detector.
- Medicine/sleep/vitals correlations are not causal explanations or clinical advice.
- Wrist placement must be validated; results from chest/belt devices do not automatically transfer.
- Use controlled motion recordings rather than asking people to fall.
