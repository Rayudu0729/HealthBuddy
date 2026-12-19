-- HW-827 pulse sensor measures heart rate only: VITALS may come without SpO2 (NULL). Old rows keep their SpO2.
ALTER TABLE vitals ALTER COLUMN spo2 DROP NOT NULL;
