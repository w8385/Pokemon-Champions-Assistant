


export function applyChoiceScarf(actualSpeed: number): number {
  return applySpeedModifiers(actualSpeed, { scarf: true, abilityMultiplier: 1 })
}



export function applySpeedModifiers(stageSpeed: number, options: { scarf: boolean; abilityMultiplier: 1 | 1.5 | 2; itemMultiplier?: 0.5 | 1 }): number {
  const modifier = Math.trunc((options.scarf ? 1.5 : 1) * options.abilityMultiplier * (options.itemMultiplier ?? 1) * 4096)
  return Math.trunc((Math.trunc(stageSpeed * modifier) + 2047) / 4096)
}


export function applySpeedStage(actualSpeed: number, stage: number): number {
  if (stage > 0) return Math.floor(actualSpeed * ((2 + stage) / 2))
  if (stage < 0) return Math.floor(actualSpeed * (2 / (2 + Math.abs(stage))))
  return actualSpeed
}
