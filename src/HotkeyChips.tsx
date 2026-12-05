//! Zeigt eine Tastenkombination als einzelne <kbd>-Chips an.

import { accelTokens } from "./hotkey";

export default function HotkeyChips({
  accel,
  className,
}: {
  accel: string;
  className?: string;
}) {
  return (
    <span className={className}>
      {accelTokens(accel).map((token, i) => (
        <kbd key={`${token}-${i}`}>{token}</kbd>
      ))}
    </span>
  );
}
