/** Is het scherm vergrendeld? Uit `ioreg -n Root -d1` op macOS. null = niet te zeggen. */
export function vergrendeldUitIoreg(uit: string): boolean | null {
  const m = uit.match(/"IOConsoleLocked"\s*=\s*(Yes|No)\b/)
  return m ? m[1] === 'Yes' : null
}
