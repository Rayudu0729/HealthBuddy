# Bindu — Models and trends

Reviewed 18 December 2026. [Current project status](../docs/current-status.md).

**On the watch:** one small trained model, [fall detection](fall/README.md) (18 Dec, public data, untested on hardware). It replaces the earlier "no ML on the watch" decision for falls only, and works offline. The stand-up guard and obstacle distance stay simple rules.

Any other analysis runs on the **backend**, using data the watch already sends. No raw motion streaming, no new sensors, no extra battery or LTE data use.

None of the trend analysis below is built yet. It starts after the hackathon, once real wearer data has been collected.

## Planned (server side)

- **Trends from stored data:** events (SOS, FALL, cancels, stand-up warnings, strap open/closed) and vitals spot readings (HR, SpO2) — e.g. more stand-up warnings this week, resting HR drifting, fewer active hours than usual.
- **Fall-limit tuning:** use logged cancelled falls (false alarms) to suggest a better alarm limit for the fall model.
- **Output:** a periodic (e.g. nightly) backend job and a "Trends" card on the caregiver dashboard.

## Rules

- Do not present an experimental threshold or trend as a medically validated detector.
- Medicine/sleep/vitals correlations are not causal explanations or clinical advice.
- Wrist placement must be validated; results from chest/belt devices do not automatically transfer.
- Use controlled motion recordings rather than asking people to fall.
