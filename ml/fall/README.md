# Fall model

A small random forest that decides whether an impact was a fall. It runs on the watch, offline, in plain C.
Trained on public wrist data. **Not yet tested on Bindu hardware**; no clinical-accuracy claim.

## Result

WEDA-FALL: 969 recordings, 25 people, 350 falls, 619 daily activities. Each person is tested with a model and
alarm limit that never saw them (leave-one-person-out).

| Detector | Falls caught | False alarms |
| --- | --- | --- |
| Old rule (> 2.5 g, then 2 s still) | 269/350 = 76.9 % | 114/619 = 18.4 % |
| **Trained model** | **324/350 = 92.6 %** (95 % range 89.3–94.9) | **19/619 = 3.1 %** (2.0–4.7) |
| Old rule, stillness added at both ends of each clip | 348/350 = 99.4 % | 358/619 = 57.8 % |
| Trained model, stillness added at both ends | 324/350 = 92.6 % | 23/619 = 3.7 % |

Why two versions: many clips stop before the old rule's 2 s of stillness can finish. With stillness added, the old
rule catches almost every fall but also alarms on most activities, because it accepts any knock followed by rest.

Of 157 recordings of people aged 77–95 (daily activities only, clips as recorded), the old rule alarmed in 21 and the model in 1.

Other checks: sensor offset of 0.12 g, as seen on our bench: 92.3 % / 2.9 %. Gyro limited to our ±500 deg/s: no change.
Five other model types scored 86–94 % caught and 2–4 % false; see [results.json](results/results.json). The random forest
was chosen beforehand because it is simple to run in C; the top models differ by only a few recordings.

## How it works

1. The 100 Hz signal is averaged to 50 Hz. An impact is the largest |a| within ±1 s, at least 2 g.
2. From 1.5 s before to 2 s after it, 24 numbers are computed: how hard the hit was, how much the arm turned,
   how still it is afterwards, how far its angle changed. None depend on how the sensor is mounted.
3. 60 decision trees give a fall probability. At 0.615 or more the watch raises FALL, about 2 s after the impact.

Training adds copies with sensor offset and scale errors. The limit is chosen on training people for at most 3 % false alarms.

## Limits

- The falls are acted, by 14 young people on a mattress. The older people did no falls.
- Real use will be worse than the table. In the dataset's own paper, a field test caught 11 of 14 falls and gave 25 false alarms.
- The data comes from a Fitbit Sense on the wrist, not our MPU6050 on the forearm.
- The weakest activity is hitting a table with the hand: 8 false alarms in 73 recordings.
- Slow slides below 2 g are never classified.
- Dropping the bare sensor is not a person falling, so the model may reject it.

## Run

```
git clone https://github.com/joaojtmarques/WEDA-FALL <folder>
pip install numpy scikit-learn joblib
python3 ml/fall/train.py <folder>        # about 6 min; rewrites fall_forest.h and results/
python3 ml/fall/test_parity.py <folder>  # watch C code gives the same answers as the trained model
```

Needs gcc. `common.py` compiles the firmware's own `fall_model.c` and `fall_rule.c`, so the scores come from the code on the watch.

## Compare on the watch

Both detectors run at once and log each decision (`model: FALL, p=0.91 ...`, `old rule: FALL ...`); only the model
raises the alert. `BINDU_FALL_USE_OLD_RULE` in menuconfig switches back.

## Sources

- Data: J. Marques, P. Moreno, "Online Fall Detection Using Wrist Devices", Sensors 2023, 23(3), 1146.
  [WEDA-FALL](https://github.com/joaojtmarques/WEDA-FALL), ODC-By 1.0. The dataset is not copied into this repo.
- Method (short windows, summary features, testing on unseen people): V. Fula, P. Moreno, Sensors 2024, 24(5), 1679.
- Looked at and not used: BITS-2 (timestamps unusable), HIFD (no licence, gravity removed).
