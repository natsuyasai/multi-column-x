import React, { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import styles from "./ColumnLayoutEditor.module.scss";
import {
  DEFAULT_FIXED_HEIGHT_UNIT,
  DEFAULT_FIXED_HEIGHT_VALUE,
  parseHeightInput,
  type HeightSpec,
} from "./columnLayoutState";

type HeightUnit = "px" | "%";

interface HeightFieldsProps {
  height: HeightSpec;
  onChange: (height: HeightSpec) => void;
}

function toInput(height: HeightSpec): { text: string; unit: HeightUnit } {
  return {
    text: String(height.heightValue ?? DEFAULT_FIXED_HEIGHT_VALUE),
    unit: height.heightUnit ?? DEFAULT_FIXED_HEIGHT_UNIT,
  };
}

/** 高さ（均等 / 固定の値と単位）の入力欄。採用できない入力は反映せず直前の値を保つ */
export const HeightFields: React.FC<HeightFieldsProps> = ({
  height,
  onChange,
}) => {
  const { t } = useTranslation();
  const modeName = useId();
  const errorId = useId();
  const [input, setInput] = useState(() => toInput(height));
  const isInvalid = parseHeightInput(input.text, input.unit) === null;

  const handleInput = (next: { text: string; unit: HeightUnit }) => {
    setInput(next);
    const value = parseHeightInput(next.text, next.unit);
    if (value === null) return;
    onChange({
      heightMode: "fixed",
      heightValue: value,
      heightUnit: next.unit,
    });
  };

  const selectFixed = () => {
    const next = toInput(height);
    setInput(next);
    onChange({
      heightMode: "fixed",
      heightValue: Number(next.text),
      heightUnit: next.unit,
    });
  };

  return (
    <>
      <div className={styles.heightRow}>
        <label className={styles.radioLabel}>
          <input
            type="radio"
            name={modeName}
            checked={height.heightMode === "auto"}
            onChange={() => onChange({ heightMode: "auto" })}
          />
          {t("settings:layout.heightAuto")}
        </label>
        <label className={styles.radioLabel}>
          <input
            type="radio"
            name={modeName}
            checked={height.heightMode === "fixed"}
            onChange={selectFixed}
          />
          {t("settings:layout.heightFixed")}
        </label>
      </div>
      {height.heightMode === "fixed" && (
        <>
          <div className={styles.fixedInputGroup}>
            <input
              type="number"
              className={styles.numberInput}
              aria-label={t("settings:layout.heightValue")}
              aria-invalid={isInvalid}
              aria-describedby={isInvalid ? errorId : undefined}
              min={1}
              value={input.text}
              onChange={(e) => handleInput({ ...input, text: e.target.value })}
            />
            <select
              className={styles.unitSelect}
              aria-label={t("settings:layout.heightUnit")}
              value={input.unit}
              onChange={(e) =>
                handleInput({ ...input, unit: e.target.value as HeightUnit })
              }
            >
              <option value="px">px</option>
              <option value="%">%</option>
            </select>
          </div>
          {isInvalid && (
            <div id={errorId} className={styles.error}>
              {t("settings:layout.heightInvalid")}
            </div>
          )}
        </>
      )}
    </>
  );
};
