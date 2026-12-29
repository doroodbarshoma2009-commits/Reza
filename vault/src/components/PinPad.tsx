import { faDigits } from "../lib/format";

interface PinPadProps {
  value: string;
  maxLength: number;
  disabled?: boolean;
  onChange: (value: string) => void;
  onSubmit: () => void;
}

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "del"];

export function PinPad({ value, maxLength, disabled, onChange, onSubmit }: PinPadProps) {
  const press = (key: string) => {
    if (disabled) return;
    if (key === "del") {
      onChange(value.slice(0, -1));
      return;
    }
    if (!key || value.length >= maxLength) return;
    onChange(value + key);
  };

  return (
    <div className="pin-pad" role="group" aria-label="صفحه‌کلید رمز">
      <div className="pin-dots" aria-hidden="true">
        {Array.from({ length: Math.max(4, value.length) }, (_, index) => (
          <span key={index} className={index < value.length ? "pin-dot filled" : "pin-dot"} />
        ))}
      </div>
      <p className="pin-length">{faDigits(value.length)} رقم</p>
      <div className="pin-keys">
        {KEYS.map((key, index) =>
          key === "" ? (
            <span key={`empty-${index}`} />
          ) : (
            <button
              key={key}
              type="button"
              className="pin-key"
              disabled={disabled}
              onClick={() => press(key)}
              aria-label={key === "del" ? "پاک کردن" : faDigits(key)}
            >
              {key === "del" ? "⌫" : faDigits(key)}
            </button>
          ),
        )}
      </div>
      <button type="button" className="primary-btn" disabled={disabled || value.length < 4} onClick={onSubmit}>
        تأیید
      </button>
    </div>
  );
}
