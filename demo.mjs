// NIST/SEMATECH Engineering Statistics Handbook §6.3.2.2.
// Recompute z from the published mean and MR-bar approximation.
export const flows = [49.6, 47.6, 49.9, 51.3, 47.8, 51.2, 52.6, 52.4, 53.6, 52.1]
export default {
  history: flows.map((v) => +((v - 50.81) / (1.8778 / 1.128)).toFixed(4)),
  step: 0,
  horizon: 25,
  shift: 1,
  cap: 0.12,
}
