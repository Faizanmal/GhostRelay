# Incident Report INC-2026-0630: UPS-A Battery Overheating

Severity: SEV3. Date: 2026-06-30. Synthetic evaluation content.

## Summary

UPS-A, which supports the SCADA servers, raised a battery over-temperature alarm when the cabinet reached 45 degrees C. The load was moved to UPS-B and no process data was lost.

## Root cause

The battery string was 7 years old. The manufacturer's replacement interval for this battery type is 5 years. Swollen cells were found during the inspection.

## Corrective actions

Replace the full battery string on UPS-A. Add battery age to the asset register and flag batteries at 4 years. Test UPS-B runtime before the end of July.